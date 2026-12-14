import { createHash } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { AtlasError, type AtlasClient, type AtlasSucursal, type AtlasUsuario, type Sesion } from './atlas.ts';

/** Lo que cada ruta sabe del usuario, siempre confirmado por Atlas ONE. */
export interface Contexto {
  sesion: Sesion & { orgId: number };
  usuario: AtlasUsuario;
  sucursales: AtlasSucursal[];
}

export type Env = { Variables: { ctx: Contexto } };

const TTL_MS = 60_000;

/**
 * Valida el token contra Atlas ONE en cada petición (con 60 s de caché).
 * `GET /bodegas/ubicaciones` confirma de una vez: token vigente, pertenencia a
 * la organización, rol de bodega y módulo `logistics` encendido.
 */
export function autenticar(atlas: AtlasClient): MiddlewareHandler<Env> {
  const cache = new Map<string, { hasta: number; ctx: Contexto }>();

  return async (c, next) => {
    const auth = c.req.header('Authorization') ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const orgId = Number(c.req.header('X-Organization-ID'));
    if (!token) return c.json({ detail: 'Inicia sesión.' }, 401);
    if (!Number.isInteger(orgId) || orgId <= 0) return c.json({ detail: 'Falta la organización (X-Organization-ID).' }, 400);

    const llave = createHash('sha256').update(`${orgId}:${token}`).digest('hex');
    const hit = cache.get(llave);
    let ctx = hit && hit.hasta > Date.now() ? hit.ctx : undefined;
    if (!ctx) {
      const sesion = { token, orgId };
      try {
        const [usuario, sucursales] = await Promise.all([atlas.yo(sesion), atlas.sucursales(sesion)]);
        ctx = { sesion, usuario, sucursales };
      } catch (e) {
        cache.delete(llave);
        if (e instanceof AtlasError) return c.json({ detail: e.detail }, e.status === 401 || e.status === 403 ? e.status : 502);
        throw e;
      }
      cache.set(llave, { hasta: Date.now() + TTL_MS, ctx });
      if (cache.size > 500) for (const [k, v] of cache) if (v.hasta <= Date.now()) cache.delete(k);
    }
    c.set('ctx', ctx);
    await next();
  };
}

/** La sucursal pedida debe ser una de las que Atlas ONE le deja operar. */
export function exigirSucursal(ctx: Contexto, branchId: number): AtlasSucursal {
  const s = ctx.sucursales.find((x) => x.id === branchId);
  if (!s) throw new HttpError(404, 'Sucursal no encontrada o sin acceso.');
  return s;
}

export type StatusHttp = 400 | 401 | 403 | 404 | 409 | 422 | 502 | 503;

export class HttpError extends Error {
  readonly status: StatusHttp;
  constructor(status: StatusHttp, message: string) {
    super(message);
    this.status = status;
  }
}

export const nombreUsuario = (u: AtlasUsuario) => u.full_name || u.username;
