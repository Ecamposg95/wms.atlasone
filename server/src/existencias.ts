import { exigirSucursal, type Contexto } from './auth.ts';
import { deCentesimas, type Db } from './db.ts';

export interface ExistenciaUbicacion {
  ubicacion_id: number;
  ubicacion: string;
  zona: string;
  variant_id: string;
  sku: string | null;
  nombre: string;
  cantidad: number;
  updated_at: string;
}

export function listar(
  db: Db,
  ctx: Contexto,
  f: { branch_id: number; ubicacion_id?: number; q?: string; limit?: number; offset?: number },
): { total: number; items: ExistenciaUbicacion[] } {
  exigirSucursal(ctx, f.branch_id);
  const where = ['e.org_id = ?', 'e.branch_id = ?', 'e.cantidad_c <> 0'];
  const args: (string | number)[] = [ctx.sesion.orgId, f.branch_id];
  if (f.ubicacion_id) {
    where.push('e.ubicacion_id = ?');
    args.push(f.ubicacion_id);
  }
  const q = f.q?.trim();
  if (q) {
    where.push("(e.sku LIKE ? ESCAPE '\\' OR e.nombre LIKE ? ESCAPE '\\' OR u.codigo LIKE ? ESCAPE '\\')");
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    args.push(like, like, like);
  }
  const desde = `FROM existencias_ubicacion e JOIN ubicaciones u ON u.id = e.ubicacion_id WHERE ${where.join(' AND ')}`;
  const total = (db.prepare(`SELECT COUNT(*) AS n ${desde}`).get(...args) as { n: number }).n;
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
  const items = db
    .prepare(
      `SELECT e.ubicacion_id, u.codigo, u.zona, e.variant_id, e.sku, e.nombre, e.cantidad_c, e.updated_at
       ${desde} ORDER BY u.codigo, e.nombre LIMIT ? OFFSET ?`,
    )
    .all(...args, limit, Math.max(f.offset ?? 0, 0))
    .map((r) => ({
      ubicacion_id: r.ubicacion_id as number,
      ubicacion: r.codigo as string,
      zona: r.zona as string,
      variant_id: r.variant_id as string,
      sku: (r.sku as string) ?? null,
      nombre: r.nombre as string,
      cantidad: deCentesimas(r.cantidad_c as number),
      updated_at: r.updated_at as string,
    }));
  return { total, items };
}
