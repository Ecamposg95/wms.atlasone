/**
 * Cliente de la API de Atlas ONE. Es la ÚNICA puerta del WMS hacia el core:
 * si Atlas ONE cambia un contrato, se ajusta aquí y en ningún otro lado.
 *
 * Cada llamada viaja con el JWT del usuario que opera el WMS, así que los
 * permisos (rol, módulo `logistics`, organización, sucursal) los decide
 * Atlas ONE igual que en su propia app.
 *
 * Solo se usan rutas que el rol BODEGUERO tiene abiertas
 * (atlas-one/app/core/security/rol_confinado.py): `/api/auth`,
 * `/api/users/me` y `/api/bodegas`. Cualquier otra le responde 403.
 */

export class AtlasError extends Error {
  readonly status: number;
  readonly detail: string;
  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

export interface Sesion {
  token: string;
  orgId: number | null;
}

export interface AtlasLogin {
  access_token: string;
  user: { id: number; username: string; full_name?: string | null; role: string; branch_id?: number | null };
  organization?: { id: number; name: string } | null;
  branch?: { id: number; name: string } | null;
}

export interface AtlasUsuario {
  id: number;
  username: string;
  full_name?: string | null;
  role: string;
  branch_id?: number | null;
}

export interface AtlasSucursal {
  id: number;
  nombre: string;
  tipo: string;
  vende: boolean;
}

/** Renglón de `GET /bodegas/existencias` (sin costos ni precios). */
export interface AtlasExistencia {
  variant_id: string;
  nombre: string;
  sku: string | null;
  barcode: string | null;
  talla: string | null;
  color: string | null;
  existencia: string;
}

export interface AtlasMovimiento {
  id: number;
  folio: string;
  estado: string;
}

export interface EntradaProveedor {
  branch_id: number;
  proveedor?: string | null;
  notas?: string | null;
  lineas: { variant_id: string; cantidad: string; costo_unitario?: string | null }[];
}

export type TipoSalida = 'USO_INTERNO' | 'MERMA' | 'DEVOLUCION_PROVEEDOR';

/** Salida de bodega: no descuenta hasta que oficina la autoriza. */
export interface Salida {
  tipo: TipoSalida;
  branch_id: number;
  motivo: string;
  notas?: string | null;
  lineas: { variant_id: string; cantidad: string }[];
}

type Fetch = typeof fetch;

export class AtlasClient {
  private readonly base: string;
  private readonly http: Fetch;
  private readonly timeoutMs: number;
  constructor(base: string, http: Fetch = fetch, timeoutMs = 15000) {
    this.base = base;
    this.http = http;
    this.timeoutMs = timeoutMs;
  }

  private async pedir<T>(ruta: string, init: RequestInit & { sesion?: Sesion } = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.sesion) {
      headers.set('Authorization', `Bearer ${init.sesion.token}`);
      if (init.sesion.orgId != null) headers.set('X-Organization-ID', String(init.sesion.orgId));
    }
    let res: Response;
    try {
      res = await this.http(`${this.base}/api${ruta}`, {
        ...init,
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new AtlasError(503, `Atlas ONE no responde (${(e as Error).message}).`);
    }
    if (!res.ok) throw new AtlasError(res.status, await detalle(res));
    return (await res.json()) as T;
  }

  private json<T>(ruta: string, sesion: Sesion, method: string, body?: unknown) {
    return this.pedir<T>(ruta, {
      method,
      sesion,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  login(username: string, pin: string) {
    return this.pedir<AtlasLogin>('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username, password: pin }).toString(),
    });
  }

  yo(s: Sesion) {
    return this.pedir<AtlasUsuario>('/users/me', { sesion: s });
  }

  /** Sucursales donde el usuario puede operar bodega. Exige rol de bodega y módulo `logistics`. */
  sucursales(s: Sesion) {
    return this.pedir<AtlasSucursal[]>('/bodegas/ubicaciones', { sesion: s });
  }

  /**
   * Busca en todo el catálogo de la organización (`todas=true`, también lo que
   * nunca ha tenido existencia en la sucursal) por nombre, SKU o código de
   * barras exacto. Es el buscador de Bodega: el de `/products` le está
   * cerrado al bodeguero.
   */
  buscarEnCatalogo(s: Sesion, branchId: number, q: string, limit = 20) {
    const p = new URLSearchParams({ branch_id: String(branchId), q, todas: 'true', limit: String(limit) });
    return this.pedir<{ total: number; items: AtlasExistencia[] }>(`/bodegas/existencias?${p}`, { sesion: s });
  }

  /**
   * Toda la existencia de la sucursal (lo que tiene renglón de existencia en
   * Atlas ONE), recorriendo las páginas de 200.
   */
  async existenciasSucursal(s: Sesion, branchId: number): Promise<AtlasExistencia[]> {
    const todo: AtlasExistencia[] = [];
    for (let offset = 0; ; offset += 200) {
      const p = new URLSearchParams({ branch_id: String(branchId), limit: '200', offset: String(offset) });
      const r = await this.pedir<{ total: number; items: AtlasExistencia[] }>(`/bodegas/existencias?${p}`, { sesion: s });
      todo.push(...r.items);
      if (r.items.length === 0 || todo.length >= r.total) return todo;
    }
  }

  crearEntrada(s: Sesion, e: EntradaProveedor) {
    return this.json<AtlasMovimiento>('/bodegas/movimientos', s, 'POST', { tipo: 'ENTRADA_PROVEEDOR', ...e });
  }

  aplicar(s: Sesion, movimientoId: number) {
    return this.json<AtlasMovimiento>(`/bodegas/movimientos/${movimientoId}/aplicar`, s, 'POST');
  }

  crearSalida(s: Sesion, e: Salida) {
    return this.json<AtlasMovimiento>('/bodegas/movimientos', s, 'POST', e);
  }

  /** Pide autorización: aparta las piezas, no descuenta. */
  solicitar(s: Sesion, movimientoId: number) {
    return this.json<AtlasMovimiento>(`/bodegas/movimientos/${movimientoId}/solicitar`, s, 'POST');
  }

  /** Autoriza la salida: aquí descuenta. Solo gerente, administrador o dueño (403 a los demás). */
  aprobar(s: Sesion, movimientoId: number) {
    return this.json<AtlasMovimiento>(`/bodegas/movimientos/${movimientoId}/aprobar`, s, 'POST', {});
  }

  rechazar(s: Sesion, movimientoId: number, nota: string) {
    return this.json<AtlasMovimiento>(`/bodegas/movimientos/${movimientoId}/rechazar`, s, 'POST', { nota });
  }

  /** Cancela un borrador. */
  cancelar(s: Sesion, movimientoId: number) {
    return this.json<AtlasMovimiento>(`/bodegas/movimientos/${movimientoId}`, s, 'DELETE');
  }

  movimiento(s: Sesion, movimientoId: number) {
    return this.pedir<AtlasMovimiento>(`/bodegas/movimientos/${movimientoId}`, { sesion: s });
  }
}

async function detalle(res: Response): Promise<string> {
  try {
    const b = (await res.json()) as { detail?: unknown };
    if (typeof b.detail === 'string') return b.detail;
    if (Array.isArray(b.detail)) return b.detail.map((d: { msg?: string }) => d.msg ?? '').join('; ');
  } catch {
    /* cuerpo no JSON */
  }
  return `Atlas ONE respondió ${res.status}.`;
}
