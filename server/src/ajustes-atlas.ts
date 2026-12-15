import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AtlasError, type AtlasClient } from './atlas.ts';
import { HttpError, nombreUsuario, type Contexto } from './auth.ts';
import { calcular } from './conciliacion.ts';
import { buscar } from './conteos.ts';
import { ahora, deCentesimas, type Db } from './db.ts';

/**
 * Ajuste de la existencia de Atlas ONE con lo que encontró un conteo aplicado.
 *
 * Es la única parte del WMS que cambia la existencia total del core, así que
 * va con tres candados:
 *
 *  1. Solo administración y dueño (la misma frontera que Atlas ONE pone a
 *     `/inventory/adjust` para elegir sucursal). El WMS lo exige aquí además
 *     de lo que decida Atlas ONE.
 *  2. La cantidad la calcula el servidor, nunca el navegador, y no pasa de lo
 *     que el conteo encontró ni de la diferencia vigente con Atlas ONE: si
 *     una venta ya explicó el faltante, no se descuenta dos veces.
 *  3. Un ajuste por conteo y producto. `/inventory/adjust` no es idempotente,
 *     así que el renglón se aparta ANTES de llamar; si la respuesta se pierde
 *     queda «por verificar» y se resuelve leyendo el kardex de Atlas ONE por
 *     la referencia única, nunca reenviando a ciegas.
 */

const AUTORIZADOS = ['ADMINISTRADOR', 'DUEÑO'];
/** Más que el tiempo de espera del cliente de Atlas ONE: antes de esto la llamada puede seguir viva. */
const ESPERA_VERIFICAR_MS = 30_000;
/** Tope del kardex de Atlas ONE: con menos renglones que esto, se ve todo. */
const TOPE_KARDEX = 100;

export const AjustarIn = z.object({ variantes: z.array(z.string().min(1).max(64)).min(1).max(500) });
export const VerificarIn = z.object({ variant_id: z.string().min(1).max(64) });

export interface LineaAjuste {
  variant_id: string;
  sku: string | null;
  nombre: string;
  /** Lo que el conteo encontró de más (+) o de menos (−) en total. */
  conteo: number;
  atlas: number;
  wms: number;
  /** Cambio que se mandaría a Atlas ONE; 0 si no hay nada que ajustar. */
  propuesto: number;
  estado: 'PROPUESTO' | 'NADA' | 'HECHO' | 'POR_VERIFICAR';
  motivo: string | null;
  hecho: { cantidad: number; atlas_despues: number | null; usuario: string; at: string } | null;
}

function exigirPermiso(ctx: Contexto) {
  if (!AUTORIZADOS.includes(ctx.usuario.role)) throw new HttpError(403, 'Solo administración o dueño ajustan la existencia de Atlas ONE.');
}

function conteoAplicado(db: Db, ctx: Contexto, id: number) {
  exigirPermiso(ctx);
  const c = buscar(db, ctx, id);
  if (c.estado !== 'APLICADO') throw new HttpError(409, 'Aplica el conteo antes de ajustar Atlas ONE.');
  return c;
}

export async function propuesta(db: Db, atlas: AtlasClient, ctx: Contexto, id: number) {
  const c = conteoAplicado(db, ctx, id);
  const netos = db
    .prepare(
      `SELECT variant_id, MAX(sku) AS sku, MAX(nombre) AS nombre, SUM(contado_c - esperado_c) AS neto_c
       FROM conteo_lineas WHERE conteo_id = ? AND resultado = 'AJUSTADA'
       GROUP BY variant_id HAVING neto_c <> 0 ORDER BY nombre`,
    )
    .all(id);
  const hechos = new Map(db.prepare('SELECT * FROM conteo_ajustes_atlas WHERE conteo_id = ?').all(id).map((a) => [a.variant_id as string, a]));
  const filas = netos.length ? await calcular(db, atlas, ctx, c.branch_id as number) : new Map();

  const lineas: LineaAjuste[] = netos.map((n) => {
    const f = filas.get(n.variant_id as string);
    const atlasC = f?.atlas_c ?? 0;
    const wmsC = f?.wms_c ?? 0;
    const netoC = n.neto_c as number;
    const base = {
      variant_id: n.variant_id as string, sku: (n.sku as string) ?? null, nombre: n.nombre as string,
      conteo: deCentesimas(netoC), atlas: deCentesimas(atlasC), wms: deCentesimas(wmsC),
    };
    const a = hechos.get(base.variant_id);
    if (a) {
      const hecho = a.estado === 'HECHO';
      return {
        ...base, propuesto: 0, estado: hecho ? 'HECHO' : 'POR_VERIFICAR',
        motivo: hecho ? null : ((a.detalle as string) ?? 'No se supo si Atlas ONE lo aplicó.'),
        hecho: {
          cantidad: deCentesimas(a.cantidad_c as number),
          atlas_despues: a.atlas_despues_c === null ? null : deCentesimas(a.atlas_despues_c as number),
          usuario: a.usuario as string, at: ((a.hecho_at as string) ?? (a.created_at as string)),
        },
      };
    }
    // Lo que tendría que cambiar Atlas ONE para decir lo mismo que el WMS.
    const faltaC = wmsC - atlasC;
    let propuestoC = 0;
    let motivo: string | null = null;
    if (f?.pendientes.length) motivo = `Hay un documento sin terminar de aplicarse (${f.pendientes.join(', ')}).`;
    else if (!faltaC) motivo = 'Atlas ONE ya coincide con el WMS.';
    else if (Math.sign(faltaC) !== Math.sign(netoC)) motivo = 'La diferencia con Atlas ONE va en sentido contrario al conteo; revísala en Conciliación.';
    else propuestoC = Math.sign(netoC) * Math.min(Math.abs(netoC), Math.abs(faltaC));
    return { ...base, propuesto: deCentesimas(propuestoC), estado: propuestoC ? 'PROPUESTO' : 'NADA', motivo, hecho: null };
  });
  return { conteo_id: id, folio: c.folio as string, lineas };
}

export async function ajustar(db: Db, atlas: AtlasClient, ctx: Contexto, id: number, b: z.infer<typeof AjustarIn>) {
  const p = await propuesta(db, atlas, ctx, id);
  const c = buscar(db, ctx, id);
  const quien = nombreUsuario(ctx.usuario);
  const errores: { variant_id: string; detalle: string }[] = [];
  const aparta = db.prepare(
    `INSERT INTO conteo_ajustes_atlas (org_id, branch_id, conteo_id, variant_id, sku, nombre, cantidad_c, estado, referencia, usuario, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ENVIANDO', ?, ?, ?) ON CONFLICT (conteo_id, variant_id) DO NOTHING`,
  );
  for (const variantId of new Set(b.variantes)) {
    const l = p.lineas.find((x) => x.variant_id === variantId);
    if (!l) throw new HttpError(422, 'Ese producto no tiene ajuste en este conteo.');
    if (l.estado !== 'PROPUESTO') {
      errores.push({ variant_id: variantId, detalle: l.estado === 'NADA' ? (l.motivo ?? 'No hay nada que ajustar.') : 'Ese producto ya se ajustó o está por verificar.' });
      continue;
    }
    const cantidadC = Math.round(l.propuesto * 100);
    const referencia = `Conteo WMS ${p.folio} ${randomUUID().slice(0, 8)}`;
    // Apartado antes de llamar: dos clics a la vez no ajustan doble.
    const r = aparta.run(c.org_id as number, c.branch_id as number, id, variantId, l.sku, l.nombre, cantidadC, referencia, quien, ahora());
    if (!r.changes) {
      errores.push({ variant_id: variantId, detalle: 'Ese producto ya se ajustó o está por verificar.' });
      continue;
    }
    try {
      const m = await atlas.ajustar(ctx.sesion, {
        variant_id: variantId, branch_id: c.branch_id as number, quantity: String(l.propuesto), reason: referencia,
        notes: `Conteo físico del WMS ${p.folio}. Ajustó ${quien}.`,
      });
      db.prepare("UPDATE conteo_ajustes_atlas SET estado = 'HECHO', atlas_mov_id = ?, atlas_despues_c = ?, hecho_at = ?, detalle = NULL WHERE id = ?")
        .run(m.id, Math.round(Number(m.qty_after) * 100), ahora(), r.lastInsertRowid);
    } catch (e) {
      if (!(e instanceof AtlasError)) throw e;
      if (e.status >= 400 && e.status < 500) {
        // Atlas ONE lo rechazó: no ajustó nada y se puede volver a intentar.
        db.prepare('DELETE FROM conteo_ajustes_atlas WHERE id = ?').run(r.lastInsertRowid);
        errores.push({ variant_id: variantId, detalle: `Atlas ONE: ${e.detail}` });
      } else {
        const detalle = `No se supo si Atlas ONE lo aplicó (${e.detail}). Verifícalo antes de reintentar.`;
        db.prepare('UPDATE conteo_ajustes_atlas SET detalle = ? WHERE id = ?').run(detalle, r.lastInsertRowid);
        errores.push({ variant_id: variantId, detalle });
      }
    }
  }
  return { ...(await propuesta(db, atlas, ctx, id)), errores };
}

/** Resuelve un ajuste que quedó sin respuesta: busca su referencia en el kardex de Atlas ONE. */
export async function verificar(db: Db, atlas: AtlasClient, ctx: Contexto, id: number, b: z.infer<typeof VerificarIn>) {
  const c = conteoAplicado(db, ctx, id);
  const a = db.prepare("SELECT * FROM conteo_ajustes_atlas WHERE conteo_id = ? AND variant_id = ? AND estado = 'ENVIANDO'").get(id, b.variant_id);
  if (!a) throw new HttpError(409, 'Ese ajuste no está por verificar.');
  if (Date.now() - Date.parse(a.created_at as string) < ESPERA_VERIFICAR_MS) throw new HttpError(409, 'El ajuste todavía puede estar en camino. Espera medio minuto y verifica de nuevo.');
  const kardex = await atlas.kardex(ctx.sesion, b.variant_id, c.branch_id as number);
  const m = kardex.find((k) => k.reference === a.referencia);
  if (m) {
    db.prepare("UPDATE conteo_ajustes_atlas SET estado = 'HECHO', atlas_mov_id = ?, atlas_despues_c = ?, hecho_at = ?, detalle = NULL WHERE id = ?")
      .run(m.id, Math.round(Number(m.qty_after) * 100), ahora(), a.id as number);
  } else if (kardex.length < TOPE_KARDEX) {
    // El kardex completo no lo trae: Atlas ONE no lo aplicó. Queda libre para proponerse otra vez.
    db.prepare('DELETE FROM conteo_ajustes_atlas WHERE id = ?').run(a.id as number);
  } else {
    throw new HttpError(409, `El kardex de Atlas ONE tiene demasiados movimientos para confirmarlo desde aquí. Busca la referencia «${a.referencia}» en Atlas ONE.`);
  }
  return { ...(await propuesta(db, atlas, ctx, id)), errores: [], aplicado: Boolean(m) };
}
