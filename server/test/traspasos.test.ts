import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import { atlasFalso } from './atlas-falso.ts';

let atlas: ReturnType<typeof atlasFalso>;
let app: ReturnType<typeof crearApp>;
let n = 0;

async function api(metodo: string, ruta: string, body?: unknown, usuario = 'bodega', extra: Record<string, string> = {}) {
  const res = await app.request(`/api${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer tok-${usuario}`, 'X-Organization-ID': '1', ...extra, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const hay = (branch: number, v = 'v-camisa') => atlas.estado.existencia.get(`${branch}:${v}`) ?? 0;
const envia = (lineas: unknown[], usuario = 'bodega', clave = `t-${++n}`, de = 10, a = 11) =>
  api('POST', '/traspasos', { branch_id: de, destino_branch_id: a, lineas }, usuario, { 'Idempotency-Key': clave });

beforeEach(() => {
  atlas = atlasFalso();
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlas.fetch));
  atlas.estado.existencia.set('10:v-camisa', 20);
  atlas.estado.existencia.set('10:v-pant', 5);
});

describe('traspasos', () => {
  it('el bodeguero envía: sale del origen, queda en tránsito y no se envía doble', async () => {
    const r = await envia([{ variant_id: 'v-camisa', cantidad: 4 }, { variant_id: 'v-camisa', cantidad: 2 }, { variant_id: 'v-pant', cantidad: 1 }], 'bodega', 'llave');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ estado: 'EN_TRANSITO', origen: 'Centro', destino: 'Bodega Norte', sentido: 'SALE', piezas: 7, renglones: 2 });
    expect(hay(10)).toBe(14);
    expect(hay(11)).toBe(0);
    const otra = await envia([{ variant_id: 'v-camisa', cantidad: 6 }], 'bodega', 'llave');
    expect(otra.body.id).toBe(r.body.id);
    expect(hay(10)).toBe(14);
    const lista = (await api('GET', '/traspasos?branch_id=10')).body;
    expect(lista.items).toHaveLength(1);
    expect(lista.destinos).toEqual([{ id: 11, nombre: 'Bodega Norte' }]);
  });

  it('si Atlas ONE lo rechaza, dice por qué, no deja borrador y se puede corregir con la misma llave', async () => {
    const r = await envia([{ variant_id: 'v-camisa', cantidad: 50 }], 'bodega', 'k');
    expect(r.status).toBe(422);
    expect(r.body.detail).toMatch(/No hay suficientes piezas/);
    expect(atlas.estado.movimientos[0].estado).toBe('CANCELADA');
    expect((await api('GET', '/traspasos?branch_id=10')).body.items).toEqual([]); // el cancelado no se lista
    expect((await envia([{ variant_id: 'v-camisa', cantidad: 5 }], 'bodega', 'k')).body.estado).toBe('EN_TRANSITO');
    expect(hay(10)).toBe(15);
    expect((await envia([{ variant_id: 'v-camisa', cantidad: 1 }], 'bodega', 'x', 10, 10)).status).toBe(422);
    expect((await envia([{ variant_id: 'v-camisa', cantidad: 1 }], 'bodega', 'y', 11, 10)).status).toBe(404); // no opera la 11
  });

  it('el destino recibe completo; con diferencia espera a oficina, que la aclara', async () => {
    const t1 = (await envia([{ variant_id: 'v-camisa', cantidad: 6 }])).body;
    // El bodeguero del origen no recibe en la otra sucursal.
    expect((await api('POST', `/traspasos/${t1.id}/recibir`, { lineas: [] })).status).toBe(403);
    const visto = (await api('GET', '/traspasos?branch_id=11', undefined, 'dueno')).body.items[0];
    expect(visto).toMatchObject({ id: t1.id, sentido: 'LLEGA', estado: 'EN_TRANSITO' });
    expect((await api('POST', `/traspasos/${t1.id}/recibir`, { lineas: [] }, 'dueno')).body.estado).toBe('RECIBIDO');
    expect(hay(11)).toBe(6);

    const t2 = (await envia([{ variant_id: 'v-camisa', cantidad: 5 }])).body;
    const d = (await api('GET', `/traspasos/${t2.id}`)).body;
    const linea = d.lineas[0].id;
    const r = (await api('POST', `/traspasos/${t2.id}/recibir`, { lineas: [{ linea_id: linea, cantidad_recibida: 3 }] }, 'dueno')).body;
    expect(r).toMatchObject({ estado: 'CON_DIFERENCIA' });
    expect(r.lineas[0]).toMatchObject({ cantidad: 5, cantidad_recibida: 3 });
    expect(hay(11)).toBe(9);
    const como = { lineas: [{ linea_id: linea, resolucion: 'REGRESO' }], nota: 'Se quedaron en el camión' };
    expect((await api('POST', `/traspasos/${t2.id}/resolver`, como)).status).toBe(403); // bodeguero no aclara
    expect((await api('POST', `/traspasos/${t2.id}/resolver`, { lineas: [{ linea_id: linea, resolucion: 'RECHAZO' }] }, 'gerente')).status).toBe(422);
    expect((await api('POST', `/traspasos/${t2.id}/resolver`, como, 'gerente')).body.estado).toBe('RECIBIDO');
    expect(hay(10)).toBe(20 - 6 - 5 + 2); // las 2 que faltaron regresan al origen
  });

  describe('con ubicaciones del WMS', () => {
    let u: Record<string, number>, norte: Record<string, number>;
    const en = async (branch: number, id: number, usuario = 'dueno') =>
      Object.fromEntries((await api('GET', `/existencias?branch_id=${branch}&ubicacion_id=${id}`, undefined, usuario)).body.items.map((x: any) => [x.sku, x.cantidad]));
    beforeEach(async () => {
      for (const b of [10, 11]) await api('POST', '/ubicaciones/lote', { branch_id: b, zona: 'A', rack_desde: 1, rack_hasta: 1, niveles: 1, posiciones: 2 }, 'dueno');
      u = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=10')).body.map((x: any) => [x.codigo, x.id]));
      norte = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=11', undefined, 'dueno')).body.map((x: any) => [x.codigo, x.id]));
      await api('POST', '/bitacora', { branch_id: 10, persona: 'Ana', entradas: [{ variant_id: 'v-camisa', sku: 'CAM-001', nombre: 'Camisa lino', cantidad: 10, ubicacion_id: u['A-01-1-1'] }] }, 'bodega', { 'Idempotency-Key': `b-${++n}` });
    });

    it('al enviar se toma de la ubicación y al recibir se acomoda, una sola vez', async () => {
      const lineas = [{ variant_id: 'v-camisa', cantidad: 4, ubicacion_id: u['A-01-1-1'] }, { variant_id: 'v-pant', cantidad: 1 }];
      const t = await envia(lineas, 'bodega', 'con-ubi');
      expect(t.body).toMatchObject({ estado: 'EN_TRANSITO', piezas: 5, aviso: null });
      expect(await en(10, u['A-01-1-1'])).toEqual({ 'CAM-001': 6 });
      await envia(lineas, 'bodega', 'con-ubi'); // reintento: no descuenta otra vez
      expect(await en(10, u['A-01-1-1'])).toEqual({ 'CAM-001': 6 });

      const d = (await api('GET', `/traspasos/${t.body.id}`)).body;
      const camisa = d.lineas.find((l: any) => l.variant_id === 'v-camisa').id, pant = d.lineas.find((l: any) => l.variant_id === 'v-pant').id;
      const recibo = { lineas: [{ linea_id: camisa, cantidad_recibida: 3, ubicacion_id: norte['A-01-1-2'] }, { linea_id: pant, cantidad_recibida: 1 }] };
      const r = await api('POST', `/traspasos/${t.body.id}/recibir`, recibo, 'dueno');
      expect(r.body).toMatchObject({ estado: 'CON_DIFERENCIA', aviso: null });
      // Se acomoda lo que llegó (3), no lo enviado (4); el pantalón quedó sin ubicar.
      expect(await en(11, norte['A-01-1-2'])).toEqual({ 'CAM-001': 3 });
    });

    it('si la ubicación no alcanza, no se envía nada a Atlas ONE', async () => {
      const antes = hay(10);
      const r = await envia([{ variant_id: 'v-camisa', cantidad: 11, ubicacion_id: u['A-01-1-1'] }]);
      expect(r).toMatchObject({ status: 422, body: { detail: 'A-01-1-1 solo tiene 10 de Camisa lino.' } });
      expect((await envia([{ variant_id: 'v-pant', cantidad: 1, ubicacion_id: u['A-01-1-1'] }])).body.detail).toBe('A-01-1-1 no tiene ese producto.');
      expect((await envia([{ variant_id: 'v-camisa', cantidad: 1, ubicacion_id: norte['A-01-1-1'] }])).status).toBe(404); // ubicación de otra sucursal
      expect(hay(10)).toBe(antes);
      expect(atlas.estado.movimientos.filter((m: any) => m.tipo === 'TRASPASO')).toEqual([]);
    });

    it('al recibir, una ubicación ajena o inactiva se rechaza antes de tocar Atlas ONE', async () => {
      const t = (await envia([{ variant_id: 'v-camisa', cantidad: 2 }])).body;
      const linea = (await api('GET', `/traspasos/${t.id}`)).body.lineas[0].id;
      const r = await api('POST', `/traspasos/${t.id}/recibir`, { lineas: [{ linea_id: linea, cantidad_recibida: 2, ubicacion_id: u['A-01-1-1'] }] }, 'dueno');
      expect(r.status).toBe(404);
      expect((await api('GET', `/traspasos/${t.id}`)).body.estado).toBe('EN_TRANSITO');
    });
  });

});
