import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import { agruparPorVariante } from '../src/recepciones.ts';
import { atlasFalso } from './atlas-falso.ts';

let atlas: ReturnType<typeof atlasFalso>;
let app: ReturnType<typeof crearApp>;

beforeEach(() => {
  atlas = atlasFalso();
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlas.fetch));
});

const como = (usuario: string) => ({ Authorization: `Bearer tok-${usuario}`, 'X-Organization-ID': '1' });

async function api(metodo: string, ruta: string, body?: unknown, headers: Record<string, string> = como('bodega')) {
  const res = await app.request(`/api${ruta}`, {
    method: metodo,
    headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function ubicacionesBase() {
  await api('POST', '/ubicaciones/lote', { branch_id: 10, zona: 'a', rack_desde: 1, rack_hasta: 2, niveles: 2, posiciones: 1 });
  const { body } = await api('GET', '/ubicaciones?branch_id=10');
  return Object.fromEntries(body.map((u: any) => [u.codigo, u.id])) as Record<string, number>;
}

function recibir(u: Record<string, number>, clave = 'k1') {
  return api(
    'POST',
    '/recepciones',
    {
      branch_id: 10,
      proveedor: 'Textiles SA',
      referencia: 'F-889',
      lineas: [
        { variant_id: 'v-camisa', sku: 'CAM-001', nombre: 'Camisa lino', cantidad: 6, costo_unitario: 120, ubicacion_id: u['A-01-1-1'] },
        { variant_id: 'v-camisa', sku: 'CAM-001', nombre: 'Camisa lino', cantidad: 4, ubicacion_id: u['A-01-2-1'] },
        { variant_id: 'v-pant', sku: 'PAN-002', nombre: 'Pantalón', cantidad: 2.5, ubicacion_id: u['A-02-1-1'] },
      ],
    },
    { ...como('bodega'), 'Idempotency-Key': clave },
  );
}

describe('sesión', () => {
  it('entra con el usuario y PIN de Atlas ONE', async () => {
    const r = await api('POST', '/auth/login', { username: 'bodega', pin: '1234' }, {});
    expect(r.status).toBe(200);
    expect(r.body.access_token).toBe('tok-bodega');
    expect(r.body.organization.id).toBe(1);
    const malo = await api('POST', '/auth/login', { username: 'bodega', pin: '0000' }, {});
    expect(malo.status).toBe(401);
    expect(malo.body.detail).toBe('Usuario o contraseña incorrectos. Intenta de nuevo.');
  });

  it('sin token responde 401; un rol sin bodega, 403', async () => {
    expect((await api('GET', '/sesion', undefined, {})).status).toBe(401);
    const r = await api('GET', '/sesion', undefined, como('cajera'));
    expect(r.status).toBe(403);
    expect(r.body.detail).toMatch(/Bodega/);
  });

  it('las sucursales son las que Atlas ONE le deja operar', async () => {
    expect((await api('GET', '/sesion')).body.sucursales.map((s: any) => s.id)).toEqual([10]);
    expect((await api('GET', '/sesion', undefined, como('dueno'))).body.sucursales).toHaveLength(2);
    expect((await api('GET', '/ubicaciones?branch_id=11')).status).toBe(404);
  });

  it('el catálogo se busca en Atlas ONE con rutas que el bodeguero tiene abiertas', async () => {
    const r = await api('GET', '/catalogo?branch_id=10&q=cam');
    expect(r.status).toBe(200);
    expect(r.body).toEqual([{ variant_id: 'v-camisa', sku: 'CAM-001', barcode: '7501000000011', nombre: 'Camisa lino', existencia: 0 }]);
    // Código de barras exacto (lector).
    expect((await api('GET', '/catalogo?branch_id=10&q=7501000000011')).body).toHaveLength(1);
    expect((await api('GET', '/catalogo?branch_id=11&q=cam')).status).toBe(404);
  });
});

describe('ubicaciones', () => {
  it('un lote crea el bloque de racks y repetirlo no duplica', async () => {
    const b = { branch_id: 10, zona: 'b', rack_desde: 1, rack_hasta: 2, niveles: 2, posiciones: 2 };
    expect((await api('POST', '/ubicaciones/lote', b)).body).toEqual({ creadas: 8, existentes: 0 });
    expect((await api('POST', '/ubicaciones/lote', b)).body).toEqual({ creadas: 0, existentes: 8 });
    const codigos = (await api('GET', '/ubicaciones?branch_id=10')).body.map((u: any) => u.codigo);
    expect(codigos[0]).toBe('B-01-1-1');
  });

  it('no permite dos ubicaciones con el mismo código', async () => {
    const u = { branch_id: 10, zona: 'R', tipo: 'RECEPCION', codigo: 'muelle-1' };
    expect((await api('POST', '/ubicaciones', u)).status).toBe(201);
    expect((await api('POST', '/ubicaciones', u)).status).toBe(409);
  });
});

describe('recepción', () => {
  it('manda una entrada a Atlas ONE y acomoda las piezas por ubicación', async () => {
    const u = await ubicacionesBase();
    const r = await recibir(u);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ folio: 'REC-000001', estado: 'APLICADA', atlas_folio: 'ENT-1', piezas: 12.5 });

    // Atlas ONE recibe una línea por variante, con la suma de todas sus ubicaciones.
    const mov = atlas.estado.movimientos[0];
    expect(mov.lineas).toEqual([
      { variant_id: 'v-camisa', cantidad: '10.00', costo_unitario: '120.00' },
      { variant_id: 'v-pant', cantidad: '2.50', costo_unitario: null },
    ]);
    expect(mov.notas).toBe('WMS REC-000001 · Ref. F-889');
    expect(atlas.estado.existencia.get('10:v-camisa')).toBe(10);

    const ex = (await api('GET', '/existencias?branch_id=10')).body;
    expect(ex.total).toBe(3);
    expect(ex.items.map((i: any) => [i.ubicacion, i.sku, i.cantidad])).toEqual([
      ['A-01-1-1', 'CAM-001', 6],
      ['A-01-2-1', 'CAM-001', 4],
      ['A-02-1-1', 'PAN-002', 2.5],
    ]);
    expect((await api('GET', '/existencias?branch_id=10&q=pan')).body.total).toBe(1);
  });

  it('el mismo envío repetido no duplica la entrada', async () => {
    const u = await ubicacionesBase();
    const a = await recibir(u, 'misma');
    const b = await recibir(u, 'misma');
    expect(b.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
    expect(atlas.estado.movimientos).toHaveLength(1);
    expect(atlas.estado.existencia.get('10:v-camisa')).toBe(10);
  });

  it('si Atlas ONE falla queda en ERROR, sin piezas, y el reintento usa el mismo documento', async () => {
    const u = await ubicacionesBase();
    atlas.estado.fallarAplicar = 1;
    const r = await recibir(u);
    expect(r.body.estado).toBe('ERROR');
    expect(r.body.error).toMatch(/Atlas ONE/);
    expect((await api('GET', '/existencias?branch_id=10')).body.total).toBe(0);

    const re = await api('POST', `/recepciones/${r.body.id}/reintentar`);
    expect(re.body.estado).toBe('APLICADA');
    expect(re.body.intentos).toBe(2);
    expect(atlas.estado.movimientos).toHaveLength(1);
    expect((await api('GET', '/existencias?branch_id=10')).body.total).toBe(3);
  });

  it('si Atlas ONE aplicó pero se perdió la respuesta, el reintento no suma dos veces', async () => {
    const u = await ubicacionesBase();
    atlas.estado.aplicarYFallar = 1;
    const r = await recibir(u);
    expect(r.body.estado).toBe('ERROR');
    const re = await api('POST', `/recepciones/${r.body.id}/reintentar`);
    expect(re.body.estado).toBe('APLICADA');
    expect(atlas.estado.existencia.get('10:v-camisa')).toBe(10);
    expect((await api('GET', '/existencias?branch_id=10')).body.items[0].cantidad).toBe(6);
  });

  it('rechaza ubicaciones de otra sucursal y pide Idempotency-Key', async () => {
    await api('POST', '/ubicaciones/lote', { branch_id: 11, zona: 'n', rack_desde: 1, rack_hasta: 1, niveles: 1, posiciones: 1 }, como('dueno'));
    const otra = (await api('GET', '/ubicaciones?branch_id=11', undefined, como('dueno'))).body[0].id;
    const linea = { variant_id: 'v-pant', nombre: 'Pantalón', cantidad: 1, ubicacion_id: otra };
    const r = await api('POST', '/recepciones', { branch_id: 10, lineas: [linea] }, { ...como('bodega'), 'Idempotency-Key': 'x' });
    expect(r.status).toBe(422);
    expect((await api('POST', '/recepciones', { branch_id: 10, lineas: [linea] })).status).toBe(400);
  });

  it('no deja desactivar una ubicación con piezas', async () => {
    const u = await ubicacionesBase();
    await recibir(u);
    expect((await api('PATCH', `/ubicaciones/${u['A-01-1-1']}`, { activa: false })).status).toBe(409);
    expect((await api('PATCH', `/ubicaciones/${u['A-02-2-1']}`, { activa: false })).body.activa).toBe(false);
  });
});

describe('agruparPorVariante', () => {
  it('suma en centésimas sin errores de coma flotante', () => {
    const l = (cantidad: number) => ({ id: 1, variant_id: 'v', sku: null, nombre: 'x', cantidad, costo_unitario: null, ubicacion_id: 1, ubicacion: 'A' });
    expect(agruparPorVariante([l(0.1), l(0.2)])[0].cantidad).toBe('0.30');
  });
});

describe('alta de un estante del croquis', () => {
  it('crea sus niveles y posiciones, y repetirla con más solo agrega lo nuevo', async () => {
    const b = { branch_id: 10, zona: 'p02', rack: 'e11', niveles: 2, posiciones: 3 };
    expect((await api('POST', '/ubicaciones/estante', b)).body).toEqual({ creadas: 6, existentes: 0 });
    expect((await api('POST', '/ubicaciones/estante', { ...b, niveles: 3 })).body).toEqual({ creadas: 3, existentes: 6 });
    const l = (await api('GET', '/ubicaciones?branch_id=10')).body as { codigo: string }[];
    expect(l.find((u) => u.codigo === 'P02-E11-N03-P02')).toMatchObject({ zona: 'P02', rack: 'E11', nivel: '3', posicion: '2' });
  });
  it('rechaza códigos con guiones y medidas fuera de rango', async () => {
    expect((await api('POST', '/ubicaciones/estante', { branch_id: 10, zona: 'P02', rack: 'E-1', niveles: 1, posiciones: 1 })).status).toBe(422);
    expect((await api('POST', '/ubicaciones/estante', { branch_id: 10, zona: 'P02', rack: 'E12', niveles: 0, posiciones: 1 })).status).toBe(422);
  });
});

describe('bloque con código de estantes', () => {
  it('crea PLANTA-E04-N02-P03 y distingue plantas', async () => {
    for (const zona of ['p01', 'pb']) {
      const r = await api('POST', '/ubicaciones/lote', { branch_id: 10, zona, rack_desde: 4, rack_hasta: 4, niveles: 2, posiciones: 3, formato: 'estante' });
      expect(r.status).toBe(201);
      expect(r.body.creadas).toBe(6);
    }
    const l = (await api('GET', '/ubicaciones?branch_id=10')).body as { codigo: string }[];
    expect(l.find((u) => u.codigo === 'P01-E04-N02-P03')).toMatchObject({ zona: 'P01', rack: 'E04', nivel: '2', posicion: '3' });
    expect(l.some((u) => u.codigo === 'PB-E04-N02-P03')).toBe(true);
  });
});
