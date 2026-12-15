import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import { atlasFalso } from './atlas-falso.ts';

let atlas: ReturnType<typeof atlasFalso>;
let app: ReturnType<typeof crearApp>;
let u: Record<string, number>;
let n = 0;

async function api(metodo: string, ruta: string, body?: unknown, usuario = 'bodega', extra: Record<string, string> = {}) {
  const res = await app.request(`/api${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer tok-${usuario}`, 'X-Organization-ID': '1', ...extra, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const camisa = (cantidad: number) => ({ variant_id: 'v-camisa', sku: 'CAM-001', nombre: 'Camisa lino', cantidad });
const pant = (cantidad: number) => ({ variant_id: 'v-pant', sku: 'PAN-002', nombre: 'Pantalón', cantidad });
const entra = (l: Record<string, unknown>, codigo: string) =>
  api('POST', '/bitacora', { branch_id: 10, persona: 'Ana', entradas: [{ ...l, ubicacion_id: u[codigo] }] }, 'bodega', { 'Idempotency-Key': `k-${++n}` });

beforeEach(async () => {
  atlas = atlasFalso();
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlas.fetch));
  await api('POST', '/ubicaciones/lote', { branch_id: 10, zona: 'A', rack_desde: 1, rack_hasta: 2, niveles: 1, posiciones: 2 });
  u = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=10')).body.map((x: any) => [x.codigo, x.id]));
  await entra(camisa(10), 'A-01-1-1');
  await entra(pant(4), 'A-01-1-2');
});

const ver = async (q = '') => (await api('GET', `/movimientos?branch_id=10${q}`)).body;

describe('historial de movimientos', () => {
  it('lista cada cambio con ubicación, producto, saldo, documento y quién', async () => {
    await api('POST', '/reacomodos', { branch_id: 10, origen_id: u['A-01-1-1'], destino_id: u['A-02-1-1'], lineas: [{ variant_id: 'v-camisa', cantidad: 4 }] });
    const h = await ver();
    expect(h.total).toBe(4);
    // Lo más reciente primero: el reacomodo entra al destino y sale del origen.
    expect(h.items[0]).toMatchObject({ tipo: 'ACOMODO', cantidad: 4, saldo: 4, ubicacion: 'A-02-1-1', sku: 'CAM-001', nombre: 'Camisa lino', origen: 'REACOMODO', folio: 'REA-000001', usuario: 'bodega' });
    expect(h.items[1]).toMatchObject({ tipo: 'ACOMODO', cantidad: -4, saldo: 6, ubicacion: 'A-01-1-1' });
    expect(h.items[3]).toMatchObject({ tipo: 'ENTRADA', cantidad: 10, saldo: 10, origen: 'BITACORA' });
  });

  it('filtra por texto, ubicación, tipo, documento y fechas, y pagina', async () => {
    await api('POST', '/reacomodos', { branch_id: 10, origen_id: u['A-01-1-1'], destino_id: u['A-02-1-1'], lineas: [{ variant_id: 'v-camisa', cantidad: 4 }] });
    expect((await ver('&q=PAN-002')).items.map((m: any) => m.ubicacion)).toEqual(['A-01-1-2']);
    expect((await ver('&q=a-02')).total).toBe(1);
    expect((await ver(`&ubicacion_id=${u['A-01-1-1']}`)).total).toBe(2);
    expect((await ver('&tipo=ENTRADA')).total).toBe(2);
    expect((await ver('&origen=REACOMODO')).total).toBe(2);
    expect((await ver('&variant_id=v-pant')).total).toBe(1);
    expect((await ver('&tipo=LOQUESEA')).total).toBe(4); // un filtro desconocido no rompe
    const hoy = new Date().toISOString().slice(0, 10);
    expect((await ver(`&desde=${hoy}&hasta=${hoy}`)).total).toBe(4);
    expect((await ver('&hasta=2020-01-01')).total).toBe(0);
    const p = await ver('&limit=3&offset=3');
    expect([p.total, p.items.length]).toEqual([4, 1]);
  });

  it('solo de las sucursales que el usuario opera', async () => {
    expect((await api('GET', '/movimientos?branch_id=11')).status).toBe(404);
    expect((await api('GET', '/movimientos?branch_id=10', undefined, 'nadie')).status).toBe(401);
  });
});
