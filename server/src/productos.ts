import { z } from 'zod';
import { AtlasError, type AtlasClient, type AtlasProducto } from './atlas.ts';
import { HttpError, exigirSucursal, type Contexto } from './auth.ts';

/**
 * Catálogo de productos. El catálogo vive en Atlas ONE: aquí no se guarda
 * nada, cada operación viaja a `/api/products` con la sesión de quien opera
 * y Atlas ONE decide quién puede (hoy administración, dueño, gerente y
 * cajero; al bodeguero le responde 403 por rol confinado). Si Atlas ONE
 * cambia esa regla, el WMS la sigue sin tocar nada.
 *
 * El alta desde el WMS nunca carga existencia inicial: la mercancía entra
 * por Recepción o Bitácora, que además la dejan en una ubicación.
 */

/**
 * Los rechazos de Atlas ONE por dato (no existe, SKU repetido, precio en cero…)
 * llegan a la pantalla con su mismo código y mensaje; lo demás sigue la regla
 * general del WMS (401/403 tal cual, el resto 502).
 */
async function conAtlas<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AtlasError && [400, 404, 409, 422].includes(e.status)) throw new HttpError(e.status === 400 ? 422 : (e.status as 404 | 409 | 422), `Atlas ONE: ${e.detail}`);
    throw e;
  }
}

/** El mismo cliente, con los rechazos por dato traducidos (ver `conAtlas`). */
const seguro = (atlas: AtlasClient): AtlasClient =>
  new Proxy(atlas, {
    get(t, k) {
      const f = Reflect.get(t, k) as unknown;
      return typeof f === 'function' ? (...args: unknown[]) => conAtlas(() => (f as (...a: unknown[]) => Promise<unknown>).apply(t, args)) : f;
    },
  });

const texto = (max: number) => z.string().trim().max(max).nullish();
const dinero = z.number().min(0).max(9_999_999);

const VarianteIn = z.object({
  color: texto(60),
  talla: texto(60),
  sku: texto(80),
  barcode: texto(80),
  precio: dinero.positive().nullish(),
  costo: dinero.nullish(),
});

export const ProductoIn = z.object({
  branch_id: z.number().int().positive(),
  nombre: z.string().trim().min(1).max(200),
  descripcion: texto(500),
  unidad: texto(20),
  sku: z.string().trim().min(1).max(80),
  barcode: texto(80),
  color: texto(60),
  talla: texto(60),
  precio: dinero.positive(),
  costo: dinero,
  departamento_id: texto(64),
  marca_id: texto(64),
  genero: texto(20),
  modelo: texto(120),
  material: texto(120),
  /** Las demás tallas o colores del mismo producto. */
  variantes: z.array(VarianteIn).max(60).default([]),
});

export const ProductoCambio = z.object({
  nombre: z.string().trim().min(1).max(200).optional(),
  descripcion: texto(500),
  unidad: texto(20),
  departamento_id: texto(64),
  marca_id: texto(64),
  genero: texto(20),
  modelo: texto(120),
  material: texto(120),
  activo: z.boolean().optional(),
});

export const VariantesIn = z.object({ variantes: z.array(VarianteIn).min(1).max(60) });
export const VarianteCambio = VarianteIn;

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const vacio = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

export function aProducto(p: AtlasProducto) {
  return {
    id: p.id,
    nombre: p.name,
    descripcion: p.description ?? null,
    unidad: p.unit ?? 'pza',
    activo: p.is_active,
    departamento_id: p.department?.id ?? null,
    departamento: p.department?.name ?? p.department_name ?? null,
    marca_id: p.brand_id ?? null,
    marca: p.brand_name ?? null,
    genero: p.gender ?? null,
    modelo: p.model ?? null,
    material: p.material ?? null,
    variantes: (p.variants ?? []).map((v) => ({
      id: v.id,
      sku: v.sku,
      barcode: v.barcode ?? null,
      color: v.color ?? null,
      talla: v.size ?? null,
      etiqueta: v.variant_name ?? null,
      precio: n(v.price) ?? 0,
      /** `null`: Atlas ONE no le muestra costos a este rol. */
      costo: n(v.cost),
      existencia: n(v.stock_total) ?? 0,
    })),
  };
}

const aVariante = (v: z.infer<typeof VarianteIn>, alta: boolean) => {
  const c: Record<string, unknown> = {};
  const pon = (k: string, val: unknown) => { if (val !== undefined) c[k] = val; };
  pon('color', v.color === undefined ? undefined : vacio(v.color));
  pon('size', v.talla === undefined ? undefined : vacio(v.talla));
  pon('sku', v.sku === undefined ? undefined : vacio(v.sku));
  pon('barcode', v.barcode === undefined ? undefined : vacio(v.barcode));
  if (v.precio != null) c.price = String(v.precio);
  if (v.costo != null) c.cost = String(v.costo);
  if (alta) c.initial_stock = '0';
  return c;
};

export async function listar(atlas: AtlasClient, ctx: Contexto, f: { branch_id: number; q?: string; limit?: number; offset?: number; inactivos?: boolean }) {
  exigirSucursal(ctx, f.branch_id);
  const r = await seguro(atlas).productos(ctx.sesion, {
    branch_id: f.branch_id, search: f.q?.trim() || undefined,
    limit: Math.min(Math.max(f.limit ?? 30, 1), 100), skip: Math.max(f.offset ?? 0, 0), include_inactive: f.inactivos,
  });
  return { total: r.total, items: r.items.map(aProducto) };
}

export const obtener = async (atlas: AtlasClient, ctx: Contexto, id: string) => aProducto(await seguro(atlas).producto(ctx.sesion, id));

/** Departamentos y marcas para los selectores del formulario. */
export async function catalogos(atlas: AtlasClient, ctx: Contexto) {
  const [deps, marcas] = await Promise.all([seguro(atlas).departamentos(ctx.sesion), seguro(atlas).marcas(ctx.sesion)]);
  const orden = (a: { nombre: string }, b: { nombre: string }) => a.nombre.localeCompare(b.nombre, 'es');
  return {
    departamentos: deps.map((d) => ({ id: d.id, nombre: d.name })).sort(orden),
    marcas: marcas.map((m) => ({ id: m.id, nombre: m.name })).sort(orden),
  };
}

export const skuSugerido = (atlas: AtlasClient, ctx: Contexto, q: Record<string, string | undefined>) => seguro(atlas).skuSugerido(ctx.sesion, q);

export async function crear(atlas: AtlasClient, ctx: Contexto, b: z.infer<typeof ProductoIn>) {
  exigirSucursal(ctx, b.branch_id);
  const p = await seguro(atlas).crearProducto(ctx.sesion, {
    name: b.nombre, description: vacio(b.descripcion), unit: vacio(b.unidad) ?? 'pza',
    sku: b.sku, barcode: vacio(b.barcode), color: vacio(b.color), size: vacio(b.talla),
    price: String(b.precio), cost: String(b.costo),
    department_id: vacio(b.departamento_id), brand_id: vacio(b.marca_id),
    gender: vacio(b.genero), model: vacio(b.modelo), material: vacio(b.material),
    // Sin existencia inicial: entra por Recepción o Bitácora, con ubicación.
    initial_stock: '0',
    extra_variants: b.variantes.map((v) => aVariante(v, true)),
  });
  return aProducto(p);
}

export async function cambiar(atlas: AtlasClient, ctx: Contexto, id: string, b: z.infer<typeof ProductoCambio>) {
  // Solo viaja lo que se manda: en Atlas ONE una lista ausente no se toca
  // (precios, empaques y variantes NO se reemplazan desde aquí).
  const c: Record<string, unknown> = {};
  const pon = (k: string, v: unknown) => { if (v !== undefined) c[k] = v; };
  pon('name', b.nombre);
  pon('description', b.descripcion === undefined ? undefined : (vacio(b.descripcion) ?? ''));
  pon('unit', b.unidad === undefined ? undefined : (vacio(b.unidad) ?? 'pza'));
  pon('department_id', b.departamento_id === undefined ? undefined : vacio(b.departamento_id));
  pon('brand_id', b.marca_id === undefined ? undefined : vacio(b.marca_id));
  pon('gender', b.genero === undefined ? undefined : vacio(b.genero));
  pon('model', b.modelo === undefined ? undefined : (vacio(b.modelo) ?? ''));
  pon('material', b.material === undefined ? undefined : (vacio(b.material) ?? ''));
  pon('is_active', b.activo);
  return aProducto(await seguro(atlas).cambiarProducto(ctx.sesion, id, c));
}

export const archivar = async (atlas: AtlasClient, ctx: Contexto, id: string) => {
  await seguro(atlas).archivarProducto(ctx.sesion, id);
  return { ok: true };
};

export const agregarVariantes = async (atlas: AtlasClient, ctx: Contexto, id: string, b: z.infer<typeof VariantesIn>) =>
  aProducto(await seguro(atlas).crearVariantes(ctx.sesion, id, b.variantes.map((v) => aVariante(v, true))));

export const cambiarVariante = async (atlas: AtlasClient, ctx: Contexto, varianteId: string, b: z.infer<typeof VarianteCambio>) =>
  aProducto(await seguro(atlas).cambiarVariante(ctx.sesion, varianteId, aVariante(b, false)));

export const retirarVariante = async (atlas: AtlasClient, ctx: Contexto, varianteId: string) => {
  await seguro(atlas).retirarVariante(ctx.sesion, varianteId);
  return { ok: true };
};

// ── Etiquetas con el diseño de Atlas ONE (marca, nombre, talla, código y precio) ──
const Papel = z.object({
  ancho_mm: z.number(), alto_mm: z.number(), dpi: z.union([z.literal(203), z.literal(300)]),
  medio: z.enum(['gap', 'marca', 'continuo']), dx: z.number().int(), dy: z.number().int(),
  tono: z.number().int().nullable(), velocidad: z.number().int().nullable(),
});
export const EtiquetasIn = z.object({
  items: z.array(z.object({ variant_id: z.string().min(1).max(64), copias: z.number().int().min(1).max(99) })).min(1).max(500),
  papel: Papel,
});
export const VistaIn = z.object({ variant_id: z.string().min(1).max(64), papel: Papel });

/** ZPL del lote, compuesto por Atlas ONE con su diseño. El WMS no imprime: lo manda el navegador al agente. */
export async function etiquetas(atlas: AtlasClient, ctx: Contexto, b: z.infer<typeof EtiquetasIn>) {
  const r = await seguro(atlas).etiquetasTrabajo(ctx.sesion, { items: b.items.map((i) => ({ variant_id: i.variant_id, copies: i.copias })), papel: b.papel });
  return { content_base64: r.content_base64, etiquetas: r.labels, omitidas: r.skipped.map((s) => ({ variant_id: s.variant_id, sku: s.sku, motivo: s.reason })) };
}

export const vistaEtiqueta = (atlas: AtlasClient, ctx: Contexto, b: z.infer<typeof VistaIn>) => seguro(atlas).etiquetaVista(ctx.sesion, b);
