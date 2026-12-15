import type { AtlasClient } from './atlas.ts';
import type { Contexto } from './auth.ts';
import { ahora, enTransaccion, type Db } from './db.ts';

/**
 * Directorio de personal de la organización, para elegir a la persona de una
 * tarjeta de bitácora.
 *
 * En Atlas ONE la lista de usuarios solo la leen administración y dueño (es
 * información de administración: usuario, rol, PIN de reimpresión…), así que
 * un bodeguero o gerente no puede pedirla. El WMS guarda SOLO nombre, rol y
 * sucursal, y lo pone al día cada vez que un administrador o dueño usa la
 * Bitácora; con eso cualquier rol de bodega elige de la lista.
 */
export interface Persona {
  id: number;
  nombre: string;
  rol: string;
  branch_id: number | null;
}

const PUEDEN_LEER = ['ADMINISTRADOR', 'DUEÑO'];
/** No se vuelve a pedir a Atlas ONE antes de esto. */
const FRESCO_MS = 10 * 60_000;

export const puedeActualizar = (ctx: Contexto) => PUEDEN_LEER.includes(ctx.usuario.role);

export function listar(db: Db, orgId: number): { personas: Persona[]; actualizado: string | null } {
  const personas = db
    .prepare('SELECT user_id, nombre, rol, branch_id FROM personal WHERE org_id = ? AND activo = 1 ORDER BY nombre COLLATE NOCASE')
    .all(orgId)
    .map((p) => ({ id: p.user_id as number, nombre: p.nombre as string, rol: p.rol as string, branch_id: (p.branch_id as number) ?? null }));
  const u = db.prepare('SELECT MAX(updated_at) AS t FROM personal WHERE org_id = ?').get(orgId) as { t: string | null };
  return { personas, actualizado: u.t };
}

export function buscar(db: Db, orgId: number, userId: number): Persona | undefined {
  const p = db.prepare('SELECT user_id, nombre, rol, branch_id FROM personal WHERE org_id = ? AND user_id = ? AND activo = 1').get(orgId, userId);
  return p && { id: p.user_id as number, nombre: p.nombre as string, rol: p.rol as string, branch_id: (p.branch_id as number) ?? null };
}

/** Trae el personal de Atlas ONE con la sesión de este usuario (403 si no es administrador o dueño). */
export async function actualizar(db: Db, atlas: AtlasClient, ctx: Contexto) {
  const org = ctx.sesion.orgId;
  const usuarios = await atlas.usuarios(ctx.sesion);
  const ts = ahora();
  enTransaccion(db, () => {
    // Quien ya no viene en la lista deja de ofrecerse, pero su nombre sigue en las tarjetas viejas.
    db.prepare('UPDATE personal SET activo = 0, updated_at = ? WHERE org_id = ?').run(ts, org);
    const ins = db.prepare(
      `INSERT INTO personal (org_id, user_id, nombre, rol, branch_id, activo, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (org_id, user_id) DO UPDATE SET
         nombre = excluded.nombre, rol = excluded.rol, branch_id = excluded.branch_id, activo = excluded.activo, updated_at = excluded.updated_at`,
    );
    for (const u of usuarios)
      ins.run(org, u.id, (u.full_name || u.username).trim(), u.role, u.branch_id ?? null, u.is_active === false ? 0 : 1, ts);
  });
  return listar(db, org);
}

/** Si quien consulta puede leer la lista y la copia ya es vieja, la refresca. Una falla no detiene la pantalla. */
export async function actualizarSiToca(db: Db, atlas: AtlasClient, ctx: Contexto) {
  if (!puedeActualizar(ctx)) return;
  const { actualizado } = listar(db, ctx.sesion.orgId);
  if (actualizado && Date.now() - new Date(actualizado).getTime() < FRESCO_MS) return;
  try {
    await actualizar(db, atlas, ctx);
  } catch {
    /* se intenta en la siguiente consulta */
  }
}
