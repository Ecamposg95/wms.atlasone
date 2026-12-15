import { exigirSucursal, type Contexto } from './auth.ts';
import { deCentesimas, type Db } from './db.ts';

/**
 * Historial de movimientos por ubicación: cada cambio que el WMS hizo en dónde
 * está una pieza, con quién, cuándo, el saldo que dejó y el documento que lo
 * causó. Solo lectura; lo ve cualquier rol de bodega.
 */
export const TIPOS = ['ENTRADA', 'SALIDA', 'ACOMODO', 'BAJA', 'CONTEO'] as const;
export const ORIGENES = ['RECEPCION', 'BITACORA', 'CONCILIACION', 'CONTEO', 'REACOMODO', 'TRASPASO'] as const;

const folio = (tipo: string, id: number) =>
  tipo === 'REACOMODO' ? `REA-${String(id).padStart(6, '0')}` : tipo === 'CONTEO' ? `CNT-${String(id).padStart(6, '0')}` : `#${id}`;

export interface Filtro {
  branch_id: number;
  q?: string;
  ubicacion_id?: number;
  variant_id?: string;
  tipo?: string;
  origen?: string;
  /** Fechas locales AAAA-MM-DD, ambas inclusive, en la zona horaria del navegador (`tz` = minutos al oeste de UTC). */
  desde?: string;
  hasta?: string;
  tz?: number;
  limit?: number;
  offset?: number;
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
/** Instante UTC en que empieza ese día local. */
const inicioDia = (dia: string, tz: number, masDias = 0) => {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + masDias) + tz * 60_000).toISOString();
};

export function listar(db: Db, ctx: Contexto, f: Filtro) {
  exigirSucursal(ctx, f.branch_id);
  const where = ['m.org_id = ?', 'm.branch_id = ?'];
  const args: (string | number)[] = [ctx.sesion.orgId, f.branch_id];
  const y = (sql: string, ...v: (string | number)[]) => { where.push(sql); args.push(...v); };
  if (f.ubicacion_id) y('m.ubicacion_id = ?', f.ubicacion_id);
  if (f.variant_id) y('m.variant_id = ?', f.variant_id);
  if (f.tipo && (TIPOS as readonly string[]).includes(f.tipo)) y('m.tipo = ?', f.tipo);
  if (f.origen && (ORIGENES as readonly string[]).includes(f.origen)) y('m.referencia_tipo = ?', f.origen);
  const tz = Number.isFinite(f.tz) ? Math.max(-840, Math.min(840, Math.round(f.tz!))) : 0;
  if (f.desde && FECHA.test(f.desde)) y('m.created_at >= ?', inicioDia(f.desde, tz));
  if (f.hasta && FECHA.test(f.hasta)) y('m.created_at < ?', inicioDia(f.hasta, tz, 1));
  const q = f.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    y("(u.codigo LIKE ? ESCAPE '\\' OR e.sku LIKE ? ESCAPE '\\' OR e.nombre LIKE ? ESCAPE '\\' OR m.usuario LIKE ? ESCAPE '\\')", like, like, like, like);
  }
  // El nombre y el SKU viven en la existencia de esa ubicación (el renglón queda aunque llegue a cero).
  const desde = `FROM movimientos_ubicacion m
    JOIN ubicaciones u ON u.id = m.ubicacion_id
    LEFT JOIN existencias_ubicacion e ON e.ubicacion_id = m.ubicacion_id AND e.variant_id = m.variant_id
    WHERE ${where.join(' AND ')}`;
  const total = (db.prepare(`SELECT COUNT(*) AS n ${desde}`).get(...args) as { n: number }).n;
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 1000);
  const items = db
    .prepare(
      `SELECT m.id, m.created_at, m.tipo, m.cantidad_c, m.saldo_c, m.referencia_tipo, m.referencia_id, m.usuario,
              m.ubicacion_id, u.codigo, m.variant_id, e.sku, e.nombre
       ${desde} ORDER BY m.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, limit, Math.max(f.offset ?? 0, 0))
    .map((r) => ({
      id: r.id as number,
      created_at: r.created_at as string,
      tipo: r.tipo as string,
      cantidad: deCentesimas(r.cantidad_c as number),
      saldo: deCentesimas(r.saldo_c as number),
      origen: r.referencia_tipo as string,
      folio: folio(r.referencia_tipo as string, r.referencia_id as number),
      usuario: (r.usuario as string) ?? null,
      ubicacion_id: r.ubicacion_id as number,
      ubicacion: r.codigo as string,
      variant_id: r.variant_id as string,
      sku: (r.sku as string) ?? null,
      nombre: (r.nombre as string) ?? null,
    }));
  return { total, items };
}
