import { z } from 'zod';
import type { AtlasClient } from './atlas.ts';
import { HttpError, exigirSucursal, nombreUsuario, type Contexto } from './auth.ts';
import { aCentesimas, ahora, deCentesimas, enTransaccion, type Db } from './db.ts';
import { moverExistencia } from './inventario.ts';

/**
 * Conciliación: lo que Atlas ONE dice que hay en la sucursal contra la suma de
 * las ubicaciones del WMS, producto por producto.
 *
 *  - diferencia > 0 → SIN UBICAR: Atlas ONE tiene piezas que el WMS no sabe
 *    dónde están (inventario previo al WMS, entradas hechas directo en Atlas).
 *    Se resuelve ACOMODANDO en una ubicación.
 *  - diferencia < 0 → DE MÁS: el WMS tiene piezas que Atlas ONE ya descontó
 *    (ventas, mermas, ajustes). Se resuelve dando de BAJA de la ubicación.
 *
 * Ninguno de los dos toca Atlas ONE: el core manda en la existencia total y el
 * WMS solo se acomoda a ella. Por eso cada ajuste se limita a la diferencia
 * vigente, recalculada contra Atlas ONE en el momento.
 */

export interface ItemConciliacion {
  variant_id: string;
  sku: string | null;
  nombre: string;
  atlas: number;
  wms: number;
  /** atlas − wms */
  diferencia: number;
  ubicaciones: { ubicacion_id: number; ubicacion: string; cantidad: number }[];
  /** Folios de recepciones de este producto que no terminaron de aplicarse. */
  pendientes: string[];
}

interface Fila {
  variant_id: string;
  sku: string | null;
  nombre: string;
  atlas_c: number;
  wms_c: number;
  ubicaciones: ItemConciliacion['ubicaciones'];
  pendientes: string[];
}

export async function calcular(db: Db, atlas: AtlasClient, ctx: Contexto, branchId: number): Promise<Map<string, Fila>> {
  exigirSucursal(ctx, branchId);
  const org = ctx.sesion.orgId;
  const filas = new Map<string, Fila>();
  const fila = (variant_id: string, sku: string | null, nombre: string) => {
    let f = filas.get(variant_id);
    if (!f) filas.set(variant_id, (f = { variant_id, sku, nombre, atlas_c: 0, wms_c: 0, ubicaciones: [], pendientes: [] }));
    return f;
  };

  for (const e of await atlas.existenciasSucursal(ctx.sesion, branchId)) {
    const nombre = [e.nombre, e.talla, e.color].filter(Boolean).join(' · ');
    fila(e.variant_id, e.sku, nombre).atlas_c += Math.round(Number(e.existencia) * 100);
  }

  const wms = db
    .prepare(
      `SELECT e.variant_id, e.sku, e.nombre, e.ubicacion_id, u.codigo, e.cantidad_c
       FROM existencias_ubicacion e JOIN ubicaciones u ON u.id = e.ubicacion_id
       WHERE e.org_id = ? AND e.branch_id = ? AND e.cantidad_c <> 0
       ORDER BY u.codigo`,
    )
    .all(org, branchId);
  for (const r of wms) {
    const f = fila(r.variant_id as string, (r.sku as string) ?? null, r.nombre as string);
    f.wms_c += r.cantidad_c as number;
    f.ubicaciones.push({ ubicacion_id: r.ubicacion_id as number, ubicacion: r.codigo as string, cantidad: deCentesimas(r.cantidad_c as number) });
  }

  // Una recepción a medias puede estar ya sumada en Atlas ONE y todavía no en
  // las ubicaciones: conciliarla a mano y luego reintentarla la contaría dos veces.
  const pendientes = db
    .prepare(
      `SELECT DISTINCT r.folio, l.variant_id, l.sku, l.nombre
       FROM recepciones r JOIN recepcion_lineas l ON l.recepcion_id = r.id
       WHERE r.org_id = ? AND r.branch_id = ? AND r.estado <> 'APLICADA'
       UNION
       -- Bitácora: un documento abierto con ubicación todavía va a mover esa ubicación.
       SELECT DISTINCT d.folio, l.variant_id, l.sku, l.nombre
       FROM bitacora_documentos d JOIN bitacora_lineas l ON l.documento_id = d.id
       WHERE d.org_id = ? AND d.branch_id = ? AND l.ubicacion_id IS NOT NULL
         AND d.estado IN ('PENDIENTE', 'SINCRONIZANDO', 'ERROR', 'POR_AUTORIZAR')`,
    )
    .all(org, branchId, org, branchId);
  for (const p of pendientes) fila(p.variant_id as string, (p.sku as string) ?? null, p.nombre as string).pendientes.push(p.folio as string);

  return filas;
}

const aItem = (f: Fila): ItemConciliacion => ({
  variant_id: f.variant_id,
  sku: f.sku,
  nombre: f.nombre,
  atlas: deCentesimas(f.atlas_c),
  wms: deCentesimas(f.wms_c),
  diferencia: deCentesimas(f.atlas_c - f.wms_c),
  ubicaciones: f.ubicaciones,
  pendientes: f.pendientes,
});

export async function conciliar(db: Db, atlas: AtlasClient, ctx: Contexto, branchId: number) {
  const items = [...(await calcular(db, atlas, ctx, branchId)).values()]
    // Atlas ONE conserva renglones en cero de lo que ya se agotó: no son diferencia ni dato útil.
    .filter((f) => f.atlas_c !== 0 || f.wms_c !== 0 || f.pendientes.length > 0)
    .map(aItem)
    .sort((a, b) => Number(b.diferencia !== 0) - Number(a.diferencia !== 0) || a.nombre.localeCompare(b.nombre, 'es'));
  const suma = (fn: (i: ItemConciliacion) => number) => deCentesimas(items.reduce((s, i) => s + aCentesimas(fn(i)), 0));
  return {
    resumen: {
      productos: items.length,
      cuadran: items.filter((i) => i.diferencia === 0).length,
      con_diferencia: items.filter((i) => i.diferencia !== 0).length,
      sin_ubicar: suma((i) => Math.max(i.diferencia, 0)),
      de_mas: suma((i) => Math.max(-i.diferencia, 0)),
      recepciones_pendientes: [...new Set(items.flatMap((i) => i.pendientes))].sort(),
    },
    items,
  };
}

export const AjusteIn = z.object({
  branch_id: z.number().int().positive(),
  variant_id: z.string().min(1).max(36),
  ubicacion_id: z.number().int().positive(),
  cantidad: z.number().positive().max(99_999_999),
  nota: z.string().trim().max(300).nullish(),
});

/** ACOMODO suma piezas sin ubicar a una ubicación; BAJA quita piezas que Atlas ONE ya descontó. */
export async function ajustar(db: Db, atlas: AtlasClient, ctx: Contexto, tipo: 'ACOMODO' | 'BAJA', body: z.infer<typeof AjusteIn>) {
  exigirSucursal(ctx, body.branch_id);
  const org = ctx.sesion.orgId;
  let cantidad_c: number;
  try {
    cantidad_c = aCentesimas(body.cantidad);
  } catch {
    throw new HttpError(422, 'Máximo dos decimales.');
  }
  const u = db
    .prepare('SELECT id, codigo, activa FROM ubicaciones WHERE id = ? AND org_id = ? AND branch_id = ?')
    .get(body.ubicacion_id, org, body.branch_id) as { id: number; codigo: string; activa: number } | undefined;
  if (!u) throw new HttpError(404, 'Ubicación no encontrada en esta sucursal.');
  if (tipo === 'ACOMODO' && !u.activa) throw new HttpError(422, `${u.codigo} está inactiva.`);

  // Siempre contra Atlas ONE en este momento, no contra lo que vio la pantalla.
  const f = (await calcular(db, atlas, ctx, body.branch_id)).get(body.variant_id);
  if (!f) throw new HttpError(404, 'Ese producto no tiene existencia en esta sucursal ni en Atlas ONE ni en el WMS.');
  if (f.pendientes.length)
    throw new HttpError(409, `Primero termina ${f.pendientes.join(', ')} (reintenta o autoriza): tiene este producto y todavía no se aplica.`);
  const dif = f.atlas_c - f.wms_c;
  const disponible = tipo === 'ACOMODO' ? dif : -dif;
  if (disponible <= 0)
    throw new HttpError(409, tipo === 'ACOMODO' ? 'No hay piezas sin ubicar de este producto.' : 'El WMS no tiene piezas de más de este producto.');
  if (cantidad_c > disponible)
    throw new HttpError(
      422,
      tipo === 'ACOMODO'
        ? `Solo hay ${deCentesimas(disponible)} piezas sin ubicar.`
        : `Solo sobran ${deCentesimas(disponible)} piezas respecto a Atlas ONE.`,
    );

  const ts = ahora();
  const quien = nombreUsuario(ctx.usuario);
  const id = enTransaccion(db, () => {
    const r = db
      .prepare(
        `INSERT INTO ajustes_conciliacion (org_id, branch_id, ubicacion_id, variant_id, tipo, cantidad_c, atlas_c, wms_c, nota, usuario, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(org, body.branch_id, u.id, body.variant_id, tipo, cantidad_c, f.atlas_c, f.wms_c, body.nota || null, quien, ts);
    const aid = Number(r.lastInsertRowid);
    moverExistencia(db, {
      org_id: org, branch_id: body.branch_id, ubicacion_id: u.id, variant_id: body.variant_id,
      sku: f.sku, nombre: f.nombre, cantidad_c: tipo === 'ACOMODO' ? cantidad_c : -cantidad_c,
      tipo, referencia_tipo: 'CONCILIACION', referencia_id: aid, usuario: quien, ts,
    });
    return aid;
  });
  return { id, tipo, ubicacion: u.codigo, cantidad: deCentesimas(cantidad_c), diferencia_restante: deCentesimas(disponible - cantidad_c) };
}

export function historial(db: Db, ctx: Contexto, branchId: number, limite = 50) {
  exigirSucursal(ctx, branchId);
  return db
    .prepare(
      `SELECT a.id, a.tipo, a.variant_id, a.cantidad_c, a.atlas_c, a.wms_c, a.nota, a.usuario, a.created_at, u.codigo,
              (SELECT e.nombre FROM existencias_ubicacion e WHERE e.ubicacion_id = a.ubicacion_id AND e.variant_id = a.variant_id) AS nombre,
              (SELECT e.sku FROM existencias_ubicacion e WHERE e.ubicacion_id = a.ubicacion_id AND e.variant_id = a.variant_id) AS sku
       FROM ajustes_conciliacion a JOIN ubicaciones u ON u.id = a.ubicacion_id
       WHERE a.org_id = ? AND a.branch_id = ? ORDER BY a.id DESC LIMIT ?`,
    )
    .all(ctx.sesion.orgId, branchId, Math.min(Math.max(limite, 1), 200))
    .map((r) => ({
      id: r.id as number,
      tipo: r.tipo as string,
      variant_id: r.variant_id as string,
      sku: (r.sku as string) ?? null,
      nombre: (r.nombre as string) ?? null,
      ubicacion: r.codigo as string,
      cantidad: deCentesimas(r.cantidad_c as number),
      atlas: deCentesimas(r.atlas_c as number),
      wms: deCentesimas(r.wms_c as number),
      nota: (r.nota as string) ?? null,
      usuario: (r.usuario as string) ?? null,
      created_at: r.created_at as string,
    }));
}
