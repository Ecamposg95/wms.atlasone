import { z } from 'zod';
import { HttpError, exigirSucursal, nombreUsuario, type Contexto } from './auth.ts';
import { aCentesimas, ahora, deCentesimas, enTransaccion, type Db } from './db.ts';
import { moverExistencia } from './inventario.ts';

/**
 * Conteo físico por ubicación. Es propio del WMS y lo usa cualquier rol de
 * bodega, incluido el bodeguero: se cuenta lo que hay en cada ubicación y al
 * aplicar se corrige DÓNDE dice el WMS que está cada pieza.
 *
 * No toca la existencia de Atlas ONE (allá el conteo es solo de administración
 * y dueño). Si lo contado no suma lo que Atlas ONE tiene en la sucursal, la
 * diferencia aparece en Conciliación.
 */
export const ConteoIn = z.object({
  branch_id: z.number().int().positive(),
  /** Sin zona: toda la bodega. */
  zona: z.string().trim().max(10).optional(),
  rack: z.string().trim().max(10).optional(),
  /** A ciegas: mientras se cuenta no se muestra lo que el WMS espera. */
  a_ciegas: z.boolean().default(true),
  notas: z.string().trim().max(300).optional(),
});

export const ContarIn = z.object({
  lineas: z
    .array(
      z.object({
        variant_id: z.string().min(1).max(64),
        sku: z.string().max(80).nullish(),
        nombre: z.string().trim().min(1).max(200),
        cantidad: z.number().min(0).max(1_000_000),
      }),
    )
    .max(500),
});

type Fila = Record<string, unknown>;

export function buscar(db: Db, ctx: Contexto, id: number) {
  const c = db.prepare('SELECT * FROM conteos WHERE id = ? AND org_id = ?').get(id, ctx.sesion.orgId) as Fila | undefined;
  if (!c) throw new HttpError(404, 'Conteo no encontrado.');
  exigirSucursal(ctx, c.branch_id as number);
  return c;
}

function resumen(db: Db, c: Fila) {
  const p = db
    .prepare('SELECT COUNT(*) AS total, COALESCE(SUM(contada), 0) AS contadas FROM conteo_ubicaciones WHERE conteo_id = ?')
    .get(c.id as number) as { total: number; contadas: number };
  return {
    id: c.id as number,
    folio: c.folio as string,
    branch_id: c.branch_id as number,
    alcance: c.alcance as string,
    estado: c.estado as string,
    a_ciegas: c.a_ciegas === 1,
    notas: (c.notas as string) ?? null,
    usuario: (c.usuario as string) ?? null,
    created_at: c.created_at as string,
    cerrado_at: (c.cerrado_at as string) ?? null,
    aplicado_at: (c.aplicado_at as string) ?? null,
    aplicado_por: (c.aplicado_por as string) ?? null,
    ubicaciones: p.total,
    contadas: p.contadas,
  };
}

export function listar(db: Db, ctx: Contexto, branchId: number) {
  exigirSucursal(ctx, branchId);
  return db
    .prepare('SELECT * FROM conteos WHERE org_id = ? AND branch_id = ? ORDER BY id DESC LIMIT 40')
    .all(ctx.sesion.orgId, branchId)
    .map((c) => resumen(db, c));
}

export function obtener(db: Db, ctx: Contexto, id: number) {
  const c = buscar(db, ctx, id);
  const r = resumen(db, c);
  // A ciegas y abierto: lo esperado no sale del servidor.
  const oculto = r.estado === 'ABIERTO' && r.a_ciegas;
  const lineas = db.prepare('SELECT * FROM conteo_lineas WHERE conteo_id = ? ORDER BY nombre').all(r.id);
  const ubicaciones = db
    .prepare(
      `SELECT cu.ubicacion_id, u.codigo, cu.contada, cu.contada_por, cu.contada_at
       FROM conteo_ubicaciones cu JOIN ubicaciones u ON u.id = cu.ubicacion_id WHERE cu.conteo_id = ? ORDER BY u.codigo`,
    )
    .all(r.id)
    .map((u) => ({
      ubicacion_id: u.ubicacion_id as number,
      codigo: u.codigo as string,
      contada: u.contada === 1,
      contada_por: (u.contada_por as string) ?? null,
      lineas: lineas
        .filter((l) => l.ubicacion_id === u.ubicacion_id && !(oculto && l.contado_c === null))
        .map((l) => {
          const esperado = deCentesimas(l.esperado_c as number);
          const contado = l.contado_c === null ? null : deCentesimas(l.contado_c as number);
          return {
            variant_id: l.variant_id as string,
            sku: (l.sku as string) ?? null,
            nombre: l.nombre as string,
            esperado: oculto ? null : esperado,
            contado,
            diferencia: oculto || contado === null ? null : contado - esperado,
            resultado: (l.resultado as string) ?? null,
          };
        }),
    }));
  const difs = oculto ? null : ubicaciones.flatMap((u) => u.lineas).filter((l) => l.diferencia);
  return {
    ...r,
    detalle: ubicaciones,
    diferencias: difs ? difs.length : null,
    sobrantes: difs ? difs.reduce((s, l) => s + Math.max(l.diferencia!, 0), 0) : null,
    faltantes: difs ? difs.reduce((s, l) => s + Math.max(-l.diferencia!, 0), 0) : null,
  };
}

export function crear(db: Db, ctx: Contexto, b: z.infer<typeof ConteoIn>) {
  exigirSucursal(ctx, b.branch_id);
  const org = ctx.sesion.orgId;
  const zona = b.zona?.toUpperCase() || null;
  const rack = zona && b.rack ? b.rack : null;
  const ubis = db
    .prepare(
      `SELECT id FROM ubicaciones WHERE org_id = ? AND branch_id = ? AND activa = 1
         AND (?3 IS NULL OR zona = ?3) AND (?4 IS NULL OR rack = ?4)`,
    )
    .all(org, b.branch_id, zona, rack)
    .map((u) => u.id as number);
  if (!ubis.length) throw new HttpError(422, 'No hay ubicaciones activas en ese alcance.');
  const ocupada = db
    .prepare(
      `SELECT c.folio FROM conteo_ubicaciones cu JOIN conteos c ON c.id = cu.conteo_id
       WHERE c.org_id = ? AND c.branch_id = ? AND c.estado IN ('ABIERTO', 'CERRADO')
         AND cu.ubicacion_id IN (${ubis.map(() => '?').join(',')}) LIMIT 1`,
    )
    .get(org, b.branch_id, ...ubis) as { folio: string } | undefined;
  if (ocupada) throw new HttpError(409, `El conteo ${ocupada.folio} ya incluye ubicaciones de ese alcance. Termínalo o cancélalo primero.`);

  const alcance = rack ? `Rack ${zona}-${rack}` : zona ? `Zona ${zona}` : 'Toda la bodega';
  const id = enTransaccion(db, () => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO conteos (org_id, branch_id, folio, alcance, a_ciegas, notas, estado, usuario, created_at)
           VALUES (?, ?, '', ?, ?, ?, 'ABIERTO', ?, ?)`,
        )
        .run(org, b.branch_id, alcance, b.a_ciegas ? 1 : 0, b.notas || null, nombreUsuario(ctx.usuario), ahora()).lastInsertRowid,
    );
    db.prepare('UPDATE conteos SET folio = ? WHERE id = ?').run(`CNT-${String(id).padStart(6, '0')}`, id);
    const insU = db.prepare('INSERT INTO conteo_ubicaciones (conteo_id, ubicacion_id) VALUES (?, ?)');
    for (const u of ubis) insU.run(id, u);
    // Foto de lo que el WMS espera en cada ubicación.
    db.prepare(
      `INSERT INTO conteo_lineas (conteo_id, ubicacion_id, variant_id, sku, nombre, esperado_c)
       SELECT ?, e.ubicacion_id, e.variant_id, e.sku, e.nombre, e.cantidad_c
       FROM existencias_ubicacion e JOIN conteo_ubicaciones cu ON cu.ubicacion_id = e.ubicacion_id AND cu.conteo_id = ?
       WHERE e.cantidad_c > 0`,
    ).run(id, id);
    return id;
  });
  return obtener(db, ctx, id);
}

/** Guarda lo contado en una ubicación. Repetirlo la vuelve a contar (reemplaza). */
export function contar(db: Db, ctx: Contexto, id: number, ubicacionId: number, b: z.infer<typeof ContarIn>) {
  const c = buscar(db, ctx, id);
  if (c.estado !== 'ABIERTO') throw new HttpError(409, 'El conteo ya no está abierto.');
  const esta = db.prepare('SELECT 1 FROM conteo_ubicaciones WHERE conteo_id = ? AND ubicacion_id = ?').get(id, ubicacionId);
  if (!esta) throw new HttpError(404, 'Esa ubicación no es parte de este conteo.');
  // Un producto repetido en la captura se suma.
  const porVariante = new Map<string, { sku: string | null; nombre: string; c: number }>();
  for (const l of b.lineas) {
    const previo = porVariante.get(l.variant_id);
    porVariante.set(l.variant_id, { sku: l.sku ?? null, nombre: l.nombre, c: (previo?.c ?? 0) + aCentesimas(l.cantidad) });
  }
  enTransaccion(db, () => {
    // Lo esperado que no se contó es cero; lo agregado antes y ya no capturado se quita.
    db.prepare('DELETE FROM conteo_lineas WHERE conteo_id = ? AND ubicacion_id = ? AND esperado_c = 0').run(id, ubicacionId);
    db.prepare('UPDATE conteo_lineas SET contado_c = 0 WHERE conteo_id = ? AND ubicacion_id = ?').run(id, ubicacionId);
    const up = db.prepare(
      `INSERT INTO conteo_lineas (conteo_id, ubicacion_id, variant_id, sku, nombre, esperado_c, contado_c) VALUES (?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT (conteo_id, ubicacion_id, variant_id) DO UPDATE SET contado_c = excluded.contado_c`,
    );
    for (const [variant, l] of porVariante) up.run(id, ubicacionId, variant, l.sku, l.nombre, l.c);
    db.prepare('DELETE FROM conteo_lineas WHERE conteo_id = ? AND ubicacion_id = ? AND esperado_c = 0 AND contado_c = 0').run(id, ubicacionId);
    db.prepare('UPDATE conteo_ubicaciones SET contada = 1, contada_por = ?, contada_at = ? WHERE conteo_id = ? AND ubicacion_id = ?').run(
      nombreUsuario(ctx.usuario), ahora(), id, ubicacionId,
    );
  });
  return obtener(db, ctx, id);
}

export function cerrar(db: Db, ctx: Contexto, id: number) {
  const c = buscar(db, ctx, id);
  if (c.estado !== 'ABIERTO') throw new HttpError(409, 'El conteo ya no está abierto.');
  if (!resumen(db, c).contadas) throw new HttpError(422, 'Cuenta al menos una ubicación antes de cerrar.');
  db.prepare("UPDATE conteos SET estado = 'CERRADO', cerrado_at = ? WHERE id = ?").run(ahora(), id);
  return obtener(db, ctx, id);
}

export function reabrir(db: Db, ctx: Contexto, id: number) {
  const c = buscar(db, ctx, id);
  if (c.estado !== 'CERRADO') throw new HttpError(409, 'Solo se reabre un conteo cerrado y sin aplicar.');
  db.prepare("UPDATE conteos SET estado = 'ABIERTO', cerrado_at = NULL WHERE id = ?").run(id);
  return obtener(db, ctx, id);
}

export function cancelar(db: Db, ctx: Contexto, id: number) {
  const c = buscar(db, ctx, id);
  if (c.estado !== 'ABIERTO' && c.estado !== 'CERRADO') throw new HttpError(409, 'Ese conteo ya no se puede cancelar.');
  db.prepare("UPDATE conteos SET estado = 'CANCELADO' WHERE id = ?").run(id);
  return obtener(db, ctx, id);
}

/**
 * Deja cada ubicación contada como se contó. Si una ubicación se movió después
 * de la foto (una entrada o salida mientras se contaba), ese renglón se omite:
 * lo contado ya no describe lo que hay.
 */
export function aplicar(db: Db, ctx: Contexto, id: number) {
  const c = buscar(db, ctx, id);
  if (c.estado !== 'CERRADO') throw new HttpError(409, c.estado === 'APLICADO' ? 'Este conteo ya se aplicó.' : 'Cierra el conteo antes de aplicarlo.');
  const quien = nombreUsuario(ctx.usuario);
  const ts = ahora();
  enTransaccion(db, () => {
    // Reclamo condicional: dos aplicaciones a la vez no ajustan doble.
    const r = db.prepare("UPDATE conteos SET estado = 'APLICADO', aplicado_at = ?, aplicado_por = ? WHERE id = ? AND estado = 'CERRADO'").run(ts, quien, id);
    if (!r.changes) throw new HttpError(409, 'Este conteo ya se aplicó.');
    const lineas = db
      .prepare(
        `SELECT l.* FROM conteo_lineas l JOIN conteo_ubicaciones cu ON cu.conteo_id = l.conteo_id AND cu.ubicacion_id = l.ubicacion_id
         WHERE l.conteo_id = ? AND cu.contada = 1`,
      )
      .all(id);
    const actual = db.prepare('SELECT cantidad_c FROM existencias_ubicacion WHERE ubicacion_id = ? AND variant_id = ?');
    const marca = db.prepare('UPDATE conteo_lineas SET resultado = ? WHERE id = ?');
    for (const l of lineas) {
      const hay = ((actual.get(l.ubicacion_id as number, l.variant_id as string) as { cantidad_c: number } | undefined)?.cantidad_c ?? 0);
      const delta = (l.contado_c as number) - (l.esperado_c as number);
      if (hay !== l.esperado_c) marca.run('OMITIDA', l.id as number);
      else if (!delta) marca.run('SIN_CAMBIO', l.id as number);
      else {
        moverExistencia(db, {
          org_id: c.org_id as number, branch_id: c.branch_id as number, ubicacion_id: l.ubicacion_id as number,
          variant_id: l.variant_id as string, sku: (l.sku as string) ?? null, nombre: l.nombre as string,
          cantidad_c: delta, tipo: 'CONTEO', referencia_tipo: 'CONTEO', referencia_id: id, usuario: quien, ts,
        });
        marca.run('AJUSTADA', l.id as number);
      }
    }
  });
  return obtener(db, ctx, id);
}
