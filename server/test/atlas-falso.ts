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
  };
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
    movimientos: [] as { id: number; folio: string; estado: string; branch_id: number; lineas: { variant_id: string; cantidad: string; costo_unitario?: string | null }[]; notas?: string }[],
    existencia: new Map<string, number>(), // `${branch}:${variant}` → piezas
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

  app.get('/products/variants/search', (c) => {
    const q = (c.req.query('q') ?? '').toLowerCase();
    return c.json(variantes.filter((v) => v.sku.toLowerCase().includes(q) || v.product_name.toLowerCase().includes(q)).map((v) => ({ ...v, packaging_units: [] })));
  });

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
        existencia: String(hay ?? 0), apartado: '0', disponible: String(hay ?? 0),
      }));
    return c.json({ total: items.length, items });
  });
  bodegas.post('/movimientos', async (c) => {
    const b = await c.req.json<{ tipo: string; branch_id: number; notas?: string; lineas: { variant_id: string; cantidad: string; costo_unitario?: string | null }[] }>();
    if (b.tipo !== 'ENTRADA_PROVEEDOR') return c.json({ detail: 'tipo' }, 422);
    if (b.lineas.some((l: { variant_id: string }) => !variantes.some((v) => v.id === l.variant_id))) return c.json({ detail: 'Producto no encontrado.' }, 404);
    const id = estado.movimientos.length + 1;
    const mov = { id, folio: `ENT-${id}`, estado: 'BORRADOR', branch_id: b.branch_id, lineas: b.lineas, notas: b.notas };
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
  app.route('/bodegas', bodegas);

  const fetchFalso = (async (url: string | URL | Request, init?: RequestInit) =>
    app.request(String(url), init)) as typeof fetch;
  return { estado, fetch: fetchFalso };
}
