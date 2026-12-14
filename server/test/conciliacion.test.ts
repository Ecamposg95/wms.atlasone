import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import { atlasFalso } from './atlas-falso.ts';

let atlas: ReturnType<typeof atlasFalso>;
let app: ReturnType<typeof crearApp>;
let u: Record<string, number>;

const H = { Authorization: 'Bearer tok-bodega', 'X-Organization-ID': '1' };

async function api(metodo: string, ruta: string, body?: unknown, extra: Record<string, string> = {}) {
  const res = await app.request(`/api${ruta}`, {
    method: metodo,
    headers: { ...H, ...extra, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}

const conciliar = async () => (await api('GET', '/conciliacion?branch_id=10')).body;
const item = async (variant: string) => (await conciliar()).items.find((i: any) => i.variant_id === variant);
const ajuste = (tipo: 'acomodar' | 'baja', variant_id: string, ubicacion: string, cantidad: number) =>
  api('POST', `/conciliacion/${tipo}`, { branch_id: 10, variant_id, ubicacion_id: u[ubicacion], cantidad });

beforeEach(async () => {
  atlas = atlasFalso();
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlas.fetch));
  await api('POST', '/ubicaciones/lote', { branch_id: 10, zona: 'A', rack_desde: 1, rack_hasta: 2, niveles: 2, posiciones: 1 });
  u = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=10')).body.map((x: any) => [x.codigo, x.id]));
  // Recepción: 6 camisas en A-01-1-1 y 4 en A-01-2-1.
  await api(
    'POST',
    '/recepciones',
    {
      branch_id: 10,
      lineas: [
        { variant_id: 'v-camisa', sku: 'CAM-001', nombre: 'Camisa lino', cantidad: 6, ubicacion_id: u['A-01-1-1'] },
        { variant_id: 'v-camisa', sku: 'CAM-001', nombre: 'Camisa lino', cantidad: 4, ubicacion_id: u['A-01-2-1'] },
      ],
    },
    { 'Idempotency-Key': 'r1' },
  );
});

describe('conciliación', () => {
  it('después de recibir, todo cuadra', async () => {
    const c = await conciliar();
    expect(c.resumen).toMatchObject({ productos: 1, cuadran: 1, con_diferencia: 0, sin_ubicar: 0, de_mas: 0, recepciones_pendientes: [] });
    expect(c.items[0]).toMatchObject({ atlas: 10, wms: 10, diferencia: 0 });
    expect(c.items[0].ubicaciones.map((x: any) => [x.ubicacion, x.cantidad])).toEqual([['A-01-1-1', 6], ['A-01-2-1', 4]]);
  });

  it('una venta en Atlas ONE deja piezas de más en el WMS; la baja las cuadra', async () => {
    atlas.estado.existencia.set('10:v-camisa', 7); // Atlas ONE vendió 3
    expect(await item('v-camisa')).toMatchObject({ atlas: 7, wms: 10, diferencia: -3 });
    expect((await conciliar()).resumen).toMatchObject({ con_diferencia: 1, de_mas: 3, sin_ubicar: 0 });

    // No se puede dar de baja más de lo que sobra, ni acomodar lo que no falta.
    expect((await ajuste('baja', 'v-camisa', 'A-01-1-1', 4)).body.detail).toMatch(/Solo sobran 3/);
    expect((await ajuste('acomodar', 'v-camisa', 'A-01-1-1', 1)).status).toBe(409);

    const r = await ajuste('baja', 'v-camisa', 'A-01-2-1', 3);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ tipo: 'BAJA', ubicacion: 'A-01-2-1', cantidad: 3, diferencia_restante: 0 });
    expect(await item('v-camisa')).toMatchObject({ atlas: 7, wms: 7, diferencia: 0 });
    // La baja no toca Atlas ONE.
    expect(atlas.estado.existencia.get('10:v-camisa')).toBe(7);
    expect(atlas.estado.movimientos).toHaveLength(1);
  });

  it('una ubicación no puede quedar en negativo', async () => {
    atlas.estado.existencia.set('10:v-camisa', 2); // sobran 8
    const r = await ajuste('baja', 'v-camisa', 'A-01-2-1', 5); // ahí solo hay 4
    expect(r.status).toBe(422);
    expect(r.body.detail).toMatch(/no tiene tantas piezas/);
    // La transacción se deshizo completa: ni existencia ni ajuste.
    expect((await item('v-camisa')).wms).toBe(10);
    expect((await api('GET', '/conciliacion/ajustes?branch_id=10')).body).toEqual([]);
  });

  it('mercancía que ya estaba en Atlas ONE se acomoda sin crear entradas', async () => {
    atlas.estado.existencia.set('10:v-pant', 8); // inventario previo al WMS
    expect(await item('v-pant')).toMatchObject({ sku: 'PAN-002', nombre: 'Pantalón', atlas: 8, wms: 0, diferencia: 8, ubicaciones: [] });
    expect((await conciliar()).resumen).toMatchObject({ sin_ubicar: 8, de_mas: 0 });

    expect((await ajuste('acomodar', 'v-pant', 'A-02-1-1', 5)).body.diferencia_restante).toBe(3);
    expect((await ajuste('acomodar', 'v-pant', 'A-02-2-1', 4)).body.detail).toMatch(/Solo hay 3 piezas sin ubicar/);
    await ajuste('acomodar', 'v-pant', 'A-02-2-1', 3);
    expect(await item('v-pant')).toMatchObject({ atlas: 8, wms: 8, diferencia: 0 });
    expect(atlas.estado.movimientos).toHaveLength(1); // solo la recepción original

    const ex = (await api('GET', '/existencias?branch_id=10&q=PAN')).body;
    expect(ex.items.map((i: any) => [i.ubicacion, i.nombre, i.cantidad])).toEqual([['A-02-1-1', 'Pantalón', 5], ['A-02-2-1', 'Pantalón', 3]]);

    const h = (await api('GET', '/conciliacion/ajustes?branch_id=10')).body;
    expect(h.map((a: any) => [a.tipo, a.ubicacion, a.cantidad, a.atlas, a.wms, a.usuario])).toEqual([
      ['ACOMODO', 'A-02-2-1', 3, 8, 5, 'bodega'],
      ['ACOMODO', 'A-02-1-1', 5, 8, 0, 'bodega'],
    ]);
  });

  it('no deja acomodar en una ubicación inactiva', async () => {
    atlas.estado.existencia.set('10:v-pant', 2);
    await api('PATCH', `/ubicaciones/${u['A-02-2-1']}`, { activa: false });
    expect((await ajuste('acomodar', 'v-pant', 'A-02-2-1', 1)).status).toBe(422);
  });

  it('una recepción a medias bloquea conciliar ese producto', async () => {
    // Atlas ONE aplicó la entrada pero el WMS no recibió la respuesta.
    atlas.estado.aplicarYFallar = 1;
    const r = await api(
      'POST',
      '/recepciones',
      { branch_id: 10, lineas: [{ variant_id: 'v-pant', sku: 'PAN-002', nombre: 'Pantalón', cantidad: 2, ubicacion_id: u['A-02-1-1'] }] },
      { 'Idempotency-Key': 'r2' },
    );
    expect(r.body.estado).toBe('ERROR');

    const c = await conciliar();
    expect(c.resumen.recepciones_pendientes).toEqual([r.body.folio]);
    expect(await item('v-pant')).toMatchObject({ diferencia: 2, pendientes: [r.body.folio] });
    const bloqueado = await ajuste('acomodar', 'v-pant', 'A-02-1-1', 2);
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body.detail).toContain(r.body.folio);

    // Al reintentar, cuadra sola y sin contarse dos veces.
    await api('POST', `/recepciones/${r.body.id}/reintentar`);
    expect(await item('v-pant')).toMatchObject({ atlas: 2, wms: 2, diferencia: 0, pendientes: [] });
  });

  it('no lista productos en cero en los dos lados', async () => {
    atlas.estado.existencia.set('10:v-pant', 0); // renglón de existencia en cero en Atlas ONE
    expect((await conciliar()).items.map((i: any) => i.variant_id)).toEqual(['v-camisa']);
  });

  it('respeta las sucursales del usuario', async () => {
    expect((await api('GET', '/conciliacion?branch_id=11')).status).toBe(404);
    const r = await api('POST', '/conciliacion/acomodar', { branch_id: 11, variant_id: 'v-pant', ubicacion_id: 1, cantidad: 1 });
    expect(r.status).toBe(404);
    expect(r.body.detail).toMatch(/Sucursal/);
  });
});
