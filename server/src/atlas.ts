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
 * Las excepciones solo se llaman con sesión de administración o dueño:
 * `usuarios()` (ver personal.ts) y `ajustar()` / `kardex()` (ver ajustes-atlas.ts).
 * El catálogo (`/products`, `/departments`, `/brands`) y las etiquetas
 * (`/labels`) se llaman con la sesión de quien opera y Atlas ONE decide: al
 * bodeguero le responde 403 (ver productos.ts).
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

/** Renglón de `GET /users/` (solo administración y dueño). */
export interface AtlasPersona {
  id: number;
  username: string;
  full_name?: string | null;
  role: string;
  branch_id?: number | null;
  is_active?: boolean;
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
  apartado?: string;
  disponible?: string;
}

export interface AtlasMovimiento {
  id: number;
  folio: string;
  estado: string;
}

/** Traspaso entre sucursales, como lo devuelve Bodega (el listado viene sin `lineas`). */
export interface AtlasTraspaso extends AtlasMovimiento {
  tipo: string;
  branch_id: number;
  ubicacion: string;
  destino_branch_id?: number | null;
  destino?: string | null;
  notas?: string | null;
  piezas: string;
  renglones: number;
  creado_por?: string | null;
  created_at?: string | null;
  enviado_at?: string | null;
  recibido_por?: string | null;
  recibido_at?: string | null;
  resuelto_por?: string | null;
  nota_resolucion?: string | null;
  lineas?: { id: number; variant_id: string; nombre: string; sku?: string | null; cantidad: string; cantidad_recibida?: string | null; resolucion?: string | null }[];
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

/** Renglón del kardex de Atlas ONE (`MovementRead`). */
export interface AtlasKardex {
  id: number;
  movement_type: string;
  qty_change: string | number;
  qty_after: string | number;
  reference: string | null;
  created_at: string;
  user_name: string;
}

/** Lo que el WMS usa de `ProductRead`. */
export interface AtlasProducto {
  id: string;
  name: string;
  description?: string | null;
  unit?: string | null;
  is_active: boolean;
  department?: { id: string; name: string } | null;
  department_name?: string | null;
  brand_id?: string | null;
  brand_name?: string | null;
  gender?: string | null;
  model?: string | null;
  material?: string | null;
  variants?: {
    id: string; sku: string; barcode?: string | null; variant_name?: string | null; color?: string | null; size?: string | null;
    price: string | number; cost?: string | number | null; stock_total?: string | number;
  }[];
}

/** Respuesta de `POST /labels/preview`: el dibujo de la etiqueta en puntos de impresora. */
export interface AtlasEtiquetaVista {
  width: number;
  height: number;
  descripcion: string;
  kind: string;
  warning: string;
  elements: (
    | { type: 'text'; x: number; y: number; height: number; text: string; width?: number | null; align: string }
    | { type: 'barcode'; x: number; y: number; height: number; bits: string; module_width: number; kind: string; data: string; interpretation: string }
  )[];
  zpl: string;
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
    if (res.status === 204) return undefined as T;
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

  /** Todo el personal de la organización. Atlas ONE solo se lo da a administración y dueño (403 al resto). */
  async usuarios(s: Sesion): Promise<AtlasPersona[]> {
    const todo: AtlasPersona[] = [];
    for (let skip = 0; skip < 5000; skip += 100) {
      const pagina = await this.pedir<AtlasPersona[]>(`/users/?skip=${skip}&limit=100`, { sesion: s });
      todo.push(...pagina);
      if (pagina.length < 100) break;
    }
    return todo;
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

  /** Una página de existencias de la sucursal; `todas` incluye el catálogo sin existencia ahí. */
  existencias(s: Sesion, branchId: number, f: { q?: string; todas?: boolean; limit: number; offset: number }) {
    const p = new URLSearchParams({ branch_id: String(branchId), limit: String(f.limit), offset: String(f.offset) });
    if (f.q) p.set('q', f.q);
    if (f.todas) p.set('todas', 'true');
    return this.pedir<{ total: number; items: AtlasExistencia[] }>(`/bodegas/existencias?${p}`, { sesion: s });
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

  /** A dónde se puede mandar un traspaso: todas las sucursales activas. */
  destinos(s: Sesion) {
    return this.pedir<AtlasSucursal[]>('/bodegas/destinos', { sesion: s });
  }

  /** Traspasos que salen de la sucursal o vienen hacia ella. */
  traspasos(s: Sesion, branchId: number, limit = 60) {
    return this.pedir<{ total: number; items: AtlasTraspaso[] }>(`/bodegas/movimientos?branch_id=${branchId}&tipo=TRASPASO&limit=${limit}`, { sesion: s });
  }

  traspaso(s: Sesion, id: number) {
    return this.pedir<AtlasTraspaso>(`/bodegas/movimientos/${id}`, { sesion: s });
  }

  crearTraspaso(s: Sesion, t: { branch_id: number; destino_branch_id: number; notas?: string | null; lineas: { variant_id: string; cantidad: string }[] }) {
    return this.json<AtlasTraspaso>('/bodegas/movimientos', s, 'POST', { tipo: 'TRASPASO', ...t });
  }

  /** Sale del origen y queda en tránsito. */
  enviarTraspaso(s: Sesion, id: number) {
    return this.json<AtlasTraspaso>(`/bodegas/movimientos/${id}/enviar`, s, 'POST');
  }

  /** Lo que contó el destino; si no cuadra queda con diferencia. */
  recibirTraspaso(s: Sesion, id: number, lineas: { linea_id: number; cantidad_recibida: string }[]) {
    return this.json<AtlasTraspaso>(`/bodegas/movimientos/${id}/recibir`, s, 'POST', { lineas });
  }

  /** Aclara las diferencias. Solo gerente, administrador o dueño. */
  resolverTraspaso(s: Sesion, id: number, lineas: { linea_id: number; resolucion: string }[], nota: string | null) {
    return this.json<AtlasTraspaso>(`/bodegas/movimientos/${id}/resolver`, s, 'POST', { lineas, nota });
  }

  /**
   * Entrada (+) o salida (−) manual en el kardex de Atlas ONE. NO es idempotente:
   * quien llama debe garantizar que no se repite (ver ajustes-atlas.ts).
   * Solo con sesión de administración o dueño.
   */
  ajustar(s: Sesion, a: { variant_id: string; branch_id: number; quantity: string; reason: string; notes: string }) {
    return this.json<AtlasKardex>('/inventory/adjust', s, 'POST', a);
  }

  /** Últimos 100 movimientos del producto en la sucursal. Solo administración o dueño eligen sucursal. */
  kardex(s: Sesion, variantId: string, branchId: number) {
    return this.pedir<AtlasKardex[]>(`/inventory/kardex/${encodeURIComponent(variantId)}?branch_id=${branchId}`, { sesion: s });
  }

  // ── Catálogo: Atlas ONE decide quién puede (403 al bodeguero) ──
  productos(s: Sesion, f: { branch_id: number; search?: string; limit: number; skip: number; include_inactive?: boolean }) {
    const p = new URLSearchParams({ branch_id: String(f.branch_id), limit: String(f.limit), skip: String(f.skip) });
    if (f.search) p.set('search', f.search);
    if (f.include_inactive) p.set('include_inactive', 'true');
    return this.pedir<{ total: number; items: AtlasProducto[] }>(`/products/?${p}`, { sesion: s });
  }

  producto(s: Sesion, id: string) {
    return this.pedir<AtlasProducto>(`/products/${encodeURIComponent(id)}`, { sesion: s });
  }

  departamentos(s: Sesion) {
    return this.pedir<{ id: string; name: string }[]>('/departments/', { sesion: s });
  }

  marcas(s: Sesion) {
    return this.pedir<{ id: string; name: string }[]>('/brands/', { sesion: s });
  }

  skuSugerido(s: Sesion, q: Record<string, string | undefined>) {
    const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => Boolean(e[1])));
    return this.pedir<{ sku: string; available: boolean }>(`/products/sku-suggest?${p}`, { sesion: s });
  }

  /** Alta. No es idempotente, pero el SKU es único: repetirla responde 409. */
  crearProducto(s: Sesion, b: Record<string, unknown>) {
    return this.json<AtlasProducto>('/products/', s, 'POST', b);
  }

  cambiarProducto(s: Sesion, id: string, b: Record<string, unknown>) {
    return this.json<AtlasProducto>(`/products/${encodeURIComponent(id)}`, s, 'PUT', b);
  }

  /** Archiva (borrado suave) el producto y sus variantes. */
  archivarProducto(s: Sesion, id: string) {
    return this.json<{ status: string }>(`/products/${encodeURIComponent(id)}`, s, 'DELETE');
  }

  crearVariantes(s: Sesion, productoId: string, variants: Record<string, unknown>[]) {
    return this.json<AtlasProducto>(`/products/${encodeURIComponent(productoId)}/variants`, s, 'POST', { variants });
  }

  cambiarVariante(s: Sesion, varianteId: string, b: Record<string, unknown>) {
    return this.json<AtlasProducto>(`/products/variants/${encodeURIComponent(varianteId)}`, s, 'PUT', b);
  }

  /** Responde 204 sin cuerpo. */
  async retirarVariante(s: Sesion, varianteId: string) {
    await this.pedir<unknown>(`/products/variants/${encodeURIComponent(varianteId)}`, { sesion: s, method: 'DELETE' });
  }

  /** ZPL del lote con el diseño de etiqueta de Atlas ONE. No imprime. */
  etiquetasTrabajo(s: Sesion, b: { items: { variant_id: string; copies: number }[]; papel: unknown }) {
    return this.json<{ content_base64: string; labels: number; skipped: { variant_id: string; sku: string; reason: string }[] }>('/labels/jobs', s, 'POST', b);
  }

  etiquetaVista(s: Sesion, b: { variant_id: string; papel: unknown }) {
    return this.json<AtlasEtiquetaVista>('/labels/preview', s, 'POST', b);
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
