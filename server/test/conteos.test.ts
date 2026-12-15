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
const cuenta = (id: number, codigo: string, lineas: unknown[]) => api('PUT', `/conteos/${id}/ubicaciones/${u[codigo]}`, { lineas });

beforeEach(async () => {
  atlas = atlasFalso();
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlas.fetch));
  await api('POST', '/ubicaciones/lote', { branch_id: 10, zona: 'A', rack_desde: 1, rack_hasta: 2, niveles: 1, posiciones: 2 });
  u = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=10')).body.map((x: any) => [x.codigo, x.id]));
  await entra(camisa(10), 'A-01-1-1');
  await entra(pant(4), 'A-01-1-2');
});

describe('conteo por ubicación', () => {
  it('el bodeguero cuenta a ciegas, cierra, ve diferencias y aplica', async () => {
    const c = (await api('POST', '/conteos', { branch_id: 10, zona: 'A', rack: '01' })).body;
    expect(c).toMatchObject({ folio: 'CNT-000001', alcance: 'Rack A-01', estado: 'ABIERTO', ubicaciones: 2, contadas: 0, diferencias: null });
    // A ciegas: lo esperado no viaja mientras está abierto.
    expect(c.detalle.flatMap((x: any) => x.lineas)).toEqual([]);

    // En la 1 hay 8 camisas (faltan 2) y apareció 1 pantalón; la 2 está vacía (faltan 4).
    await cuenta(c.id, 'A-01-1-1', [camisa(5), camisa(3), pant(1)]);
    const medio = (await cuenta(c.id, 'A-01-1-2', [])).body;
    expect(medio.contadas).toBe(2);
    expect(medio.detalle[0].lineas.map((l: any) => [l.sku, l.esperado, l.contado])).toEqual([['CAM-001', null, 8], ['PAN-002', null, 1]]);

    expect((await api('POST', `/conteos/${c.id}/aplicar`)).status).toBe(409); // primero se cierra
    const cerrado = (await api('POST', `/conteos/${c.id}/cerrar`)).body;
    expect(cerrado).toMatchObject({ estado: 'CERRADO', diferencias: 3, sobrantes: 1, faltantes: 6 });
    expect((await cuenta(c.id, 'A-01-1-1', [])).status).toBe(409);

    const aplicado = (await api('POST', `/conteos/${c.id}/aplicar`)).body;
    expect(aplicado.estado).toBe('APLICADO');
    expect(await enUbicacion('A-01-1-1')).toEqual({ 'CAM-001': 8, 'PAN-002': 1 });
    expect(await enUbicacion('A-01-1-2')).toEqual({});
    expect((await api('POST', `/conteos/${c.id}/aplicar`)).status).toBe(409);
    // Atlas ONE no cambia: la diferencia queda para Conciliación.
    expect(atlas.estado.existencia.get('10:v-camisa')).toBe(10);
    const conc = (await api('GET', '/conciliacion?branch_id=10')).body.items.find((i: any) => i.sku === 'CAM-001');
    expect(conc).toMatchObject({ atlas: 10, wms: 8, diferencia: 2 });
  });

  it('recontar reemplaza, y sin ciegas se ve lo esperado', async () => {
    const c = (await api('POST', '/conteos', { branch_id: 10, a_ciegas: false })).body;
    expect(c).toMatchObject({ alcance: 'Toda la bodega', ubicaciones: 4 });
    expect(c.detalle[0].lineas[0]).toMatchObject({ sku: 'CAM-001', esperado: 10, contado: null });
    await cuenta(c.id, 'A-01-1-1', [camisa(7), pant(2)]);
    const r = (await cuenta(c.id, 'A-01-1-1', [camisa(10)])).body;
    expect(r.detalle[0].lineas).toHaveLength(1);
    expect(r.detalle[0].lineas[0]).toMatchObject({ contado: 10, diferencia: 0 });
    expect(r.diferencias).toBe(0);
  });

  it('una ubicación que se movió después de la foto se omite al aplicar; lo no contado no se toca', async () => {
    const c = (await api('POST', '/conteos', { branch_id: 10, zona: 'A' })).body;
    await cuenta(c.id, 'A-01-1-1', [camisa(9)]);
    await entra(camisa(5), 'A-01-1-1'); // llega mercancía mientras se cuenta
    await api('POST', `/conteos/${c.id}/cerrar`);
    const r = (await api('POST', `/conteos/${c.id}/aplicar`)).body;
    expect(r.detalle[0].lineas[0].resultado).toBe('OMITIDA');
    expect(await enUbicacion('A-01-1-1')).toEqual({ 'CAM-001': 15 });
    expect(await enUbicacion('A-01-1-2')).toEqual({ 'PAN-002': 4 }); // no se contó: no es cero
  });

  it('no se enciman conteos, se cancela, y otra sucursal no entra', async () => {
    const c = (await api('POST', '/conteos', { branch_id: 10, zona: 'A', rack: '01' })).body;
    expect((await api('POST', '/conteos', { branch_id: 10 })).status).toBe(409);
    expect((await api('POST', '/conteos', { branch_id: 10, zona: 'A', rack: '02' })).status).toBe(201);
    expect((await api('POST', '/conteos', { branch_id: 10, zona: 'Z' })).status).toBe(422);
    expect((await api('POST', `/conteos/${c.id}/cerrar`)).status).toBe(422); // nada contado
    expect((await api('POST', `/conteos/${c.id}/cancelar`)).body.estado).toBe('CANCELADO');
    expect((await api('POST', '/conteos', { branch_id: 10, zona: 'A', rack: '01' })).status).toBe(201);
    expect((await api('GET', '/conteos?branch_id=10')).body).toHaveLength(3);
    expect((await api('POST', '/conteos', { branch_id: 11 })).status).toBe(404);
    expect((await cuenta(c.id, 'A-02-1-1', [])).status).toBe(409);
  });
});
