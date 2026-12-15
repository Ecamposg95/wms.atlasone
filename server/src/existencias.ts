import type { AtlasClient } from './atlas.ts';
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

/**
 * Atlas ONE entrega a la bodega el nombre de venta ya armado
 * («Marca · Prenda Modelo · Color, Talla M», o «Prenda (Color / M)» sin marca
 * ni modelo) y no la marca aparte. La etiqueta los quiere separados.
 */
export function partirNombre(nombre: string, talla: string | null, color: string | null): { marca: string | null; producto: string } {
  const t = (talla ?? '').trim(), c = (color ?? '').trim();
  const partes = nombre.split(' · ').map((x) => x.trim()).filter(Boolean);
  const atributos = [c, t && `Talla ${t}`].filter(Boolean).join(', ');
  if (atributos && partes.length > 1 && partes[partes.length - 1] === atributos) partes.pop();
  if (partes.length >= 2) return { marca: partes[0], producto: partes.slice(1).join(' · ') };
  const viejo = [c, t].filter(Boolean).join(' / ');
  const solo = partes[0] ?? nombre;
  return { marca: null, producto: viejo && solo.endsWith(` (${viejo})`) ? solo.slice(0, -viejo.length - 3) : solo };
}

export interface ProductoInventario {
  variant_id: string;
  nombre: string;
  sku: string | null;
  barcode: string | null;
  talla: string | null;
  color: string | null;
  /** Marca y nombre de la prenda por separado (para la etiqueta). */
  marca: string | null;
  producto: string;
  /** Lo que Atlas ONE tiene en la sucursal. */
  existencia: number;
  /** Piezas de salidas por autorizar. */
  apartado: number;
  disponible: number;
  /** En qué ubicaciones del WMS está. */
  ubicaciones: { ubicacion: string; cantidad: number }[];
}

/**
 * Inventario de productos de la sucursal: la existencia la da Atlas ONE (es su
 * dato) y el WMS le agrega en qué ubicaciones está cada producto.
 */
export async function inventario(
  db: Db,
  atlas: AtlasClient,
  ctx: Contexto,
  f: { branch_id: number; q?: string; todas?: boolean; limit?: number; offset?: number },
): Promise<{ total: number; items: ProductoInventario[] }> {
  exigirSucursal(ctx, f.branch_id);
  const r = await atlas.existencias(ctx.sesion, f.branch_id, {
    q: (f.q ?? '').trim(),
    todas: !!f.todas,
    limit: Math.min(Math.max(f.limit ?? 50, 1), 200),
    offset: Math.max(f.offset ?? 0, 0),
  });
  const ids = r.items.map((i) => i.variant_id);
  const donde = new Map<string, { ubicacion: string; cantidad: number }[]>();
  if (ids.length)
    for (const u of db
      .prepare(
        `SELECT e.variant_id, u.codigo, e.cantidad_c FROM existencias_ubicacion e JOIN ubicaciones u ON u.id = e.ubicacion_id
         WHERE e.org_id = ? AND e.branch_id = ? AND e.cantidad_c > 0 AND e.variant_id IN (${ids.map(() => '?').join(',')})
         ORDER BY u.codigo`,
      )
      .all(ctx.sesion.orgId, f.branch_id, ...ids)) {
      const k = u.variant_id as string;
      donde.set(k, [...(donde.get(k) ?? []), { ubicacion: u.codigo as string, cantidad: deCentesimas(u.cantidad_c as number) }]);
    }
  return {
    total: r.total,
    items: r.items.map((i) => ({
      variant_id: i.variant_id,
      nombre: i.nombre,
      sku: i.sku,
      barcode: i.barcode,
      talla: i.talla,
      color: i.color,
      ...partirNombre(i.nombre, i.talla, i.color),
      existencia: Number(i.existencia),
      apartado: Number(i.apartado ?? 0),
      disponible: Number(i.disponible ?? i.existencia),
      ubicaciones: donde.get(i.variant_id) ?? [],
    })),
  };
}
