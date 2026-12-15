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
const enUbicacion = async (codigo: string) =>
  Object.fromEntries((await api('GET', `/existencias?branch_id=10&ubicacion_id=${u[codigo]}`)).body.items.map((i: any) => [i.sku, i.cantidad]));

beforeEach(async () => {
  atlas = atlasFalso();
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlas.fetch));
  await api('POST', '/ubicaciones/lote', { branch_id: 10, zona: 'A', rack_desde: 1, rack_hasta: 2, niveles: 1, posiciones: 2 });
  u = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=10')).body.map((x: any) => [x.codigo, x.id]));
  await entra(camisa(10), 'A-01-1-1');
  await entra(pant(4), 'A-01-1-2');
});

const mueve = (de: string, a: string, lineas: unknown[], extra: Record<string, unknown> = {}, cab: Record<string, string> = {}) =>
  api('POST', '/reacomodos', { branch_id: 10, origen_id: u[de], destino_id: u[a], lineas, ...extra }, 'bodega', cab);

describe('reacomodo entre ubicaciones', () => {
  it('pasa piezas de una ubicación a otra y deja historial', async () => {
    const r = await mueve('A-01-1-1', 'A-02-1-1', [{ variant_id: 'v-camisa', cantidad: 4 }], { nota: 'Se llenó el rack' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ folio: 'REA-000001', origen: 'A-01-1-1', destino: 'A-02-1-1', piezas: 4, nota: 'Se llenó el rack', lineas: [{ sku: 'CAM-001', nombre: 'Camisa lino', cantidad: 4 }] });
    expect(await enUbicacion('A-01-1-1')).toEqual({ 'CAM-001': 6 });
    expect(await enUbicacion('A-02-1-1')).toEqual({ 'CAM-001': 4 });
    expect((await api('GET', '/reacomodos?branch_id=10')).body.map((x: any) => x.folio)).toEqual(['REA-000001']);
    // La existencia de la sucursal no cambia: la conciliación sigue cuadrada.
    const c = (await api('GET', '/conciliacion?branch_id=10')).body;
    expect(c.items.filter((i: any) => i.diferencia !== 0)).toEqual([]);
  });

  it('varios productos a la vez, sumando repetidos, y sobre una ubicación que ya tenía', async () => {
    await mueve('A-01-1-1', 'A-01-1-2', [{ variant_id: 'v-camisa', cantidad: 2 }, { variant_id: 'v-camisa', cantidad: 1.5 }]);
    expect(await enUbicacion('A-01-1-2')).toEqual({ 'CAM-001': 3.5, 'PAN-002': 4 });
    const r = await mueve('A-01-1-2', 'A-02-1-2', [{ variant_id: 'v-camisa', cantidad: 3.5 }, { variant_id: 'v-pant', cantidad: 4 }]);
    expect(r.body.piezas).toBe(7.5);
    expect(await enUbicacion('A-01-1-2')).toEqual({});
    expect(await enUbicacion('A-02-1-2')).toEqual({ 'CAM-001': 3.5, 'PAN-002': 4 });
  });

  it('si un renglón no alcanza, no se mueve nada', async () => {
    const r = await mueve('A-01-1-1', 'A-02-1-1', [{ variant_id: 'v-camisa', cantidad: 3 }, { variant_id: 'v-pant', cantidad: 1 }]);
    expect(r).toMatchObject({ status: 422, body: { detail: 'A-01-1-1 no tiene ese producto.' } });
    const s = await mueve('A-01-1-1', 'A-02-1-1', [{ variant_id: 'v-camisa', cantidad: 11 }]);
    expect(s).toMatchObject({ status: 422, body: { detail: 'A-01-1-1 solo tiene 10 de Camisa lino.' } });
    expect(await enUbicacion('A-01-1-1')).toEqual({ 'CAM-001': 10 });
    expect(await enUbicacion('A-02-1-1')).toEqual({});
    expect((await api('GET', '/reacomodos?branch_id=10')).body).toEqual([]);
  });

  it('valida origen, destino y sucursal', async () => {
    const l = [{ variant_id: 'v-camisa', cantidad: 1 }];
    expect((await mueve('A-01-1-1', 'A-01-1-1', l)).status).toBe(422);
    expect((await api('POST', '/reacomodos', { branch_id: 10, origen_id: u['A-01-1-1'], destino_id: 9999, lineas: l })).status).toBe(404);
    expect((await api('POST', '/reacomodos', { branch_id: 10, origen_id: u['A-01-1-1'], destino_id: u['A-02-1-1'], lineas: [] })).status).toBe(422);
    expect((await api('POST', '/reacomodos', { branch_id: 77, origen_id: u['A-01-1-1'], destino_id: u['A-02-1-1'], lineas: l })).status).toBe(404);
    expect((await api('GET', '/reacomodos?branch_id=10', undefined, 'nadie')).status).toBe(401);
  });

  it('el mismo envío repetido no mueve dos veces', async () => {
    const l = [{ variant_id: 'v-camisa', cantidad: 4 }];
    const a = await mueve('A-01-1-1', 'A-02-1-1', l, {}, { 'Idempotency-Key': 'toque-1' });
    const b = await mueve('A-01-1-1', 'A-02-1-1', l, {}, { 'Idempotency-Key': 'toque-1' });
    expect(b.body.id).toBe(a.body.id);
    expect(await enUbicacion('A-01-1-1')).toEqual({ 'CAM-001': 6 });
  });
});
