/** Cliente de la API del WMS (`/api`). La sesión es la de Atlas ONE. */

const K_TOKEN = 'wms_token';
const K_ORG = 'wms_org';

export interface Sucursal {
  id: number;
  nombre: string;
  tipo: string;
  vende: boolean;
}
export interface Sesion {
  usuario: { id: number; username: string; full_name?: string | null; role: string; branch_id?: number | null };
  organizacion_id: number;
  sucursales: Sucursal[];
}
export interface Variante {
  variant_id: string;
  sku: string | null;
  barcode: string | null;
  nombre: string;
  existencia: number;
}
export interface Ubicacion {
  id: number;
  branch_id: number;
  codigo: string;
  zona: string;
  rack: string | null;
  nivel: string | null;
  posicion: string | null;
  tipo: 'RACK' | 'PISO' | 'RECEPCION';
  activa: boolean;
  piezas: number;
}
export interface ElementoPlano { tipo: 'estante' | 'escalera' | 'escritorio' | 'referencia'; codigo: string; x: number; y: number; w: number; h: number }
export interface PlantaPlano { codigo: string; nombre: string; elementos: ElementoPlano[] }
export interface Plano { branch_id: number; plantas: PlantaPlano[]; actualizado_por: string | null; updated_at: string | null }
export interface LineaRecepcion {
  variant_id: string;
  sku: string | null;
  nombre: string;
  cantidad: number;
  costo_unitario?: number | null;
  ubicacion_id: number;
  ubicacion?: string;
}
export interface Recepcion {
  id: number;
  folio: string;
  branch_id: number;
  proveedor: string | null;
  referencia: string | null;
  notas: string | null;
  estado: 'PENDIENTE' | 'SINCRONIZANDO' | 'APLICADA' | 'ERROR';
  atlas_folio: string | null;
  error: string | null;
  intentos: number;
  usuario: string | null;
  created_at: string;
  aplicada_at: string | null;
  piezas: number;
  lineas?: LineaRecepcion[];
}
export interface Existencia {
  ubicacion_id: number;
  ubicacion: string;
  zona: string;
  variant_id: string;
  sku: string | null;
  nombre: string;
  cantidad: number;
  updated_at: string;
}

export interface ItemConciliacion {
  variant_id: string;
  sku: string | null;
  nombre: string;
  atlas: number;
  wms: number;
  /** atlas − wms: positivo = sin ubicar; negativo = de más en el WMS. */
  diferencia: number;
  ubicaciones: { ubicacion_id: number; ubicacion: string; cantidad: number }[];
  pendientes: string[];
}
export interface Conciliacion {
  resumen: {
    productos: number;
    cuadran: number;
    con_diferencia: number;
    sin_ubicar: number;
    de_mas: number;
    recepciones_pendientes: string[];
  };
  items: ItemConciliacion[];
}
export interface AjusteConciliacion {
  id: number;
  tipo: 'ACOMODO' | 'BAJA';
  sku: string | null;
  nombre: string | null;
  ubicacion: string;
  cantidad: number;
  atlas: number;
  wms: number;
  nota: string | null;
  usuario: string | null;
  created_at: string;
}

export interface ProductoInventario {
  variant_id: string;
  nombre: string;
  sku: string | null;
  barcode: string | null;
  talla: string | null;
  color: string | null;
  marca?: string | null;
  producto?: string;
  existencia: number;
  apartado: number;
  disponible: number;
  ubicaciones: { ubicacion: string; cantidad: number }[];
}
export interface Movimiento {
  id: number;
  created_at: string;
  tipo: string;
  cantidad: number;
  saldo: number;
  origen: string;
  folio: string;
  usuario: string | null;
  ubicacion_id: number;
  ubicacion: string;
  variant_id: string;
  sku: string | null;
  nombre: string | null;
}
export interface Reacomodo {
  id: number;
  folio: string;
  origen: string;
  destino: string;
  nota: string | null;
  usuario: string | null;
  created_at: string;
  piezas: number;
  lineas: { variant_id: string; sku: string | null; nombre: string; cantidad: number }[];
}
export interface Traspaso {
  id: number;
  folio: string;
  estado: 'BORRADOR' | 'EN_TRANSITO' | 'RECIBIDO' | 'CON_DIFERENCIA' | 'CANCELADA';
  branch_id: number;
  origen: string;
  destino_branch_id: number | null;
  destino: string | null;
  sentido: 'SALE' | 'LLEGA' | null;
  notas: string | null;
  piezas: number;
  creado_por: string | null;
  enviado_at: string | null;
  recibido_por: string | null;
  recibido_at: string | null;
  lineas: { id: number; variant_id: string; nombre: string; sku: string | null; cantidad: number; cantidad_recibida: number | null; resolucion: string | null }[];
  /** Al enviar o recibir: Atlas ONE aceptó, pero las ubicaciones del WMS no se pudieron actualizar. */
  aviso?: string | null;
}
export interface Conteo {
  id: number;
  folio: string;
  branch_id: number;
  alcance: string;
  estado: 'ABIERTO' | 'CERRADO' | 'APLICADO' | 'CANCELADO';
  a_ciegas: boolean;
  usuario: string | null;
  created_at: string;
  aplicado_at: string | null;
  aplicado_por: string | null;
  ubicaciones: number;
  contadas: number;
}
export interface VarianteProducto {
  id: string;
  sku: string;
  barcode: string | null;
  color: string | null;
  talla: string | null;
  etiqueta: string | null;
  precio: number;
  /** `null`: Atlas ONE no le muestra costos a este rol. */
  costo: number | null;
  existencia: number;
}
export interface Producto {
  id: string;
  nombre: string;
  descripcion: string | null;
  unidad: string;
  activo: boolean;
  departamento_id: string | null;
  departamento: string | null;
  marca_id: string | null;
  marca: string | null;
  genero: string | null;
  modelo: string | null;
  material: string | null;
  variantes: VarianteProducto[];
}
type VarianteEntrada = { color?: string; talla?: string; sku?: string; barcode?: string; precio?: number; costo?: number };
/** El dibujo de la etiqueta de Atlas ONE, en puntos de impresora. */
export interface EtiquetaVista {
  width: number;
  height: number;
  descripcion: string;
  warning: string;
  elements: (
    | { type: 'text'; x: number; y: number; height: number; text: string; width?: number | null; align: string }
    | { type: 'barcode'; x: number; y: number; height: number; bits: string; module_width: number; kind: string; data: string; interpretation: string }
  )[];
}

export interface Inicio {
  hoy: { movimientos: number; entraron: number; salieron: number; reacomodadas: number };
  bodega: { ubicaciones: number; ocupadas: number; productos: number; piezas: number };
  pendientes: {
    bitacora_error: number;
    bitacora_por_autorizar: number;
    recepciones_sin_aplicar: number;
    conteos_abiertos: number;
    conteos_por_aplicar: number;
    ajustes_por_verificar: number;
  };
  traspasos: { por_recibir: number; en_camino: number; con_diferencia: number } | null;
  conciliacion: { con_diferencia: number; sin_ubicar: number; de_mas: number } | null;
  atlas_error: string | null;
  recientes: Movimiento[];
}

export interface LineaAjusteAtlas {
  variant_id: string;
  sku: string | null;
  nombre: string;
  conteo: number;
  atlas: number;
  wms: number;
  propuesto: number;
  estado: 'PROPUESTO' | 'NADA' | 'HECHO' | 'POR_VERIFICAR';
  motivo: string | null;
  hecho: { cantidad: number; atlas_despues: number | null; usuario: string; at: string } | null;
}
export interface AjusteAtlas {
  conteo_id: number;
  folio: string;
  lineas: LineaAjusteAtlas[];
}
type AjusteAtlasHecho = AjusteAtlas & { errores: { variant_id: string; detalle: string }[]; aplicado?: boolean };

export interface ConteoDetalle extends Conteo {
  detalle: {
    ubicacion_id: number;
    codigo: string;
    contada: boolean;
    contada_por: string | null;
    lineas: { variant_id: string; sku: string | null; nombre: string; esperado: number | null; contado: number | null; diferencia: number | null; resultado: string | null }[];
  }[];
  diferencias: number | null;
  sobrantes: number | null;
  faltantes: number | null;
}
export interface LineaBitacora {
  id?: number;
  variant_id: string;
  sku: string | null;
  nombre: string;
  cantidad: number;
  ubicacion_id?: number | null;
  ubicacion?: string | null;
}
export interface DocumentoBitacora {
  id: number;
  folio: string;
  lado: 'ENTRADA' | 'SALIDA';
  persona: string;
  fecha: string;
  tipo_salida: string | null;
  motivo: string | null;
  estado: 'PENDIENTE' | 'SINCRONIZANDO' | 'APLICADA' | 'POR_AUTORIZAR' | 'RECHAZADA' | 'CANCELADA' | 'ERROR';
  atlas_folio: string | null;
  error: string | null;
  usuario: string | null;
  autorizo: string | null;
  created_at: string;
  piezas: number;
  lineas: (LineaBitacora & { id: number })[];
}
export interface ApunteLibreta {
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
export interface DiaLibreta {
  fecha: string;
  hoy: string;
  apuntes: ApunteLibreta[];
  total_entradas: number;
  total_salidas: number;
  resumen: { prenda: string; entradas: number; salidas: number }[];
  frecuentes: string[];
  prendas: string[];
  marcas: string[];
  personas: string[];
}
export interface DiaBitacora {
  fecha: string;
  hoy: string;
  tarjetas: { persona: string; documentos: DocumentoBitacora[]; total_entradas: number; total_salidas: number }[];
  por_autorizar: DocumentoBitacora[];
  /** Nombres escritos a mano antes (gente que no es del personal). */
  personas: string[];
  /** Empleados de la organización, copiados de Atlas ONE. */
  personal: Persona[];
  personal_actualizado: string | null;
  puede_actualizar_personal: boolean;
}
export interface Persona {
  id: number;
  nombre: string;
  rol: string;
  branch_id: number | null;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Avisa a la app cuando la sesión deja de valer (401), para volver al login. */
export const alSalir = new EventTarget();

export function guardarSesion(token: string, orgId: number) {
  localStorage.setItem(K_TOKEN, token);
  localStorage.setItem(K_ORG, String(orgId));
}
export function borrarSesion() {
  localStorage.removeItem(K_TOKEN);
  localStorage.removeItem(K_ORG);
}
export const haySesion = () => !!localStorage.getItem(K_TOKEN) && !!localStorage.getItem(K_ORG);

async function pedir<T>(metodo: string, ruta: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
  const headers: Record<string, string> = { ...extra };
  const token = localStorage.getItem(K_TOKEN);
  const org = localStorage.getItem(K_ORG);
  if (token) headers.Authorization = `Bearer ${token}`;
  if (org) headers['X-Organization-ID'] = org;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`/api${ruta}`, { method: metodo, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Sin conexión con el WMS.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && ruta !== '/auth/login') {
      borrarSesion();
      alSalir.dispatchEvent(new Event('salir'));
    }
    throw new ApiError(res.status, (data as { detail?: string }).detail ?? `Error ${res.status}`);
  }
  return data as T;
}

const qs = (p: Record<string, string | number | undefined>) =>
  '?' + new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();

export const api = {
  login: (username: string, pin: string) =>
    pedir<{ access_token: string; organization: { id: number; name: string } | null }>('POST', '/auth/login', { username, pin }),
  sesion: () => pedir<Sesion>('GET', '/sesion'),
  catalogo: (branch_id: number, q: string) => pedir<Variante[]>('GET', `/catalogo${qs({ branch_id, q })}`),
  plano: (branch_id: number) => pedir<Plano>('GET', `/plano${qs({ branch_id })}`),
  guardarPlano: (branch_id: number, plantas: PlantaPlano[]) => pedir<Plano>('PUT', '/plano', { branch_id, plantas }),
  ubicaciones: (branch_id: number, activas = false) => pedir<Ubicacion[]>('GET', `/ubicaciones${qs({ branch_id, activas: activas ? 1 : undefined })}`),
  crearUbicacion: (u: { branch_id: number; zona: string; rack?: string; nivel?: string; posicion?: string; tipo: string; codigo?: string }) =>
    pedir<Ubicacion>('POST', '/ubicaciones', u),
  crearLote: (l: { branch_id: number; zona: string; rack_desde: number; rack_hasta: number; niveles: number; posiciones: number; formato?: 'corto' | 'estante' }) =>
    pedir<{ creadas: number; existentes: number }>('POST', '/ubicaciones/lote', l),
  crearEstante: (e: { branch_id: number; zona: string; rack: string; niveles: number; posiciones: number }) =>
    pedir<{ creadas: number; existentes: number }>('POST', '/ubicaciones/estante', e),
  activarUbicacion: (id: number, activa: boolean) => pedir<Ubicacion>('PATCH', `/ubicaciones/${id}`, { activa }),
  recepciones: (branch_id: number) => pedir<Recepcion[]>('GET', `/recepciones${qs({ branch_id })}`),
  recepcion: (id: number) => pedir<Recepcion>('GET', `/recepciones/${id}`),
  recibir: (
    clave: string,
    r: { branch_id: number; proveedor?: string; referencia?: string; notas?: string; lineas: LineaRecepcion[] },
  ) => pedir<Recepcion>('POST', '/recepciones', r, { 'Idempotency-Key': clave }),
  reintentar: (id: number) => pedir<Recepcion>('POST', `/recepciones/${id}/reintentar`),
  bitacora: (branch_id: number, fecha?: string) => pedir<DiaBitacora>('GET', `/bitacora${qs({ branch_id, fecha })}`),
  registrarTarjeta: (
    clave: string,
    t: { branch_id: number; persona: string; persona_id?: number; entradas: LineaBitacora[]; salidas: LineaBitacora[]; tipo_salida: string; motivo?: string },
  ) => pedir<DocumentoBitacora[]>('POST', '/bitacora', t, { 'Idempotency-Key': clave }),
  actualizarPersonal: () => pedir<{ personas: Persona[]; actualizado: string | null }>('POST', '/personal/actualizar'),
  libreta: (branch_id: number, fecha?: string) => pedir<DiaLibreta>('GET', `/libreta${qs({ branch_id, fecha })}`),
  apuntarLibreta: (
    clave: string,
    a: { branch_id: number; sentido: 'ENTRADA' | 'SALIDA'; prenda: string; marca?: string; cantidad: number; persona?: string; nota?: string },
  ) => pedir<ApunteLibreta>('POST', '/libreta', a, { 'Idempotency-Key': clave }),
  anularApunte: (id: number) => pedir<ApunteLibreta>('POST', `/libreta/${id}/anular`),
  reintentarBitacora: (id: number) => pedir<DocumentoBitacora>('POST', `/bitacora/${id}/reintentar`),
  autorizarBitacora: (id: number) => pedir<DocumentoBitacora>('POST', `/bitacora/${id}/autorizar`),
  rechazarBitacora: (id: number, nota: string) => pedir<DocumentoBitacora>('POST', `/bitacora/${id}/rechazar`, { nota }),
  descartarBitacora: (id: number) => pedir<DocumentoBitacora>('POST', `/bitacora/${id}/descartar`),
  conciliacion: (branch_id: number) => pedir<Conciliacion>('GET', `/conciliacion${qs({ branch_id })}`),
  ajustesConciliacion: (branch_id: number) => pedir<AjusteConciliacion[]>('GET', `/conciliacion/ajustes${qs({ branch_id })}`),
  ajustar: (
    tipo: 'acomodar' | 'baja',
    a: { branch_id: number; variant_id: string; ubicacion_id: number; cantidad: number; nota?: string },
  ) => pedir<{ ubicacion: string; cantidad: number; diferencia_restante: number }>('POST', `/conciliacion/${tipo}`, a),
  traspasos: (branch_id: number) => pedir<{ items: Traspaso[]; destinos: { id: number; nombre: string }[] }>('GET', `/traspasos${qs({ branch_id })}`),
  traspaso: (id: number) => pedir<Traspaso>('GET', `/traspasos/${id}`),
  enviarTraspaso: (t: { branch_id: number; destino_branch_id: number; notas?: string; lineas: { variant_id: string; cantidad: number; ubicacion_id?: number | null }[] }, clave: string) =>
    pedir<Traspaso>('POST', '/traspasos', t, { 'Idempotency-Key': clave }),
  recibirTraspaso: (id: number, lineas: { linea_id: number; cantidad_recibida: number; ubicacion_id?: number | null }[]) => pedir<Traspaso>('POST', `/traspasos/${id}/recibir`, { lineas }),
  resolverTraspaso: (id: number, lineas: { linea_id: number; resolucion: string }[], nota?: string) => pedir<Traspaso>('POST', `/traspasos/${id}/resolver`, { lineas, nota }),
  movimientos: (f: { branch_id: number; q?: string; tipo?: string; origen?: string; desde?: string; hasta?: string; tz?: number; limit?: number; offset?: number }) =>
    pedir<{ total: number; items: Movimiento[] }>('GET', `/movimientos${qs(f)}`),
  reacomodos: (branch_id: number) => pedir<Reacomodo[]>('GET', `/reacomodos${qs({ branch_id })}`),
  reacomodar: (r: { branch_id: number; origen_id: number; destino_id: number; lineas: { variant_id: string; cantidad: number }[]; nota?: string }, clave: string) =>
    pedir<Reacomodo>('POST', '/reacomodos', r, { 'Idempotency-Key': clave }),
  conteos: (branch_id: number) => pedir<Conteo[]>('GET', `/conteos${qs({ branch_id })}`),
  conteo: (id: number) => pedir<ConteoDetalle>('GET', `/conteos/${id}`),
  crearConteo: (c: { branch_id: number; zona?: string; rack?: string; a_ciegas: boolean }) => pedir<ConteoDetalle>('POST', '/conteos', c),
  contarUbicacion: (id: number, ubicacion: number, lineas: { variant_id: string; sku: string | null; nombre: string; cantidad: number }[]) =>
    pedir<ConteoDetalle>('PUT', `/conteos/${id}/ubicaciones/${ubicacion}`, { lineas }),
  cerrarConteo: (id: number) => pedir<ConteoDetalle>('POST', `/conteos/${id}/cerrar`),
  reabrirConteo: (id: number) => pedir<ConteoDetalle>('POST', `/conteos/${id}/reabrir`),
  cancelarConteo: (id: number) => pedir<ConteoDetalle>('POST', `/conteos/${id}/cancelar`),
  aplicarConteo: (id: number) => pedir<ConteoDetalle>('POST', `/conteos/${id}/aplicar`),
  productos: (f: { branch_id: number; q?: string; limit?: number; offset?: number }) => pedir<{ total: number; items: Producto[] }>('GET', `/productos${qs(f)}`),
  producto: (id: string) => pedir<Producto>('GET', `/productos/${encodeURIComponent(id)}`),
  lectorActivo: () => pedir<{ activo: boolean }>('GET', '/productos/lector'),
  leerEtiqueta: (foto: { media_type: string; data: string }) =>
    pedir<{ nombre: string; modelo: string; color: string; talla: string; marca: string; codigo_barras: string; texto_original: string }>('POST', '/productos/leer-etiqueta', foto),
  catalogosProducto: () => pedir<{ departamentos: { id: string; nombre: string }[]; marcas: { id: string; nombre: string }[] }>('GET', '/productos/catalogos'),
  skuSugerido: (f: { nombre?: string; marca?: string; modelo?: string; color?: string; talla?: string }) => pedir<{ sku: string; available: boolean }>('GET', `/productos/sku-sugerido${qs(f)}`),
  crearProducto: (p: { branch_id: number; nombre: string; sku: string; precio: number; costo: number; variantes: VarianteEntrada[]; [k: string]: unknown }) => pedir<Producto>('POST', '/productos', p),
  cambiarProducto: (id: string, p: Record<string, unknown>) => pedir<Producto>('PUT', `/productos/${encodeURIComponent(id)}`, p),
  archivarProducto: (id: string) => pedir<{ ok: boolean }>('DELETE', `/productos/${encodeURIComponent(id)}`),
  agregarVariantes: (id: string, variantes: VarianteEntrada[]) => pedir<Producto>('POST', `/productos/${encodeURIComponent(id)}/variantes`, { variantes }),
  cambiarVariante: (id: string, v: VarianteEntrada) => pedir<Producto>('PUT', `/productos/variantes/${encodeURIComponent(id)}`, v),
  retirarVariante: (id: string) => pedir<{ ok: boolean }>('DELETE', `/productos/variantes/${encodeURIComponent(id)}`),
  etiquetasAtlas: (items: { variant_id: string; copias: number }[], papel: unknown) =>
    pedir<{ content_base64: string; etiquetas: number; omitidas: { variant_id: string; sku: string; motivo: string }[] }>('POST', '/etiquetas/atlas', { items, papel }),
  etiquetaVista: (variant_id: string, papel: unknown) => pedir<EtiquetaVista>('POST', '/etiquetas/atlas/vista', { variant_id, papel }),
  inicio: (branch_id: number) => pedir<Inicio>('GET', `/inicio${qs({ branch_id, tz: new Date().getTimezoneOffset() })}`),
  ajusteAtlas: (id: number) => pedir<AjusteAtlas>('GET', `/conteos/${id}/ajuste-atlas`),
  ajustarAtlas: (id: number, variantes: string[]) => pedir<AjusteAtlasHecho>('POST', `/conteos/${id}/ajuste-atlas`, { variantes }),
  verificarAjusteAtlas: (id: number, variant_id: string) => pedir<AjusteAtlasHecho>('POST', `/conteos/${id}/ajuste-atlas/verificar`, { variant_id }),
  inventario: (f: { branch_id: number; q?: string; todas?: 1; limit?: number; offset?: number }) =>
    pedir<{ total: number; items: ProductoInventario[] }>('GET', `/inventario${qs(f)}`),
  existencias: (f: { branch_id: number; q?: string; ubicacion_id?: number; limit?: number; offset?: number }) =>
    pedir<{ total: number; items: Existencia[] }>('GET', `/existencias${qs(f)}`),
};
