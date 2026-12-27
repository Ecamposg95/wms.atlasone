import { z } from 'zod';
import { HttpError, exigirSucursal, nombreUsuario, type Contexto } from './auth.ts';
import { hoyMx } from './bitacora.ts';
import { ahora, type Db } from './db.ts';

/**
 * Libreta de bodega: lo que hoy se apunta a mano en la libreta, en pantalla.
 * Cada apunte dice si entró o salió, qué es, escrito con libertad («tenis Air
 * Force blancos»), de qué marca si se sabe y cuántas piezas. Los productos aún
 * no están definidos: lo que se escribe se recuerda y se ofrece la siguiente vez. Es un registro grueso: no identifica el
 * producto exacto y por eso NO mueve existencia, ni en Atlas ONE ni en las
 * ubicaciones. Un apunte equivocado se anula (queda tachado), no se borra.
 */

/** Prendas que se ofrecen de entrada; las que se escriban a mano se suman solas. */
export const PRENDAS = ['Tenis', 'Sudadera', 'Chamarra', 'Playera', 'Camisa', 'Pantalón', 'Jeans', 'Short', 'Vestido', 'Gorra', 'Bolsa', 'Zapato', 'Accesorio'];

const texto = (max: number) => z.string().trim().min(1).max(max);

export const ApunteIn = z.object({
  branch_id: z.number().int().positive(),
  sentido: z.enum(['ENTRADA', 'SALIDA']),
  /** Qué es, en texto libre. */
  prenda: texto(120),
  marca: texto(80).nullish(),
  cantidad: z.number().int().positive().max(99_999),
  persona: texto(120).nullish(),
  nota: texto(200).nullish(),
});

interface Fila {
  id: number;
  fecha: string;
  sentido: 'ENTRADA' | 'SALIDA';
  prenda: string;
  marca: string | null;
  cantidad: number;
  persona: string | null;
  nota: string | null;
  usuario: string;
  created_at: string;
  anulado_at: string | null;
  anulado_por: string | null;
}

const COLUMNAS = 'id, fecha, sentido, prenda, marca, cantidad, persona, nota, usuario, created_at, anulado_at, anulado_por';

/** «tenis nike » → «Tenis nike»: iguala lo escrito a mano con lo ya usado. */
function igualar(valor: string, conocidos: string[]): string {
  const limpio = valor.replace(/\s+/g, ' ').trim();
  const igual = conocidos.find((c) => c.localeCompare(limpio, 'es', { sensitivity: 'base' }) === 0);
  return igual ?? limpio.charAt(0).toLocaleUpperCase('es') + limpio.slice(1);
}

function usados(db: Db, org: number, branchId: number, columna: 'prenda' | 'marca'): string[] {
  const filas = db
    .prepare(`SELECT ${columna} AS v, COUNT(*) AS n FROM libreta_apuntes WHERE org_id = ? AND branch_id = ? AND ${columna} IS NOT NULL AND anulado_at IS NULL GROUP BY ${columna} ORDER BY n DESC, v`)
    .all(org, branchId) as { v: string }[];
  return filas.map((f) => f.v);
}

export function crear(db: Db, ctx: Contexto, body: z.infer<typeof ApunteIn>, clave: string) {
  exigirSucursal(ctx, body.branch_id);
  const org = ctx.sesion.orgId;
  const previo = db.prepare(`SELECT ${COLUMNAS} FROM libreta_apuntes WHERE org_id = ? AND clave = ?`).get(org, clave) as Fila | undefined;
  if (previo) return { apunte: previo, nuevo: false };
  const prenda = igualar(body.prenda, [...PRENDAS, ...usados(db, org, body.branch_id, 'prenda')]);
  const marca = body.marca ? igualar(body.marca, usados(db, org, body.branch_id, 'marca')) : null;
  const r = db
    .prepare(
      `INSERT INTO libreta_apuntes (org_id, branch_id, fecha, sentido, prenda, marca, cantidad, persona, nota, usuario, clave, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(org, body.branch_id, hoyMx(), body.sentido, prenda, marca, body.cantidad, body.persona ?? null, body.nota ?? null, nombreUsuario(ctx.usuario), clave, ahora());
  const apunte = db.prepare(`SELECT ${COLUMNAS} FROM libreta_apuntes WHERE id = ?`).get(r.lastInsertRowid) as unknown as Fila;
  return { apunte, nuevo: true };
}

export function anular(db: Db, ctx: Contexto, id: number) {
  const org = ctx.sesion.orgId;
  const fila = db.prepare('SELECT branch_id, anulado_at FROM libreta_apuntes WHERE org_id = ? AND id = ?').get(org, id) as { branch_id: number; anulado_at: string | null } | undefined;
  if (!fila) throw new HttpError(404, 'Apunte no encontrado.');
  exigirSucursal(ctx, fila.branch_id);
  if (!fila.anulado_at) db.prepare('UPDATE libreta_apuntes SET anulado_at = ?, anulado_por = ? WHERE id = ?').run(ahora(), nombreUsuario(ctx.usuario), id);
  return db.prepare(`SELECT ${COLUMNAS} FROM libreta_apuntes WHERE id = ?`).get(id) as unknown as Fila;
}

export function dia(db: Db, ctx: Contexto, branchId: number, fecha?: string) {
  exigirSucursal(ctx, branchId);
  const org = ctx.sesion.orgId;
  const f = fecha ?? hoyMx();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new HttpError(400, 'Fecha inválida.');
  const apuntes = db.prepare(`SELECT ${COLUMNAS} FROM libreta_apuntes WHERE org_id = ? AND branch_id = ? AND fecha = ? ORDER BY id DESC`).all(org, branchId, f) as unknown as Fila[];

  const vigentes = apuntes.filter((a) => !a.anulado_at);
  const suma = (s: Fila['sentido']) => vigentes.filter((a) => a.sentido === s).reduce((t, a) => t + a.cantidad, 0);
  const porPrenda = new Map<string, { prenda: string; entradas: number; salidas: number }>();
  for (const a of vigentes) {
    const p = porPrenda.get(a.prenda) ?? { prenda: a.prenda, entradas: 0, salidas: 0 };
    if (a.sentido === 'ENTRADA') p.entradas += a.cantidad;
    else p.salidas += a.cantidad;
    porPrenda.set(a.prenda, p);
  }

  const prendasUsadas = usados(db, org, branchId, 'prenda');
  return {
    fecha: f,
    hoy: hoyMx(),
    apuntes,
    total_entradas: suma('ENTRADA'),
    total_salidas: suma('SALIDA'),
    resumen: [...porPrenda.values()].sort((a, b) => a.prenda.localeCompare(b.prenda, 'es')),
    /** Lo ya apuntado, lo más usado primero: se ofrece para no volver a escribirlo. */
    frecuentes: prendasUsadas.slice(0, 40),
    prendas: [...PRENDAS, ...prendasUsadas.filter((p) => !PRENDAS.includes(p))],
    marcas: usados(db, org, branchId, 'marca'),
    personas: (db
      .prepare('SELECT persona AS v, MAX(id) AS u FROM libreta_apuntes WHERE org_id = ? AND branch_id = ? AND persona IS NOT NULL GROUP BY persona ORDER BY u DESC LIMIT 50')
      .all(org, branchId) as { v: string }[]).map((x) => x.v),
  };
}
