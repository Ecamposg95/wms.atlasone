import { z } from 'zod';
import { AtlasError, type AtlasClient } from './atlas.ts';
import { HttpError, exigirSucursal, nombreUsuario, type Contexto } from './auth.ts';
import { aCentesimas, ahora, deCentesimas, enTransaccion, type Db } from './db.ts';

/**
 * Recepción de mercancía.
 *
 * El WMS decide DÓNDE queda cada pieza (ubicación); Atlas ONE lleva CUÁNTO hay
 * en la sucursal. Una recepción se guarda primero aquí y luego se manda a
 * Atlas ONE como entrada de proveedor (`ENTRADA_PROVEEDOR` + `aplicar`). Solo
 * cuando Atlas ONE la aplicó se suman las piezas a las ubicaciones, así que las
 * dos existencias nunca se separan por una falla de red: lo que no se aplicó
 * queda en ERROR y se puede reintentar sin duplicar.
 *
 * Estados: PENDIENTE → SINCRONIZANDO → APLICADA | ERROR (→ reintento).
 */

export const LineaIn = z.object({
  variant_id: z.string().min(1).max(36),
  sku: z.string().max(80).nullish(),
  nombre: z.string().min(1).max(200),
  cantidad: z.number().positive().max(99_999_999),
  costo_unitario: z.number().min(0).max(99_999_999).nullish(),
  ubicacion_id: z.number().int().positive(),
});

export const RecepcionIn = z.object({
  branch_id: z.number().int().positive(),
  proveedor: z.string().trim().max(200).nullish(),
  referencia: z.string().trim().max(80).nullish(),
  notas: z.string().trim().max(300).nullish(),
  lineas: z.array(LineaIn).min(1, 'Agrega al menos un producto.').max(300),
});

/** Un SINCRONIZANDO más viejo que esto se considera abandonado (el proceso murió). */
const BLOQUEO_MS = 2 * 60_000;

export interface Recepcion {
  id: number;
  folio: string;
  branch_id: number;
  proveedor: string | null;
  referencia: string | null;
  notas: string | null;
  estado: 'PENDIENTE' | 'SINCRONIZANDO' | 'APLICADA' | 'ERROR';
  atlas_movimiento_id: number | null;
  atlas_folio: string | null;
  error: string | null;
  intentos: number;
  usuario: string | null;
  created_at: string;
  aplicada_at: string | null;
  piezas: number;
  lineas?: LineaRecepcion[];
}

export interface LineaRecepcion {
  id: number;
  variant_id: string;
  sku: string | null;
  nombre: string;
  cantidad: number;
  costo_unitario: number | null;
  ubicacion_id: number;
  ubicacion: string;
}

const SELECT = `
  SELECT r.*, COALESCE((SELECT SUM(l.cantidad_c) FROM recepcion_lineas l WHERE l.recepcion_id = r.id), 0) AS piezas_c
  FROM recepciones r`;

function aRecepcion(r: Record<string, unknown>): Recepcion {
  return {
    id: r.id as number,
    folio: r.folio as string,
    branch_id: r.branch_id as number,
    proveedor: (r.proveedor as string) ?? null,
    referencia: (r.referencia as string) ?? null,
    notas: (r.notas as string) ?? null,
    estado: r.estado as Recepcion['estado'],
    atlas_movimiento_id: (r.atlas_movimiento_id as number) ?? null,
    atlas_folio: (r.atlas_folio as string) ?? null,
    error: (r.error as string) ?? null,
    intentos: r.intentos as number,
    usuario: (r.usuario as string) ?? null,
    created_at: r.created_at as string,
    aplicada_at: (r.aplicada_at as string) ?? null,
    piezas: deCentesimas(r.piezas_c as number),
  };
}

export function listar(db: Db, ctx: Contexto, branchId: number, limite = 50): Recepcion[] {
  exigirSucursal(ctx, branchId);
  return db
    .prepare(`${SELECT} WHERE r.org_id = ? AND r.branch_id = ? ORDER BY r.id DESC LIMIT ?`)
    .all(ctx.sesion.orgId, branchId, Math.min(Math.max(limite, 1), 200))
    .map(aRecepcion);
}

export function obtener(db: Db, ctx: Contexto, id: number): Recepcion {
  const r = db.prepare(`${SELECT} WHERE r.id = ? AND r.org_id = ?`).get(id, ctx.sesion.orgId);
  if (!r) throw new HttpError(404, 'Recepción no encontrada.');
  const rec = aRecepcion(r);
  exigirSucursal(ctx, rec.branch_id);
  rec.lineas = db
    .prepare(
      `SELECT l.*, u.codigo FROM recepcion_lineas l JOIN ubicaciones u ON u.id = l.ubicacion_id
       WHERE l.recepcion_id = ? ORDER BY l.id`,
    )
    .all(id)
    .map((l) => ({
      id: l.id as number,
      variant_id: l.variant_id as string,
      sku: (l.sku as string) ?? null,
      nombre: l.nombre as string,
      cantidad: deCentesimas(l.cantidad_c as number),
      costo_unitario: l.costo_c == null ? null : deCentesimas(l.costo_c as number),
      ubicacion_id: l.ubicacion_id as number,
      ubicacion: l.codigo as string,
    }));
  return rec;
}

/**
 * Registra la recepción y la manda a Atlas ONE. `clave` hace la operación
 * idempotente: el mismo envío repetido (doble clic, reintento del navegador)
 * devuelve la recepción ya creada en vez de duplicarla.
 */
export async function crear(
  db: Db,
  atlas: AtlasClient,
  ctx: Contexto,
  body: z.infer<typeof RecepcionIn>,
  clave: string,
): Promise<{ recepcion: Recepcion; nueva: boolean }> {
  const org = ctx.sesion.orgId;
  exigirSucursal(ctx, body.branch_id);

  const previa = db.prepare('SELECT id FROM recepciones WHERE org_id = ? AND clave = ?').get(org, clave);
  if (previa) return { recepcion: obtener(db, ctx, previa.id as number), nueva: false };

  const lineas = body.lineas.map((l, i) => {
    try {
      return { ...l, cantidad_c: aCentesimas(l.cantidad), costo_c: l.costo_unitario == null ? null : aCentesimas(l.costo_unitario) };
    } catch {
      throw new HttpError(422, `Renglón ${i + 1}: máximo dos decimales.`);
    }
  });

  const ids = [...new Set(lineas.map((l) => l.ubicacion_id))];
  const validas = new Set(
    db
      .prepare(
        `SELECT id FROM ubicaciones WHERE org_id = ? AND branch_id = ? AND activa = 1 AND id IN (${ids.map(() => '?').join(',')})`,
      )
      .all(org, body.branch_id, ...ids)
      .map((r) => r.id as number),
  );
  const mala = lineas.findIndex((l) => !validas.has(l.ubicacion_id));
  if (mala >= 0) throw new HttpError(422, `Renglón ${mala + 1}: la ubicación no existe, está inactiva o es de otra sucursal.`);

  const id = enTransaccion(db, () => {
    const n = (db.prepare('SELECT COUNT(*) AS n FROM recepciones WHERE org_id = ?').get(org) as { n: number }).n;
    const folio = `REC-${String(n + 1).padStart(6, '0')}`;
    const r = db
      .prepare(
        `INSERT INTO recepciones (org_id, branch_id, folio, clave, proveedor, referencia, notas, estado, usuario_id, usuario, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDIENTE', ?, ?, ?)`,
      )
      .run(
        org, body.branch_id, folio, clave, body.proveedor || null, body.referencia || null, body.notas || null,
        ctx.usuario.id, nombreUsuario(ctx.usuario), ahora(),
      );
    const rid = Number(r.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO recepcion_lineas (recepcion_id, ubicacion_id, variant_id, sku, nombre, cantidad_c, costo_c)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const l of lineas) ins.run(rid, l.ubicacion_id, l.variant_id, l.sku ?? null, l.nombre, l.cantidad_c, l.costo_c);
    return rid;
  });

  return { recepcion: await sincronizar(db, atlas, ctx, id), nueva: true };
}

/** Manda (o vuelve a mandar) la recepción a Atlas ONE. Nunca duplica la entrada allá. */
export async function sincronizar(db: Db, atlas: AtlasClient, ctx: Contexto, id: number): Promise<Recepcion> {
  const rec = obtener(db, ctx, id);
  if (rec.estado === 'APLICADA') return rec;

  const limite = new Date(Date.now() - BLOQUEO_MS).toISOString();
  const tomada = db
    .prepare(
      `UPDATE recepciones SET estado = 'SINCRONIZANDO', sincronizando_desde = ?, intentos = intentos + 1
       WHERE id = ? AND (estado IN ('PENDIENTE', 'ERROR') OR (estado = 'SINCRONIZANDO' AND sincronizando_desde < ?))`,
    )
    .run(ahora(), id, limite);
  if (Number(tomada.changes) === 0) throw new HttpError(409, `${rec.folio} ya se está enviando a Atlas ONE.`);

  try {
    let movId = rec.atlas_movimiento_id;
    if (movId == null) {
      const mov = await atlas.crearEntrada(ctx.sesion, {
        branch_id: rec.branch_id,
        proveedor: rec.proveedor,
        notas: notasAtlas(rec),
        lineas: agruparPorVariante(rec.lineas!),
      });
      movId = mov.id;
      // Se guarda YA: si lo que sigue falla, el reintento aplica este mismo documento.
      db.prepare('UPDATE recepciones SET atlas_movimiento_id = ?, atlas_folio = ? WHERE id = ?').run(mov.id, mov.folio, id);
    }

    try {
      await atlas.aplicar(ctx.sesion, movId);
    } catch (e) {
      // 409: quizá ya se aplicó en un intento anterior que no alcanzó a guardar la respuesta.
      if (!(e instanceof AtlasError && e.status === 409)) throw e;
      const mov = await atlas.movimiento(ctx.sesion, movId);
      if (mov.estado !== 'APLICADA') throw e;
    }

    acomodar(db, ctx, rec);
  } catch (e) {
    const msg = e instanceof AtlasError ? `Atlas ONE: ${e.detail}` : (e as Error).message;
    db.prepare("UPDATE recepciones SET estado = 'ERROR', error = ?, sincronizando_desde = NULL WHERE id = ?").run(msg, id);
  }
  return obtener(db, ctx, id);
}

/** Suma las piezas a cada ubicación y deja la bitácora. Una sola transacción. */
function acomodar(db: Db, ctx: Contexto, rec: Recepcion) {
  const ts = ahora();
  const quien = nombreUsuario(ctx.usuario);
  enTransaccion(db, () => {
    const upsert = db.prepare(
      `INSERT INTO existencias_ubicacion (org_id, branch_id, ubicacion_id, variant_id, sku, nombre, cantidad_c, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (ubicacion_id, variant_id) DO UPDATE SET
         cantidad_c = cantidad_c + excluded.cantidad_c, sku = excluded.sku, nombre = excluded.nombre, updated_at = excluded.updated_at
       RETURNING cantidad_c`,
    );
    const bitacora = db.prepare(
      `INSERT INTO movimientos_ubicacion
         (org_id, branch_id, ubicacion_id, variant_id, tipo, cantidad_c, saldo_c, referencia_tipo, referencia_id, usuario, created_at)
       VALUES (?, ?, ?, ?, 'ENTRADA', ?, ?, 'RECEPCION', ?, ?, ?)`,
    );
    for (const l of rec.lineas!) {
      const c = aCentesimas(l.cantidad);
      const saldo = (upsert.get(ctx.sesion.orgId, rec.branch_id, l.ubicacion_id, l.variant_id, l.sku, l.nombre, c, ts) as {
        cantidad_c: number;
      }).cantidad_c;
      bitacora.run(ctx.sesion.orgId, rec.branch_id, l.ubicacion_id, l.variant_id, c, saldo, rec.id, quien, ts);
    }
    db.prepare(
      "UPDATE recepciones SET estado = 'APLICADA', aplicada_at = ?, error = NULL, sincronizando_desde = NULL WHERE id = ?",
    ).run(ts, rec.id);
  });
}

/** Atlas ONE no sabe de ubicaciones: recibe una línea por variante con la suma. */
export function agruparPorVariante(lineas: LineaRecepcion[]) {
  const m = new Map<string, { c: number; costo: number | null }>();
  for (const l of lineas) {
    const prev = m.get(l.variant_id);
    m.set(l.variant_id, {
      c: (prev?.c ?? 0) + aCentesimas(l.cantidad),
      costo: prev?.costo ?? l.costo_unitario,
    });
  }
  return [...m].map(([variant_id, v]) => ({
    variant_id,
    cantidad: (v.c / 100).toFixed(2),
    costo_unitario: v.costo == null ? null : v.costo.toFixed(2),
  }));
}

function notasAtlas(r: Recepcion) {
  return [`WMS ${r.folio}`, r.referencia && `Ref. ${r.referencia}`, r.notas].filter(Boolean).join(' · ').slice(0, 500);
}
