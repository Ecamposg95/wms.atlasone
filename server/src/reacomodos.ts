import { z } from 'zod';
import { HttpError, exigirSucursal, nombreUsuario, type Contexto } from './auth.ts';
import { aCentesimas, ahora, deCentesimas, enTransaccion, type Db } from './db.ts';
import { moverExistencia } from './inventario.ts';

/**
 * Reacomodo: pasar piezas de una ubicación a otra dentro de la misma bodega.
 * Es solo del WMS: la existencia de la sucursal en Atlas ONE no cambia, así que
 * no hay nada que mandar allá ni que autorizar. Lo hace cualquier rol de bodega.
 */
export const ReacomodoIn = z.object({
  branch_id: z.number().int().positive(),
  origen_id: z.number().int().positive(),
  destino_id: z.number().int().positive(),
  lineas: z.array(z.object({ variant_id: z.string().min(1).max(64), cantidad: z.number().positive().max(1_000_000) })).min(1).max(300),
  nota: z.string().trim().max(300).optional(),
});

type Fila = Record<string, unknown>;
const folio = (id: number) => `REA-${String(id).padStart(6, '0')}`;

function leer(db: Db, org: number, filtro: string, args: (number | string)[]) {
  const docs = db
    .prepare(
      `SELECT r.id, r.nota, r.usuario, r.created_at, o.codigo AS origen, d.codigo AS destino
       FROM reacomodos r JOIN ubicaciones o ON o.id = r.origen_id JOIN ubicaciones d ON d.id = r.destino_id
       WHERE r.org_id = ? AND ${filtro} ORDER BY r.id DESC LIMIT 50`,
    )
    .all(org, ...args) as Fila[];
  const lineas = db.prepare('SELECT variant_id, sku, nombre, cantidad_c FROM reacomodo_lineas WHERE reacomodo_id = ? ORDER BY rowid');
  return docs.map((r) => {
    const ls = (lineas.all(r.id as number) as Fila[]).map((l) => ({
      variant_id: l.variant_id as string, sku: (l.sku as string) ?? null, nombre: l.nombre as string, cantidad: deCentesimas(l.cantidad_c as number),
    }));
    return {
      id: r.id as number, folio: folio(r.id as number), origen: r.origen as string, destino: r.destino as string,
      nota: (r.nota as string) ?? null, usuario: (r.usuario as string) ?? null, created_at: r.created_at as string,
      piezas: deCentesimas(ls.reduce((s, l) => s + aCentesimas(l.cantidad), 0)), lineas: ls,
    };
  });
}

export function listar(db: Db, ctx: Contexto, branchId: number) {
  exigirSucursal(ctx, branchId);
  return leer(db, ctx.sesion.orgId, 'r.branch_id = ?', [branchId]);
}

export function crear(db: Db, ctx: Contexto, body: z.infer<typeof ReacomodoIn>, clave?: string) {
  exigirSucursal(ctx, body.branch_id);
  const org = ctx.sesion.orgId;
  if (clave) {
    // El mismo envío repetido (doble toque, reintento sin red) no mueve dos veces.
    const previo = leer(db, org, 'r.clave = ?', [clave])[0];
    if (previo) return previo;
  }
  if (body.origen_id === body.destino_id) throw new HttpError(422, 'El origen y el destino son la misma ubicación.');
  const ubicacion = db.prepare('SELECT id, codigo, activa FROM ubicaciones WHERE id = ? AND org_id = ? AND branch_id = ?');
  const origen = ubicacion.get(body.origen_id, org, body.branch_id) as Fila | undefined;
  const destino = ubicacion.get(body.destino_id, org, body.branch_id) as Fila | undefined;
  if (!origen) throw new HttpError(404, 'La ubicación de origen no existe en esta sucursal.');
  if (!destino) throw new HttpError(404, 'La ubicación de destino no existe en esta sucursal.');
  // De una ubicación inactiva sí se puede sacar (para vaciarla); meter, no.
  if (!destino.activa) throw new HttpError(422, `${destino.codigo} está inactiva: elige otra ubicación de destino.`);

  // Un producto repetido en el envío se suma.
  const pedido = new Map<string, number>();
  for (const l of body.lineas) pedido.set(l.variant_id, (pedido.get(l.variant_id) ?? 0) + aCentesimas(l.cantidad));

  const ts = ahora();
  const quien = nombreUsuario(ctx.usuario);
  const id = enTransaccion(db, () => {
    const hay = db.prepare('SELECT sku, nombre, cantidad_c FROM existencias_ubicacion WHERE ubicacion_id = ? AND variant_id = ?');
    const rid = Number(
      db.prepare('INSERT INTO reacomodos (org_id, branch_id, origen_id, destino_id, nota, usuario, clave, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(org, body.branch_id, body.origen_id, body.destino_id, body.nota || null, quien, clave ?? null, ts).lastInsertRowid,
    );
    const linea = db.prepare('INSERT INTO reacomodo_lineas (reacomodo_id, variant_id, sku, nombre, cantidad_c) VALUES (?, ?, ?, ?, ?)');
    for (const [variant_id, cantidad_c] of pedido) {
      const e = hay.get(body.origen_id, variant_id) as Fila | undefined;
      const tiene = (e?.cantidad_c as number) ?? 0;
      if (!e || tiene <= 0) throw new HttpError(422, `${origen.codigo} no tiene ese producto.`);
      if (cantidad_c > tiene) throw new HttpError(422, `${origen.codigo} solo tiene ${deCentesimas(tiene)} de ${e.nombre}.`);
      const base = {
        org_id: org, branch_id: body.branch_id, variant_id, sku: (e.sku as string) ?? null, nombre: e.nombre as string,
        tipo: 'ACOMODO' as const, referencia_tipo: 'REACOMODO' as const, referencia_id: rid, usuario: quien, ts,
      };
      moverExistencia(db, { ...base, ubicacion_id: body.origen_id, cantidad_c: -cantidad_c });
      moverExistencia(db, { ...base, ubicacion_id: body.destino_id, cantidad_c });
      linea.run(rid, variant_id, base.sku, base.nombre, cantidad_c);
    }
    return rid;
  });
  return leer(db, org, 'r.id = ?', [id])[0];
}
