import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb, type Db } from '../src/db.ts';
import { atlasFalso } from './atlas-falso.ts';

let atlas: ReturnType<typeof atlasFalso>;
let app: ReturnType<typeof crearApp>;
let db: Db;
let u: Record<string, number>;
let n = 0;

async function api(metodo: string, ruta: string, body?: unknown, usuario = 'bodega') {
  const res = await app.request(`/api${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer tok-${usuario}`, 'X-Organization-ID': '1', 'Idempotency-Key': `k-${++n}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const camisa = (cantidad: number) => ({ variant_id: 'v-camisa', sku: 'CAM-001', nombre: 'Camisa lino', cantidad });
const pant = (cantidad: number) => ({ variant_id: 'v-pant', sku: 'PAN-002', nombre: 'Pantalón', cantidad });
const inicio = async (usuario = 'bodega', branch = 10) => (await api('GET', `/inicio?branch_id=${branch}&tz=360`, undefined, usuario)).body;

beforeEach(async () => {
  atlas = atlasFalso();
  db = abrirDb(':memory:');
  app = crearApp(db, new AtlasClient('http://atlas', atlas.fetch));
  await api('POST', '/ubicaciones/lote', { branch_id: 10, zona: 'A', rack_desde: 1, rack_hasta: 2, niveles: 1, posiciones: 2 });
  u = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=10')).body.map((x: any) => [x.codigo, x.id]));
});

describe('inicio', () => {
  it('bodega vacía: todo en cero y nada pendiente', async () => {
    const r = await inicio();
    expect(r.hoy).toEqual({ movimientos: 0, entraron: 0, salieron: 0, reacomodadas: 0 });
    expect(r.bodega).toEqual({ ubicaciones: 4, ocupadas: 0, productos: 0, piezas: 0 });
    expect(Object.values(r.pendientes).every((v) => v === 0)).toBe(true);
    expect(r.traspasos).toEqual({ por_recibir: 0, en_camino: 0, con_diferencia: 0 });
    expect(r.conciliacion).toEqual({ con_diferencia: 0, sin_ubicar: 0, de_mas: 0 });
    expect([r.atlas_error, r.recientes]).toEqual([null, []]);
  });

  it('cuenta lo de hoy, lo pendiente y lo que depende de Atlas ONE', async () => {
    await api('POST', '/bitacora', { branch_id: 10, persona: 'Ana', entradas: [{ ...camisa(10), ubicacion_id: u['A-01-1-1'] }, { ...pant(4), ubicacion_id: u['A-01-1-2'] }] });
    await api('POST', '/reacomodos', { branch_id: 10, origen_id: u['A-01-1-1'], destino_id: u['A-02-1-1'], lineas: [{ variant_id: 'v-camisa', cantidad: 3 }] });
    // Salida del bodeguero: queda por autorizar. Conteo abierto. Traspaso enviado a la 11.
    await api('POST', '/bitacora', { branch_id: 10, persona: 'Ana', salidas: [{ ...pant(1), ubicacion_id: u['A-01-1-2'], tipo: 'MERMA', motivo: 'Roto' }] });
    await api('POST', '/conteos', { branch_id: 10, zona: 'A', rack: '02' });
    const t = await api('POST', '/traspasos', { branch_id: 10, destino_branch_id: 11, lineas: [{ variant_id: 'v-camisa', cantidad: 2, ubicacion_id: u['A-02-1-1'] }] });
    expect(t.status).toBe(201);
    // Atlas ONE vendió una camisa: el WMS tiene una de más.
    atlas.estado.existencia.set('10:v-camisa', atlas.estado.existencia.get('10:v-camisa')! - 1);

    const r = await inicio();
    expect(r.hoy).toEqual({ movimientos: 5, entraron: 14, salieron: 2, reacomodadas: 3 });
    expect(r.bodega).toEqual({ ubicaciones: 4, ocupadas: 3, productos: 2, piezas: 12 });
    expect(r.pendientes).toMatchObject({ bitacora_por_autorizar: 1, conteos_abiertos: 1, conteos_por_aplicar: 0, bitacora_error: 0 });
    expect(r.traspasos).toEqual({ por_recibir: 0, en_camino: 1, con_diferencia: 0 });
    expect(r.conciliacion).toEqual({ con_diferencia: 1, sin_ubicar: 0, de_mas: 1 });
    expect(r.recientes).toHaveLength(5);
    expect(r.recientes[0]).toMatchObject({ origen: 'TRASPASO', cantidad: -2, ubicacion: 'A-02-1-1' });

    // La sucursal destino lo ve por recibir; el bodeguero de la 10 no entra a la 11.
    expect((await inicio('dueno', 11)).traspasos).toMatchObject({ por_recibir: 1, en_camino: 0 });
    expect((await api('GET', '/inicio?branch_id=11')).status).toBe(404);
  });

  it('lo de ayer no cuenta como hoy, y si Atlas ONE falla el resto sigue', async () => {
    await api('POST', '/bitacora', { branch_id: 10, persona: 'Ana', entradas: [{ ...camisa(5), ubicacion_id: u['A-01-1-1'] }] });
    db.prepare("UPDATE movimientos_ubicacion SET created_at = '2020-01-01T00:00:00.000Z'").run();
    const caido = crearApp(db, new AtlasClient('http://atlas', (async (url: any, init: any) =>
      String(url).includes('/bodegas/movimientos') || String(url).includes('/bodegas/existencias') ? new Response('{"detail":"caído"}', { status: 500 }) : atlas.fetch(url, init)) as typeof fetch));
    const res = await caido.request('/api/inicio?branch_id=10&tz=360', { headers: { Authorization: 'Bearer tok-bodega', 'X-Organization-ID': '1' } });
    const r = (await res.json()) as any;
    expect(res.status).toBe(200);
    expect(r.hoy.movimientos).toBe(0);
    expect(r.bodega.piezas).toBe(5);
    expect([r.traspasos, r.conciliacion]).toEqual([null, null]);
    expect(r.atlas_error).toBeTruthy();
    expect(r.recientes).toHaveLength(1);
  });
});
