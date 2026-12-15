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
  const variantes = [
    { id: 'v-camisa', sku: 'CAM-001', barcode: '7501000000011', product_name: 'Camisa lino' },
    { id: 'v-pant', sku: 'PAN-002', barcode: null, product_name: 'Pantalón' },
  ];
  /** Igual que rol_confinado.py: el bodeguero solo alcanza estas rutas. */
  const CONFINADO: Record<string, string[]> = { BODEGUERO: ['/api/bodegas', '/api/auth', '/api/users/me'] };
  const estado = {
    movimientos: [] as { id: number; folio: string; tipo: string; estado: string; branch_id: number; lineas: { variant_id: string; cantidad: string; costo_unitario?: string | null }[]; notas?: string; motivo?: string; proveedor?: string; creado_por: number }[],
    existencia: new Map<string, number>(), // `${branch}:${variant}` → piezas
    /** Usuarios dados de baja: dejan de venir en `GET /users/`. */
    bajas: [] as string[],
    /** Fallas programadas: la próxima llamada a `aplicar` responde 500; con `aplicarYFallar` también suma. */
    fallarAplicar: 0,
    aplicarYFallar: 0,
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
        variant_id: v.id, nombre: v.product_name, sku: v.sku, barcode: v.barcode, talla: null, color: null,
        existencia: String(hay ?? 0), apartado: String(apartado(branch, v.id, 0)), disponible: String((hay ?? 0) - apartado(branch, v.id, 0)),
      }));
    const offset = Number(c.req.query('offset') ?? 0);
    return c.json({ total: items.length, items: items.slice(offset, offset + Number(c.req.query('limit') ?? 50)) });
  });
  bodegas.post('/movimientos', async (c) => {
    const b = await c.req.json<{ tipo: string; branch_id: number; notas?: string; motivo?: string; proveedor?: string; lineas: { variant_id: string; cantidad: string; costo_unitario?: string | null }[] }>();
    if (!['ENTRADA_PROVEEDOR', ...SALIDAS].includes(b.tipo)) return c.json({ detail: 'Tipo de movimiento desconocido.' }, 422);
    if (b.lineas.some((l: { variant_id: string }) => !variantes.some((v) => v.id === l.variant_id))) return c.json({ detail: 'Producto no encontrado.' }, 404);
    const id = estado.movimientos.length + 1;
    const mov = {
      id, folio: `ENT-${id}`, tipo: b.tipo, estado: 'BORRADOR', branch_id: b.branch_id, lineas: b.lineas, notas: b.notas,
      motivo: b.motivo, proveedor: b.proveedor, creado_por: quien(c.req.header('Authorization'))!.id,
    };
    estado.movimientos.push(mov);
    return c.json({ id, folio: mov.folio, estado: mov.estado }, 201);
  });
  bodegas.get('/movimientos/:id', (c) => {
    const m = estado.movimientos.find((x) => x.id === Number(c.req.param('id')));
    return m ? c.json({ id: m.id, folio: m.folio, estado: m.estado }) : c.json({ detail: 'No existe' }, 404);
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
