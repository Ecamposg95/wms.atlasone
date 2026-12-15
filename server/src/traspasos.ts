import { z } from 'zod';
import { AtlasError, type AtlasClient, type AtlasTraspaso } from './atlas.ts';
import { HttpError, exigirSucursal, type Contexto, type StatusHttp } from './auth.ts';
import { ahora, type Db } from './db.ts';

/**
 * Traspasos entre sucursales. El documento vive en Atlas ONE (allá se mueve la
 * existencia): el WMS lo captura, lo envía, lo recibe y aclara diferencias con
 * las mismas reglas. Lo único propio es la llave de idempotencia del envío.
 *
 * Las ubicaciones del WMS no se tocan aquí: lo que salió queda «de más» y lo
 * que llegó «sin ubicar» en Conciliación, donde se da de baja o se acomoda.
 */
const cantidad = z.number().positive().max(1_000_000);

export const TraspasoIn = z.object({
  branch_id: z.number().int().positive(),
  destino_branch_id: z.number().int().positive(),
  notas: z.string().trim().max(300).optional(),
  lineas: z.array(z.object({ variant_id: z.string().min(1).max(64), cantidad })).min(1, 'Agrega al menos un producto.').max(200),
});
export const RecibirIn = z.object({
  lineas: z.array(z.object({ linea_id: z.number().int().positive(), cantidad_recibida: z.number().min(0).max(1_000_000) })).max(200),
});
export const ResolverIn = z.object({
  lineas: z.array(z.object({ linea_id: z.number().int().positive(), resolucion: z.enum(['MERMA', 'REGRESO', 'ERROR_CONTEO', 'RECHAZO']) })).min(1).max(200),
  nota: z.string().trim().max(300).optional(),
});

/** Un rechazo de Atlas ONE por regla de negocio se muestra tal cual (no como falla de conexión). */
async function conAtlas<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AtlasError && [403, 404, 409, 422].includes(e.status)) throw new HttpError(e.status as StatusHttp, e.detail);
    throw e;
  }
}

function leer(m: AtlasTraspaso, branchId?: number) {
  return {
    id: m.id,
    folio: m.folio,
    estado: m.estado,
    branch_id: m.branch_id,
    origen: m.ubicacion,
    destino_branch_id: m.destino_branch_id ?? null,
    destino: m.destino ?? null,
    /** Visto desde la sucursal consultada. */
    sentido: branchId === undefined ? null : m.branch_id === branchId ? 'SALE' : 'LLEGA',
    notas: m.notas ?? null,
    piezas: Number(m.piezas),
    renglones: m.renglones,
    creado_por: m.creado_por ?? null,
    created_at: m.created_at ?? null,
    enviado_at: m.enviado_at ?? null,
    recibido_por: m.recibido_por ?? null,
    recibido_at: m.recibido_at ?? null,
    resuelto_por: m.resuelto_por ?? null,
    nota_resolucion: m.nota_resolucion ?? null,
    lineas: (m.lineas ?? []).map((l) => ({
      id: l.id,
      variant_id: l.variant_id,
      nombre: l.nombre,
      sku: l.sku ?? null,
      cantidad: Number(l.cantidad),
      cantidad_recibida: l.cantidad_recibida == null ? null : Number(l.cantidad_recibida),
      resolucion: l.resolucion ?? null,
    })),
  };
}

/** El traspaso debe salir de, o llegar a, una sucursal que el usuario opera. */
async function traer(atlas: AtlasClient, ctx: Contexto, id: number) {
  const m = await conAtlas(() => atlas.traspaso(ctx.sesion, id));
  const mias = new Set(ctx.sucursales.map((s) => s.id));
  if (m.tipo !== 'TRASPASO' || !(mias.has(m.branch_id) || (m.destino_branch_id != null && mias.has(m.destino_branch_id))))
    throw new HttpError(404, 'Traspaso no encontrado.');
  return m;
}

export async function listar(atlas: AtlasClient, ctx: Contexto, branchId: number) {
  exigirSucursal(ctx, branchId);
  const [movs, destinos] = await Promise.all([
    conAtlas(() => atlas.traspasos(ctx.sesion, branchId)),
    conAtlas(() => atlas.destinos(ctx.sesion)),
  ]);
  return {
    // Borradores y cancelados no son traspasos en curso: los de un envío rechazado quedan cancelados en Atlas ONE.
    items: movs.items.filter((m) => m.estado !== 'CANCELADA' && m.estado !== 'BORRADOR').map((m) => leer(m, branchId)),
    destinos: destinos.filter((d) => d.id !== branchId).map((d) => ({ id: d.id, nombre: d.nombre })),
  };
}

export async function obtener(atlas: AtlasClient, ctx: Contexto, id: number) {
  return leer(await traer(atlas, ctx, id));
}

/** Captura y envía: la existencia sale del origen y queda en tránsito. Repetir con la misma llave no envía doble. */
export async function enviar(db: Db, atlas: AtlasClient, ctx: Contexto, b: z.infer<typeof TraspasoIn>, clave: string) {
  exigirSucursal(ctx, b.branch_id);
  if (b.destino_branch_id === b.branch_id) throw new HttpError(422, 'El destino debe ser otra sucursal.');
  const org = ctx.sesion.orgId;
  const previo = db.prepare('SELECT atlas_id FROM traspasos_envios WHERE org_id = ? AND clave = ?').get(org, clave) as { atlas_id: number } | undefined;
  let id = previo?.atlas_id;
  if (!id) {
    // Atlas ONE suma un producto repetido como renglones aparte; aquí va uno por producto.
    const porVariante = new Map<string, number>();
    for (const l of b.lineas) porVariante.set(l.variant_id, (porVariante.get(l.variant_id) ?? 0) + Math.round(l.cantidad * 100));
    const m = await conAtlas(() =>
      atlas.crearTraspaso(ctx.sesion, {
        branch_id: b.branch_id,
        destino_branch_id: b.destino_branch_id,
        notas: b.notas || null,
        lineas: [...porVariante].map(([variant_id, c]) => ({ variant_id, cantidad: (c / 100).toFixed(2) })),
      }),
    );
    id = m.id;
    db.prepare('INSERT INTO traspasos_envios (org_id, clave, atlas_id, created_at) VALUES (?, ?, ?, ?)').run(org, clave, id, ahora());
  }
  let m = await conAtlas(() => atlas.traspaso(ctx.sesion, id));
  if (m.estado === 'BORRADOR') {
    try {
      m = await atlas.enviarTraspaso(ctx.sesion, id);
    } catch (e) {
      // Atlas ONE lo rechazó (p. ej. no hay piezas): se cancela el borrador para poder corregir y reenviar.
      if (e instanceof AtlasError && e.status >= 400 && e.status < 500) {
        await atlas.cancelar(ctx.sesion, id).catch(() => {});
        db.prepare('DELETE FROM traspasos_envios WHERE org_id = ? AND clave = ?').run(org, clave);
      }
      return conAtlas(() => Promise.reject(e));
    }
  }
  return leer(m, b.branch_id);
}

export async function recibir(atlas: AtlasClient, ctx: Contexto, id: number, b: z.infer<typeof RecibirIn>) {
  await traer(atlas, ctx, id);
  const lineas = b.lineas.map((l) => ({ linea_id: l.linea_id, cantidad_recibida: l.cantidad_recibida.toFixed(2) }));
  return leer(await conAtlas(() => atlas.recibirTraspaso(ctx.sesion, id, lineas)));
}

export async function resolver(atlas: AtlasClient, ctx: Contexto, id: number, b: z.infer<typeof ResolverIn>) {
  await traer(atlas, ctx, id);
  return leer(await conAtlas(() => atlas.resolverTraspaso(ctx.sesion, id, b.lineas, b.nota || null)));
}
