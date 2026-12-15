import { Hono } from 'hono';

/**
 * Atlas ONE de mentira para pruebas: imita los contratos reales de
 * `/api/auth/login`, `/api/users/me`, `/api/bodegas/*` y
 * `/api/products/variants/search` (ver atlas-one/app/modules/...).
 */
export function atlasFalso() {
  const usuarios: Record<string, { id: number; username: string; role: string; org: number; branch_id: number | null; pin: string }> = {
    bodega: { id: 7, username: 'bodega', role: 'BODEGUERO', org: 1, branch_id: 10, pin: '1234' },
    cajera: { id: 8, username: 'cajera', role: 'CAJERO', org: 1, branch_id: 10, pin: '1111' },
    dueno: { id: 9, username: 'dueno', role: 'DUEÑO', org: 1, branch_id: null, pin: '9999' },
    gerente: { id: 10, username: 'gerente', role: 'GERENTE', org: 1, branch_id: 10, pin: '2222' },
  };
  const NOMBRES: Record<string, string> = { bodega: 'Beto Bodega', cajera: 'Carla Caja', gerente: 'Gloria Gerente' };
  const sucursales = [
    { id: 10, nombre: 'Centro', tipo: 'STORE', vende: true },
    { id: 11, nombre: 'Bodega Norte', tipo: 'WAREHOUSE', vende: false },
  ];
  type VarianteFalsa = { id: string; sku: string; barcode: string | null; product_name: string; product_id: string; color: string | null; size: string | null; price: number; cost: number };
  const variantes: VarianteFalsa[] = [
    { id: 'v-camisa', sku: 'CAM-001', barcode: '7501000000011', product_name: 'Camisa lino', product_id: 'p-camisa', color: null, size: null, price: 450, cost: 200 },
    { id: 'v-pant', sku: 'PAN-002', barcode: null, product_name: 'Pantalón', product_id: 'p-pant', color: null, size: null, price: 600, cost: 280 },
  ];
  type ProductoFalso = { id: string; name: string; description: string | null; unit: string; is_active: boolean; department_id: string | null; brand_id: string | null; gender: string | null; model: string | null; material: string | null };
  const productos: ProductoFalso[] = [
    { id: 'p-camisa', name: 'Camisa lino', description: null, unit: 'pza', is_active: true, department_id: 'd-ropa', brand_id: null, gender: null, model: null, material: null },
    { id: 'p-pant', name: 'Pantalón', description: null, unit: 'pza', is_active: true, department_id: null, brand_id: null, gender: null, model: null, material: null },
  ];
  const departamentos = [{ id: 'd-ropa', name: 'Ropa' }, { id: 'd-acc', name: 'Accesorios' }];
  const marcas = [{ id: 'm-atlas', name: 'Atlas' }];
  /** Igual que rol_confinado.py: el bodeguero solo alcanza estas rutas. */
  const CONFINADO: Record<string, string[]> = { BODEGUERO: ['/api/bodegas', '/api/auth', '/api/users/me'] };
  const estado = {
    movimientos: [] as { id: number; folio: string; tipo: string; estado: string; branch_id: number; lineas: { id?: number; variant_id: string; cantidad: string; costo_unitario?: string | null; cantidad_recibida?: string; resolucion?: string }[]; notas?: string; motivo?: string; proveedor?: string; creado_por: number; destino_branch_id?: number }[],
    existencia: new Map<string, number>(), // `${branch}:${variant}` → piezas
    /** Usuarios dados de baja: dejan de venir en `GET /users/`. */
    bajas: [] as string[],
    /** Fallas programadas: la próxima llamada a `aplicar` responde 500; con `aplicarYFallar` también suma. */
    fallarAplicar: 0,
    aplicarYFallar: 0,
    /** Kardex de `/inventory/adjust`, el más reciente al final. */
    kardex: [] as { id: number; branch_id: number; variant_id: string; movement_type: string; qty_change: string; qty_after: string; reference: string; notes?: string; user_name: string }[],
    /** La próxima llamada a `/inventory/adjust` responde 500 sin ajustar; con `ajustarYFallar` ajusta y responde 502. */
    fallarAjuste: 0,
    ajustarYFallar: 0,
  };

  const quien = (auth?: string) => {
    const t = auth?.replace('Bearer ', '');
    return t?.startsWith('tok-') ? usuarios[t.slice(4)] : undefined;
  };
  const app = new Hono().basePath('/api');

  app.post('/auth/login', async (c) => {
    const f = await c.req.parseBody();
    const u = usuarios[String(f.username)];
    if (!u || u.pin !== f.password) return c.json({ detail: 'PIN incorrecto' }, 401);
    return c.json({
      access_token: `tok-${u.username}`,
      token_type: 'bearer',
      user: { id: u.id, username: u.username, role: u.role, branch_id: u.branch_id, platform_role: 'NONE', is_active: true },
      organization: { id: u.org, name: 'Tienda Demo' },
      branch: null,
    });
  });

  app.use('/*', async (c, next) => {
    const u = quien(c.req.header('Authorization'));
    if (!u) return c.json({ detail: 'Could not validate credentials' }, 401);
    const org = c.req.header('X-Organization-ID');
    if (org && Number(org) !== u.org) return c.json({ detail: 'No perteneces a esa organización' }, 403);
    const permitidas = CONFINADO[u.role];
    if (permitidas && !permitidas.some((p) => c.req.path === p || c.req.path.startsWith(p + '/')))
      return c.json({ detail: 'Tu usuario solo tiene acceso a Bodega.' }, 403);
    await next();
  });

  app.get('/users/me', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    return c.json({ id: u.id, username: u.username, full_name: null, role: u.role, branch_id: u.branch_id, organization_id: u.org });
  });

  // Solo administración y dueño leen el personal (require_admin_or_owner).
  app.get('/users/', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    if (!['ADMINISTRADOR', 'DUEÑO'].includes(u.role)) return c.json({ detail: 'Operation not permitted' }, 403);
    return c.json(
      Object.values(usuarios)
        .filter((x) => x.org === u.org && !estado.bajas.includes(x.username))
        .map((x) => ({ id: x.id, username: x.username, full_name: NOMBRES[x.username] ?? null, role: x.role, branch_id: x.branch_id, is_active: true })),
    );
  });

  app.get('/products/variants/search', (c) => {
    const q = (c.req.query('q') ?? '').toLowerCase();
    return c.json(variantes.filter((v) => v.sku.toLowerCase().includes(q) || v.product_name.toLowerCase().includes(q)).map((v) => ({ ...v, packaging_units: [] })));
  });

  // Igual que app/routers/inventory.py: sin candado de rol propio (el bodeguero ya
  // quedó fuera por confinado); quien no es administración o dueño ajusta SU sucursal.
  const esAdmin = (u: { role: string }) => ['ADMINISTRADOR', 'DUEÑO'].includes(u.role);
  app.post('/inventory/adjust', async (c) => {
    const u = quien(c.req.header('Authorization'))!;
    const b = await c.req.json<{ variant_id: string; quantity: string; reason: string; notes?: string; branch_id?: number }>();
    if (!variantes.some((v) => v.id === b.variant_id)) return c.json({ detail: 'Producto no encontrado' }, 404);
    const branch = esAdmin(u) ? (b.branch_id ?? u.branch_id) : u.branch_id;
    if (!branch) return c.json({ detail: 'Tu usuario no tiene sucursal asignada' }, 403);
    if (!sucursales.some((s) => s.id === branch)) return c.json({ detail: 'Sucursal no encontrada' }, 404);
    if (estado.fallarAjuste > 0) {
      estado.fallarAjuste--;
      return c.json({ detail: 'Error interno' }, 500);
    }
    const k = `${branch}:${b.variant_id}`;
    const antes = estado.existencia.get(k) ?? 0;
    const cambio = Number(b.quantity);
    if (cambio < 0 && antes + cambio < 0) return c.json({ detail: 'Stock insuficiente para realizar este ajuste.' }, 400);
    estado.existencia.set(k, antes + cambio);
    const m = {
      id: estado.kardex.length + 1, branch_id: branch, variant_id: b.variant_id, movement_type: cambio > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
      qty_change: String(cambio), qty_after: String(antes + cambio), reference: b.reason, notes: b.notes, user_name: u.username,
    };
    estado.kardex.push(m);
    if (estado.ajustarYFallar > 0) {
      estado.ajustarYFallar--;
      return c.json({ detail: 'Se cortó la respuesta' }, 502);
    }
    return c.json({ id: m.id, movement_type: m.movement_type, qty_change: m.qty_change, qty_after: m.qty_after, reference: m.reference, created_at: new Date().toISOString(), user_name: m.user_name });
  });
  app.get('/inventory/kardex/:variant', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    const branch = esAdmin(u) && c.req.query('branch_id') ? Number(c.req.query('branch_id')) : u.branch_id;
    return c.json(
      estado.kardex
        .filter((m) => m.variant_id === c.req.param('variant') && m.branch_id === branch)
        .reverse()
        .slice(0, 100)
        .map((m) => ({ id: m.id, movement_type: m.movement_type, qty_change: m.qty_change, qty_after: m.qty_after, reference: m.reference, created_at: new Date().toISOString(), user_name: m.user_name })),
    );
  });

  // ── Catálogo (app/modules/products): al bodeguero ya lo detuvo el rol confinado ──
  const CATALOGO = ['ADMINISTRADOR', 'GERENTE', 'DUEÑO', 'CAJERO'];
  const VE_COSTOS = ['ADMINISTRADOR', 'DUEÑO'];
  let consecutivo = 0;
  const etiquetaVar = (v: VarianteFalsa) => [v.color, v.size].filter(Boolean).join(' / ') || 'Estándar';
  const leerProducto = (p: ProductoFalso, u: { role: string; branch_id: number | null }, branch?: number) => {
    const dep = departamentos.find((d) => d.id === p.department_id) ?? null;
    const suc = branch ?? u.branch_id ?? 0;
    return {
      id: p.id, name: p.name, description: p.description, unit: p.unit, is_active: p.is_active, department: dep, department_name: dep?.name ?? null,
      brand_id: p.brand_id, brand_name: marcas.find((m) => m.id === p.brand_id)?.name ?? null, gender: p.gender, model: p.model, material: p.material,
      variants: variantes.filter((v) => v.product_id === p.id).map((v) => ({
        id: v.id, sku: v.sku, barcode: v.barcode, variant_name: etiquetaVar(v), color: v.color, size: v.size,
        price: v.price.toFixed(2), cost: VE_COSTOS.includes(u.role) ? v.cost.toFixed(2) : null, stock_total: String(estado.existencia.get(`${suc}:${v.id}`) ?? 0),
      })),
    };
  };
  const puedeCatalogo = (u: { role: string }) => CATALOGO.includes(u.role);
  const nuevaVariante = (p: ProductoFalso, d: { sku?: string | null; barcode?: string | null; color?: string | null; size?: string | null; price?: string | null; cost?: string | null }, base?: VarianteFalsa) => {
    const id = `v-n${++consecutivo}`;
    const v: VarianteFalsa = {
      id, sku: d.sku || `${base?.sku ?? 'SKU'}-${consecutivo}`, barcode: d.barcode || `2000000${String(consecutivo).padStart(6, '0')}`,
      product_name: p.name, product_id: p.id, color: d.color ?? null, size: d.size ?? null,
      price: d.price != null ? Number(d.price) : (base?.price ?? 0), cost: d.cost != null ? Number(d.cost) : (base?.cost ?? 0),
    };
    variantes.push(v);
    return v;
  };
  const skuOcupado = (sku: string, excepto?: string) => variantes.some((v) => v.sku === sku && v.id !== excepto);
  app.get('/departments/', (c) => c.json(departamentos));
  app.get('/brands/', (c) => c.json(marcas.map((m) => ({ ...m, logo_url: null, is_premium: false, product_count: 0 }))));
  app.get('/products/', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    const q = (c.req.query('search') ?? '').toLowerCase();
    const todos = productos
      .filter((p) => p.is_active || c.req.query('include_inactive') === 'true')
      .filter((p) => !q || p.name.toLowerCase().includes(q) || variantes.some((v) => v.product_id === p.id && (v.sku.toLowerCase().includes(q) || v.barcode === q)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const skip = Number(c.req.query('skip') ?? 0);
    return c.json({ total: todos.length, items: todos.slice(skip, skip + Number(c.req.query('limit') ?? 100)).map((p) => leerProducto(p, u, Number(c.req.query('branch_id')) || undefined)) });
  });
  app.get('/products/sku-suggest', (c) => {
    const sku = [c.req.query('brand'), c.req.query('name'), c.req.query('color'), c.req.query('size')].filter(Boolean).map((x) => x!.slice(0, 3).toUpperCase()).join('-');
    return c.json({ sku, available: Boolean(sku) && !skuOcupado(sku) });
  });
  app.get('/products/:id', (c) => {
    const p = productos.find((x) => x.id === c.req.param('id'));
    return p ? c.json(leerProducto(p, quien(c.req.header('Authorization'))!)) : c.json({ detail: 'Producto no encontrado' }, 404);
  });
  app.post('/products/', async (c) => {
    const u = quien(c.req.header('Authorization'))!;
    if (!puedeCatalogo(u)) return c.json({ detail: 'No autorizado para dar de alta productos' }, 403);
    const b = await c.req.json<Record<string, any>>();
    if (!esAdmin(u) && !u.branch_id) return c.json({ detail: 'Solo usuarios con sucursal asignada pueden crear productos.' }, 403);
    if (!(Number(b.price) > 0)) return c.json({ detail: 'El precio del producto debe ser mayor a cero.' }, 422);
    if (skuOcupado(b.sku)) return c.json({ detail: `El SKU '${b.sku}' ya existe en esta organización.` }, 409);
    if (b.department_id && !departamentos.some((d) => d.id === b.department_id)) return c.json({ detail: 'Departamento no encontrado' }, 404);
    if (Number(b.initial_stock ?? 0) !== 0) return c.json({ detail: 'El falso no carga existencia inicial.' }, 422);
    const p: ProductoFalso = {
      id: `p-n${productos.length + 1}`, name: b.name, description: b.description ?? null, unit: b.unit ?? 'pza', is_active: true,
      department_id: b.department_id ?? null, brand_id: b.brand_id ?? null, gender: b.gender ?? null, model: b.model ?? null, material: b.material ?? null,
    };
    productos.push(p);
    const principal = nuevaVariante(p, b);
    for (const v of b.extra_variants ?? []) nuevaVariante(p, v, principal);
    return c.json(leerProducto(p, u));
  });
  app.put('/products/variants/:vid', async (c) => {
    const u = quien(c.req.header('Authorization'))!;
    if (!puedeCatalogo(u)) return c.json({ detail: 'No autorizado para editar variantes' }, 403);
    const v = variantes.find((x) => x.id === c.req.param('vid'));
    if (!v) return c.json({ detail: 'Variante no encontrada' }, 404);
    const b = await c.req.json<Record<string, any>>();
    if ('sku' in b) {
      if (!b.sku) return c.json({ detail: 'El SKU no puede quedar vacío' }, 422);
      if (skuOcupado(b.sku, v.id)) return c.json({ detail: `El SKU '${b.sku}' ya existe en esta organización.` }, 409);
      v.sku = b.sku;
    }
    if ('barcode' in b) v.barcode = b.barcode;
    if ('color' in b) v.color = b.color;
    if ('size' in b) v.size = b.size;
    if (b.price != null) {
      if (!(Number(b.price) > 0)) return c.json({ detail: 'El precio debe ser mayor a cero.' }, 422);
      v.price = Number(b.price);
    }
    if (b.cost != null && VE_COSTOS.includes(u.role)) v.cost = Number(b.cost);
    return c.json(leerProducto(productos.find((p) => p.id === v.product_id)!, u));
  });
  app.delete('/products/variants/:vid', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    if (!puedeCatalogo(u)) return c.json({ detail: 'No autorizado para retirar variantes' }, 403);
    const i = variantes.findIndex((x) => x.id === c.req.param('vid'));
    if (i < 0) return c.json({ detail: 'Variante no encontrada' }, 404);
    const v = variantes[i];
    if (variantes.filter((x) => x.product_id === v.product_id).length <= 1) return c.json({ detail: 'Es la única variante del producto; desactiva el producto en su lugar.' }, 409);
    if ([...estado.existencia].some(([k, n]) => k.endsWith(`:${v.id}`) && n > 0)) return c.json({ detail: 'La variante tiene existencia; ajústala a cero antes de retirarla.' }, 409);
    variantes.splice(i, 1);
    return c.body(null, 204);
  });
  app.post('/products/:id/variants', async (c) => {
    const u = quien(c.req.header('Authorization'))!;
    if (!puedeCatalogo(u)) return c.json({ detail: 'No autorizado para crear variantes' }, 403);
    const p = productos.find((x) => x.id === c.req.param('id'));
    if (!p) return c.json({ detail: 'Producto no encontrado' }, 404);
    const b = await c.req.json<{ variants: Record<string, any>[] }>();
    const principal = variantes.find((v) => v.product_id === p.id);
    for (const d of b.variants) {
      if (d.sku && skuOcupado(d.sku)) return c.json({ detail: `El SKU '${d.sku}' ya existe en esta organización.` }, 409);
      nuevaVariante(p, d, principal);
    }
    return c.json(leerProducto(p, u), 201);
  });
  app.put('/products/:id', async (c) => {
    const u = quien(c.req.header('Authorization'))!;
    if (!puedeCatalogo(u)) return c.json({ detail: 'No autorizado' }, 403);
    const p = productos.find((x) => x.id === c.req.param('id'));
    if (!p) return c.json({ detail: 'Producto no encontrado' }, 404);
    const b = await c.req.json<Record<string, any>>();
    // Como en Atlas ONE: reemplazar listas desde la edición borraría variantes; el WMS no debe mandarlas.
    if ('extra_variants' in b || 'prices' in b || 'packaging_units' in b) return c.json({ detail: 'El falso no acepta listas en la edición.' }, 422);
    for (const k of ['name', 'description', 'unit', 'department_id', 'brand_id', 'gender', 'model', 'material', 'is_active'] as const) if (b[k] != null) (p as any)[k] = b[k];
    if (b.name) for (const v of variantes) if (v.product_id === p.id) v.product_name = b.name;
    return c.json(leerProducto(p, u));
  });
  app.delete('/products/:id', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    if (!puedeCatalogo(u)) return c.json({ detail: 'No autorizado para eliminar productos' }, 403);
    const p = productos.find((x) => x.id === c.req.param('id'));
    if (!p) return c.json({ detail: 'Producto no encontrado o no pertenece a su organización' }, 404);
    p.is_active = false;
    return c.json({ status: 'ok', message: 'Producto archivado' });
  });

  // ── Etiquetas (app/modules/labels): el ZPL lo compone Atlas ONE ──
  const pesos = (v: VarianteFalsa) => '$' + v.price.toFixed(2);
  const zplFalso = (v: VarianteFalsa, copias: number) => `^XA^FO12,12^FD${v.product_name} ${etiquetaVar(v)}^FS^FO12,60^BCN,48^FD${v.barcode}^FS^FO12,150^FD${v.sku} ${pesos(v)}^FS^PQ${copias}^XZ`;
  app.post('/labels/jobs', async (c) => {
    const b = await c.req.json<{ items: { variant_id: string; copies: number }[]; papel?: unknown }>();
    const skipped: { variant_id: string; sku: string; reason: string }[] = [];
    let zpl = '';
    let labels = 0;
    for (const i of b.items) {
      const v = variantes.find((x) => x.id === i.variant_id);
      if (!v) skipped.push({ variant_id: i.variant_id, sku: '', reason: 'No está en tu catálogo' });
      else if (!v.barcode) skipped.push({ variant_id: v.id, sku: v.sku, reason: 'Sin código de barras' });
      else { zpl += zplFalso(v, i.copies); labels += i.copies; }
    }
    return c.json({ content_base64: Buffer.from(zpl).toString('base64'), labels, skipped });
  });
  app.post('/labels/preview', async (c) => {
    const b = await c.req.json<{ variant_id: string }>();
    const v = variantes.find((x) => x.id === b.variant_id);
    if (!v) return c.json({ detail: 'Variante no encontrada' }, 404);
    if (!v.barcode) return c.json({ detail: `${v.sku}: sin código de barras` }, 422);
    return c.json({
      formato: '51x25', papel: {}, descripcion: '51 × 25 mm · 203 dpi', width: 408, height: 200, kind: 'CODE128', warning: '',
      elements: [
        { type: 'text', x: 12, y: 10, height: 26, text: v.product_name, width: null, align: 'L' },
        { type: 'text', x: 12, y: 40, height: 22, text: etiquetaVar(v), width: null, align: 'L' },
        { type: 'barcode', x: 12, y: 70, height: 48, bits: '1101001000010110011101100101110010011000111010111', module_width: 2, kind: 'CODE128', data: v.barcode, interpretation: v.barcode },
        { type: 'text', x: 12, y: 160, height: 24, text: v.sku, width: null, align: 'L' },
        { type: 'text', x: 246, y: 152, height: 34, text: pesos(v), width: 150, align: 'R' },
      ],
      zpl: zplFalso(v, 1),
    });
  });

  const SALIDAS = ['USO_INTERNO', 'MERMA', 'DEVOLUCION_PROVEEDOR'];
  /** Piezas de salidas por autorizar (`menos`: sin contar ese documento). */
  const apartado = (branch: number, variant: string, menos: number) =>
    estado.movimientos
      .filter((x) => x.estado === 'PENDIENTE' && x.branch_id === branch && x.id !== menos)
      .flatMap((x) => x.lineas)
      .filter((l) => l.variant_id === variant)
      .reduce((s, l) => s + Number(l.cantidad), 0);
  const bodegas = new Hono();
  bodegas.use('/*', async (c, next) => {
    const u = quien(c.req.header('Authorization'))!;
    if (!['BODEGUERO', 'GERENTE', 'ADMINISTRADOR', 'DUEÑO'].includes(u.role)) return c.json({ detail: 'Tu usuario no tiene acceso a Bodega.' }, 403);
    await next();
  });
  bodegas.get('/ubicaciones', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    return c.json(u.branch_id ? sucursales.filter((s) => s.id === u.branch_id) : sucursales);
  });
  bodegas.get('/existencias', (c) => {
    const branch = Number(c.req.query('branch_id'));
    const q = (c.req.query('q') ?? '').toLowerCase();
    const todas = c.req.query('todas') === 'true';
    const items = variantes
      .filter((v) => !q || v.product_name.toLowerCase().includes(q) || v.sku.toLowerCase().includes(q) || v.barcode === q)
      .map((v) => ({ v, hay: estado.existencia.get(`${branch}:${v.id}`) }))
      .filter((x) => todas || x.hay !== undefined)
      .map(({ v, hay }) => ({
        variant_id: v.id, nombre: v.product_name, sku: v.sku, barcode: v.barcode, talla: v.size, color: v.color,
        existencia: String(hay ?? 0), apartado: String(apartado(branch, v.id, 0)), disponible: String((hay ?? 0) - apartado(branch, v.id, 0)),
      }));
    const offset = Number(c.req.query('offset') ?? 0);
    return c.json({ total: items.length, items: items.slice(offset, offset + Number(c.req.query('limit') ?? 50)) });
  });
  bodegas.post('/movimientos', async (c) => {
    const b = await c.req.json<{ tipo: string; branch_id: number; destino_branch_id?: number; notas?: string; motivo?: string; proveedor?: string; lineas: { variant_id: string; cantidad: string; costo_unitario?: string | null }[] }>();
    if (!['ENTRADA_PROVEEDOR', 'TRASPASO', ...SALIDAS].includes(b.tipo)) return c.json({ detail: 'Tipo de movimiento desconocido.' }, 422);
    if (b.tipo === 'TRASPASO' && (b.destino_branch_id === b.branch_id || !sucursales.some((s) => s.id === b.destino_branch_id)))
      return c.json({ detail: 'Elige a qué ubicación va el traspaso.' }, 422);
    if (b.lineas.some((l: { variant_id: string }) => !variantes.some((v) => v.id === l.variant_id))) return c.json({ detail: 'Producto no encontrado.' }, 404);
    const id = estado.movimientos.length + 1;
    const mov = {
      id, folio: `ENT-${id}`, tipo: b.tipo, estado: 'BORRADOR', branch_id: b.branch_id, destino_branch_id: b.destino_branch_id, notas: b.notas,
      lineas: b.tipo === 'TRASPASO' ? b.lineas.map((l, i) => ({ ...l, id: id * 100 + i })) : b.lineas,
      motivo: b.motivo, proveedor: b.proveedor, creado_por: quien(c.req.header('Authorization'))!.id,
    };
    estado.movimientos.push(mov);
    return c.json(completo(mov), 201);
  });
  type Mov = (typeof estado.movimientos)[number];
  const nombreSuc = (id?: number) => sucursales.find((s) => s.id === id)?.nombre ?? null;
  const completo = (m: Mov) => ({
    id: m.id, folio: m.folio, tipo: m.tipo, estado: m.estado, branch_id: m.branch_id, ubicacion: nombreSuc(m.branch_id),
    destino_branch_id: m.destino_branch_id ?? null, destino: nombreSuc(m.destino_branch_id), notas: m.notas ?? null,
    piezas: String(m.lineas.reduce((s, l) => s + Number(l.cantidad), 0)), renglones: m.lineas.length,
    lineas: m.lineas.map((l) => {
      const v = variantes.find((x) => x.id === l.variant_id)!;
      return { id: l.id, variant_id: l.variant_id, nombre: v.product_name, sku: v.sku, cantidad: l.cantidad, cantidad_recibida: l.cantidad_recibida ?? null, resolucion: l.resolucion ?? null };
    }),
  });
  const opera = (u: { role: string; branch_id: number | null }, branch?: number) => ['ADMINISTRADOR', 'DUEÑO'].includes(u.role) || u.branch_id === branch;
  bodegas.get('/destinos', (c) => c.json(sucursales));
  bodegas.get('/movimientos', (c) => {
    const branch = Number(c.req.query('branch_id'));
    const items = estado.movimientos
      .filter((m) => !c.req.query('tipo') || m.tipo === c.req.query('tipo'))
      .filter((m) => m.branch_id === branch || (m.tipo === 'TRASPASO' && m.destino_branch_id === branch && !['BORRADOR', 'CANCELADA'].includes(m.estado)))
      .reverse()
      .map((m) => ({ ...completo(m), lineas: undefined }));
    return c.json({ total: items.length, items });
  });
  bodegas.get('/movimientos/:id', (c) => {
    const m = estado.movimientos.find((x) => x.id === Number(c.req.param('id')));
    return m ? c.json(completo(m)) : c.json({ detail: 'No existe' }, 404);
  });
  bodegas.post('/movimientos/:id/enviar', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    const m = estado.movimientos.find((x) => x.id === Number(c.req.param('id')));
    if (!m) return c.json({ detail: 'No existe' }, 404);
    if (m.tipo !== 'TRASPASO') return c.json({ detail: 'Solo un traspaso se envía.' }, 409);
    if (m.estado !== 'BORRADOR') return c.json({ detail: `El documento ${m.folio} ya no es un borrador y no se puede cambiar.` }, 409);
    if (!opera(u, m.branch_id)) return c.json({ detail: 'Solo quien opera la ubicación de origen envía el traspaso.' }, 403);
    for (const l of m.lineas) {
      const libre = (estado.existencia.get(`${m.branch_id}:${l.variant_id}`) ?? 0) - apartado(m.branch_id, l.variant_id, 0);
      if (Number(l.cantidad) > libre)
        return c.json({ detail: `No hay suficientes piezas de «${l.variant_id}»: quieres enviar ${Number(l.cantidad)} y hay ${Math.max(libre, 0)} disponibles.` }, 422);
    }
    for (const l of m.lineas) estado.existencia.set(`${m.branch_id}:${l.variant_id}`, (estado.existencia.get(`${m.branch_id}:${l.variant_id}`) ?? 0) - Number(l.cantidad));
    m.estado = 'EN_TRANSITO';
    return c.json(completo(m));
  });
  const sumar = (branch: number, variant: string, n: number) => estado.existencia.set(`${branch}:${variant}`, (estado.existencia.get(`${branch}:${variant}`) ?? 0) + n);
  bodegas.post('/movimientos/:id/recibir', async (c) => {
    const u = quien(c.req.header('Authorization'))!;
    const m = estado.movimientos.find((x) => x.id === Number(c.req.param('id')));
    if (!m) return c.json({ detail: 'No existe' }, 404);
    if (m.tipo !== 'TRASPASO' || m.estado !== 'EN_TRANSITO') return c.json({ detail: `El documento ${m.folio} no está en tránsito.` }, 409);
    if (!opera(u, m.destino_branch_id)) return c.json({ detail: 'Solo quien opera la ubicación de destino recibe el traspaso.' }, 403);
    const b = await c.req.json<{ lineas?: { linea_id: number; cantidad_recibida: string }[] }>().catch(() => ({ lineas: [] }));
    const contado = new Map((b.lineas ?? []).map((l) => [l.linea_id, Number(l.cantidad_recibida)]));
    if ([...contado.keys()].some((k) => !m.lineas.some((l) => l.id === k))) return c.json({ detail: 'Hay un renglón que no es de este traspaso. Recarga el documento.' }, 422);
    let cuadra = true;
    for (const l of m.lineas) {
      const recibida = contado.get(l.id!) ?? Number(l.cantidad);
      l.cantidad_recibida = String(recibida);
      cuadra = cuadra && recibida === Number(l.cantidad);
      sumar(m.destino_branch_id!, l.variant_id, Math.min(recibida, Number(l.cantidad)));
    }
    m.estado = cuadra ? 'RECIBIDO' : 'CON_DIFERENCIA';
    return c.json(completo(m));
  });
  bodegas.post('/movimientos/:id/resolver', async (c) => {
    const u = quien(c.req.header('Authorization'))!;
    const m = estado.movimientos.find((x) => x.id === Number(c.req.param('id')));
    if (!m) return c.json({ detail: 'No existe' }, 404);
    if (!['GERENTE', 'ADMINISTRADOR', 'DUEÑO'].includes(u.role)) return c.json({ detail: 'Solo administración, dueño o gerente resuelven diferencias.' }, 403);
    if (m.tipo !== 'TRASPASO' || m.estado !== 'CON_DIFERENCIA') return c.json({ detail: `El documento ${m.folio} no tiene diferencias por resolver.` }, 409);
    const b = await c.req.json<{ lineas: { linea_id: number; resolucion: string }[] }>();
    const elegida = new Map(b.lineas.map((l) => [l.linea_id, l.resolucion]));
    const conDif = m.lineas.filter((l) => Number(l.cantidad_recibida) !== Number(l.cantidad));
    for (const l of conDif) {
      const falta = Number(l.cantidad) - Number(l.cantidad_recibida);
      if (!(falta > 0 ? ['MERMA', 'REGRESO', 'ERROR_CONTEO'] : ['ERROR_CONTEO', 'RECHAZO']).includes(elegida.get(l.id!) ?? ''))
        return c.json({ detail: `Elige cómo se aclara «${l.variant_id}».` }, 422);
    }
    for (const l of conDif) {
      const falta = Number(l.cantidad) - Number(l.cantidad_recibida);
      const como = elegida.get(l.id!)!;
      if (falta > 0 && como === 'REGRESO') sumar(m.branch_id, l.variant_id, falta);
      else if (falta > 0 && como === 'ERROR_CONTEO') sumar(m.destino_branch_id!, l.variant_id, falta);
      else if (falta < 0 && como === 'ERROR_CONTEO') { sumar(m.branch_id, l.variant_id, falta); sumar(m.destino_branch_id!, l.variant_id, -falta); }
      l.resolucion = como;
    }
    m.estado = 'RECIBIDO';
    return c.json(completo(m));
  });
  bodegas.post('/movimientos/:id/aplicar', (c) => {
    const m = estado.movimientos.find((x) => x.id === Number(c.req.param('id')));
    if (!m) return c.json({ detail: 'No existe' }, 404);
    if (estado.fallarAplicar > 0) {
      estado.fallarAplicar--;
      return c.json({ detail: 'Error interno' }, 500);
    }
    if (m.tipo !== 'ENTRADA_PROVEEDOR') return c.json({ detail: 'Solo una entrada de proveedor se aplica directo; las salidas piden autorización.' }, 409);
    if (m.estado !== 'BORRADOR') return c.json({ detail: `El documento ${m.folio} ya no es un borrador.` }, 409);
    m.estado = 'APLICADA';
    for (const l of m.lineas) {
      const k = `${m.branch_id}:${l.variant_id}`;
      estado.existencia.set(k, (estado.existencia.get(k) ?? 0) + Number(l.cantidad));
    }
    if (estado.aplicarYFallar > 0) {
      estado.aplicarYFallar--;
      return c.json({ detail: 'Se cortó la respuesta' }, 502);
    }
    return c.json({ id: m.id, folio: m.folio, estado: m.estado });
  });
  // Salidas: solicitar aparta, aprobar descuenta (solo oficina; el gerente no la propia).
  const hay = (branch: number, variant: string) => estado.existencia.get(`${branch}:${variant}`) ?? 0;
  const mov = (id: string) => estado.movimientos.find((x) => x.id === Number(id));
  const leer = (m: { id: number; folio: string; estado: string }) => ({ id: m.id, folio: m.folio, estado: m.estado });

  bodegas.post('/movimientos/:id/solicitar', (c) => {
    const m = mov(c.req.param('id'));
    if (!m) return c.json({ detail: 'No existe' }, 404);
    if (!SALIDAS.includes(m.tipo)) return c.json({ detail: 'Solo las salidas piden autorización.' }, 409);
    if (m.estado !== 'BORRADOR') return c.json({ detail: `El documento ${m.folio} ya no es un borrador y no se puede cambiar.` }, 409);
    if (!m.motivo) return c.json({ detail: 'Escribe el motivo de la salida.' }, 422);
    for (const l of m.lineas) {
      const libre = hay(m.branch_id, l.variant_id) - apartado(m.branch_id, l.variant_id, m.id);
      if (Number(l.cantidad) > libre)
        return c.json({ detail: `No hay suficientes piezas de «${l.variant_id}»: pides ${Number(l.cantidad)} y hay ${Math.max(libre, 0)} disponibles.` }, 422);
    }
    m.estado = 'PENDIENTE';
    return c.json(leer(m));
  });
  bodegas.post('/movimientos/:id/aprobar', (c) => {
    const u = quien(c.req.header('Authorization'))!;
    const m = mov(c.req.param('id'));
    if (!m) return c.json({ detail: 'No existe' }, 404);
    if (!['GERENTE', 'ADMINISTRADOR', 'DUEÑO'].includes(u.role)) return c.json({ detail: 'Solo administración, dueño o gerente autorizan salidas.' }, 403);
    if (m.creado_por === u.id && u.role === 'GERENTE')
      return c.json({ detail: 'No puedes autorizar una salida que tú capturaste; pídeselo a otro responsable.' }, 403);
    if (m.estado !== 'PENDIENTE') return c.json({ detail: `El documento ${m.folio} no está pendiente de autorización.` }, 409);
    for (const l of m.lineas)
      if (Number(l.cantidad) > hay(m.branch_id, l.variant_id))
        return c.json({ detail: `Ya no hay suficientes piezas de «${l.variant_id}».` }, 409);
    for (const l of m.lineas) estado.existencia.set(`${m.branch_id}:${l.variant_id}`, hay(m.branch_id, l.variant_id) - Number(l.cantidad));
    m.estado = 'APROBADA';
    return c.json(leer(m));
  });
  bodegas.post('/movimientos/:id/rechazar', async (c) => {
    const u = quien(c.req.header('Authorization'))!;
    const m = mov(c.req.param('id'));
    if (!m) return c.json({ detail: 'No existe' }, 404);
    if (!['GERENTE', 'ADMINISTRADOR', 'DUEÑO'].includes(u.role)) return c.json({ detail: 'Solo administración, dueño o gerente rechazan salidas.' }, 403);
    const { nota } = await c.req.json<{ nota?: string }>();
    if (!nota?.trim()) return c.json({ detail: 'Escribe por qué se rechaza.' }, 422);
    if (m.estado !== 'PENDIENTE') return c.json({ detail: `El documento ${m.folio} no está pendiente de autorización.` }, 409);
    m.estado = 'RECHAZADA';
    return c.json(leer(m));
  });
  bodegas.delete('/movimientos/:id', (c) => {
    const m = mov(c.req.param('id'));
    if (!m) return c.json({ detail: 'No existe' }, 404);
    if (m.estado !== 'BORRADOR') return c.json({ detail: `El documento ${m.folio} ya no es un borrador y no se puede cambiar.` }, 409);
    m.estado = 'CANCELADA';
    return c.json(leer(m));
  });
  app.route('/bodegas', bodegas);

  const fetchFalso = (async (url: string | URL | Request, init?: RequestInit) =>
    app.request(String(url), init)) as typeof fetch;
  return { estado, fetch: fetchFalso };
}
