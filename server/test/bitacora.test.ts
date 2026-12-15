import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import { atlasFalso } from './atlas-falso.ts';

let atlas: ReturnType<typeof atlasFalso>;
let app: ReturnType<typeof crearApp>;
let u: Record<string, number>;
let n = 0;

const como = (usuario: string) => ({ Authorization: `Bearer tok-${usuario}`, 'X-Organization-ID': '1' });

async function api(metodo: string, ruta: string, body?: unknown, usuario = 'bodega', extra: Record<string, string> = {}) {
  const res = await app.request(`/api${ruta}`, {
    method: metodo,
    headers: { ...como(usuario), ...extra, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}

const camisa = (cantidad: number, ubicacion?: string) => ({
  variant_id: 'v-camisa', sku: 'CAM-001', nombre: 'Camisa lino', cantidad, ...(ubicacion ? { ubicacion_id: u[ubicacion] } : {}),
});
const tarjeta = (t: Record<string, unknown>, usuario = 'bodega', clave = `k-${++n}`) =>
  api('POST', '/bitacora', { branch_id: 10, persona: 'Ana', ...t }, usuario, { 'Idempotency-Key': clave });
const dia = async (usuario = 'bodega') => (await api('GET', '/bitacora?branch_id=10', undefined, usuario)).body;
const enAtlas = () => atlas.estado.existencia.get('10:v-camisa') ?? 0;
const enUbicacion = async (codigo: string) =>
  (await api('GET', `/existencias?branch_id=10&ubicacion_id=${u[codigo]}`)).body.items.reduce((s: number, i: any) => s + i.cantidad, 0);

beforeEach(async () => {
  atlas = atlasFalso();
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlas.fetch));
  await api('POST', '/ubicaciones/lote', { branch_id: 10, zona: 'A', rack_desde: 1, rack_hasta: 1, niveles: 2, posiciones: 1 });
  u = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=10')).body.map((x: any) => [x.codigo, x.id]));
});

describe('bitácora de bodega', () => {
  it('una entrada suma en Atlas ONE con la persona y acomoda en la ubicación', async () => {
    const r = await tarjeta({ entradas: [camisa(5, 'A-01-1-1'), camisa(2)] });
    expect(r.status).toBe(201);
    expect(r.body).toHaveLength(1);
    expect(r.body[0]).toMatchObject({ folio: 'BIT-000001', lado: 'ENTRADA', estado: 'APLICADA', persona: 'Ana', piezas: 7 });
    expect(enAtlas()).toBe(7);
    expect(await enUbicacion('A-01-1-1')).toBe(5); // el renglón sin ubicación solo cuenta en Atlas ONE
    const mov = atlas.estado.movimientos[0];
    expect(mov).toMatchObject({ tipo: 'ENTRADA_PROVEEDOR', proveedor: 'Ana', estado: 'APLICADA' });
    expect(mov.lineas).toEqual([{ variant_id: 'v-camisa', cantidad: '7.00' }]);
    expect(mov.notas).toBe('WMS BIT-000001 · Bitácora de Ana');
  });

  it('la salida de un bodeguero queda por autorizar y no descuenta', async () => {
    await tarjeta({ entradas: [camisa(10, 'A-01-1-1')] });
    const r = await tarjeta({ salidas: [camisa(3, 'A-01-1-1')], motivo: 'Para piso' });
    expect(r.body[0]).toMatchObject({ lado: 'SALIDA', estado: 'POR_AUTORIZAR', tipo_salida: 'USO_INTERNO' });
    expect(atlas.estado.movimientos[1]).toMatchObject({ tipo: 'USO_INTERNO', estado: 'PENDIENTE', motivo: 'Salida a Ana · Para piso' });
    expect(enAtlas()).toBe(10);
    expect(await enUbicacion('A-01-1-1')).toBe(10);
    const d = await dia();
    expect(d.por_autorizar).toHaveLength(1);
    expect(d.tarjetas[0]).toMatchObject({ persona: 'Ana', total_entradas: 10, total_salidas: 3 });
  });

  it('gerente o dueño la autorizan desde el WMS y entonces descuenta en los dos lados', async () => {
    await tarjeta({ entradas: [camisa(10, 'A-01-1-1')] });
    const id = (await tarjeta({ salidas: [camisa(3, 'A-01-1-1')] })).body[0].id;
    expect((await api('POST', `/bitacora/${id}/autorizar`)).status).toBe(403); // el bodeguero no puede
    const r = await api('POST', `/bitacora/${id}/autorizar`, undefined, 'gerente');
    expect(r.body).toMatchObject({ estado: 'APLICADA', autorizo: 'gerente' });
    expect(enAtlas()).toBe(7);
    expect(await enUbicacion('A-01-1-1')).toBe(7);
    expect((await api('POST', `/bitacora/${id}/autorizar`, undefined, 'gerente')).status).toBe(409);
    expect(enAtlas()).toBe(7);
  });

  it('el dueño captura y su salida se aplica de una vez; el gerente no autoriza la suya', async () => {
    await tarjeta({ entradas: [camisa(10)] });
    const delDueno = await tarjeta({ salidas: [camisa(4)] }, 'dueno');
    expect(delDueno.body[0]).toMatchObject({ estado: 'APLICADA', autorizo: 'dueno' });
    expect(enAtlas()).toBe(6);
    const delGerente = await tarjeta({ salidas: [camisa(1)] }, 'gerente');
    expect(delGerente.body[0].estado).toBe('POR_AUTORIZAR');
    expect(enAtlas()).toBe(6);
  });

  it('si la autorizan en Atlas ONE, el WMS se pone al día al consultar', async () => {
    await tarjeta({ entradas: [camisa(10, 'A-01-1-1')] });
    await tarjeta({ salidas: [camisa(3, 'A-01-1-1')] });
    const res = await atlas.fetch('http://atlas/api/bodegas/movimientos/2/aprobar', { method: 'POST', headers: como('dueno') });
    expect(res.status).toBe(200);
    expect(await enUbicacion('A-01-1-1')).toBe(10); // todavía no lo sabe
    const d = await dia();
    expect(d.por_autorizar).toHaveLength(0);
    expect(d.tarjetas[0].documentos[1].estado).toBe('APLICADA');
    expect(await enUbicacion('A-01-1-1')).toBe(7);
    await dia();
    expect(await enUbicacion('A-01-1-1')).toBe(7); // no descuenta dos veces
  });

  it('rechazar libera el apartado y no mueve nada', async () => {
    await tarjeta({ entradas: [camisa(10, 'A-01-1-1')] });
    const id = (await tarjeta({ salidas: [camisa(3, 'A-01-1-1')] })).body[0].id;
    expect((await api('POST', `/bitacora/${id}/rechazar`, { nota: '' }, 'gerente')).status).toBe(422);
    const r = await api('POST', `/bitacora/${id}/rechazar`, { nota: 'No procede' }, 'gerente');
    expect(r.body.estado).toBe('RECHAZADA');
    expect(enAtlas()).toBe(10);
    expect(await enUbicacion('A-01-1-1')).toBe(10);
    expect((await dia()).tarjetas[0].total_salidas).toBe(0);
  });

  it('una tarjeta con los dos lados crea dos documentos y repetirla no duplica', async () => {
    await tarjeta({ entradas: [camisa(10)] });
    const t = { entradas: [camisa(2)], salidas: [camisa(1)] };
    const a = await tarjeta(t, 'dueno', 'misma');
    const b = await tarjeta(t, 'dueno', 'misma');
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(a.body.map((d: any) => d.lado)).toEqual(['ENTRADA', 'SALIDA']);
    expect(b.body.map((d: any) => d.id)).toEqual(a.body.map((d: any) => d.id));
    expect(enAtlas()).toBe(11);
    expect(atlas.estado.movimientos).toHaveLength(3);
  });

  it('una salida sin existencia queda en error con el motivo de Atlas ONE y se puede descartar', async () => {
    const r = await tarjeta({ salidas: [camisa(3)] });
    expect(r.body[0].estado).toBe('ERROR');
    expect(r.body[0].error).toMatch(/No hay suficientes piezas/);
    const d = await api('POST', `/bitacora/${r.body[0].id}/descartar`);
    expect(d.body.estado).toBe('CANCELADA');
    expect(atlas.estado.movimientos[0].estado).toBe('CANCELADA');
    expect((await dia()).tarjetas).toHaveLength(0);
  });

  it('reintentar una entrada que Atlas ONE aplicó pero cuya respuesta se cortó no suma doble', async () => {
    atlas.estado.aplicarYFallar = 1;
    const r = await tarjeta({ entradas: [camisa(5, 'A-01-1-1')] });
    expect(r.body[0].estado).toBe('ERROR');
    expect(enAtlas()).toBe(5);
    expect(await enUbicacion('A-01-1-1')).toBe(0);
    const again = await api('POST', `/bitacora/${r.body[0].id}/reintentar`);
    expect(again.body.estado).toBe('APLICADA');
    expect(enAtlas()).toBe(5);
    expect(await enUbicacion('A-01-1-1')).toBe(5);
  });

  it('valida persona, renglones y que la ubicación tenga lo que se saca', async () => {
    expect((await tarjeta({ persona: ' ', entradas: [camisa(1)] })).status).toBe(422);
    expect((await tarjeta({})).status).toBe(422);
    await tarjeta({ entradas: [camisa(2, 'A-01-1-1')] });
    const r = await tarjeta({ salidas: [camisa(3, 'A-01-1-1')] });
    expect(r.status).toBe(422);
    expect(r.body.detail).toMatch(/A-01-1-1 solo tiene 2/);
    expect(atlas.estado.movimientos).toHaveLength(1);
  });

  it('un documento abierto con ubicación bloquea conciliar ese producto', async () => {
    await tarjeta({ entradas: [camisa(10, 'A-01-1-1')] });
    await tarjeta({ salidas: [camisa(3, 'A-01-1-1')] });
    const c = (await api('GET', '/conciliacion?branch_id=10')).body;
    expect(c.items[0].pendientes).toEqual(['BIT-000002']);
    const baja = await api('POST', '/conciliacion/baja', { branch_id: 10, variant_id: 'v-camisa', ubicacion_id: u['A-01-1-1'], cantidad: 1 });
    expect(baja.status).toBe(409);
  });

  it('el personal lo trae un dueño y después cualquiera elige de la lista', async () => {
    // Antes de que entre un dueño no hay directorio, y un bodeguero no lo puede traer.
    expect((await dia()).personal).toEqual([]);
    expect((await api('POST', '/personal/actualizar')).status).toBe(403);
    const delDueno = await dia('dueno'); // al consultar, el dueño lo pone al día
    expect(delDueno.puede_actualizar_personal).toBe(true);
    expect(delDueno.personal.map((p: any) => p.nombre)).toEqual(['Beto Bodega', 'Carla Caja', 'dueno', 'Gloria Gerente']);
    const d = await dia();
    expect(d.puede_actualizar_personal).toBe(false);
    const carla = d.personal.find((p: any) => p.nombre === 'Carla Caja');
    expect(carla).toMatchObject({ rol: 'CAJERO', branch_id: 10 });

    const r = await tarjeta({ persona: '', persona_id: carla.id, entradas: [camisa(2)] });
    expect(r.body[0]).toMatchObject({ persona: 'Carla Caja', estado: 'APLICADA' });
    expect(atlas.estado.movimientos[0].proveedor).toBe('Carla Caja');
    expect((await tarjeta({ persona: '', persona_id: 999, entradas: [camisa(1)] })).status).toBe(422);
    expect((await tarjeta({ persona: '', entradas: [camisa(1)] })).status).toBe(422);

    // Otra persona, escrita a mano, sigue funcionando y se recuerda aparte.
    await tarjeta({ persona: 'Chofer Paquetería', entradas: [camisa(1)] });
    expect((await dia()).personas).toEqual(['Chofer Paquetería']);

    // Una baja en Atlas ONE deja de ofrecerse, pero la tarjeta vieja conserva el nombre.
    atlas.estado.bajas.push('cajera');
    const lista = (await api('POST', '/personal/actualizar', undefined, 'dueno')).body;
    expect(lista.personas.map((p: any) => p.nombre)).not.toContain('Carla Caja');
    expect((await dia()).tarjetas.map((t: any) => t.persona)).toContain('Carla Caja');
  });

  it('el inventario muestra existencia, apartado, disponible y ubicaciones', async () => {
    await tarjeta({ entradas: [camisa(10, 'A-01-1-1')] });
    await tarjeta({ salidas: [camisa(3, 'A-01-1-1')] }); // por autorizar: aparta 3
    const inv = (await api('GET', '/inventario?branch_id=10')).body;
    expect(inv.total).toBe(1);
    expect(inv.items[0]).toMatchObject({
      sku: 'CAM-001', existencia: 10, apartado: 3, disponible: 7, ubicaciones: [{ ubicacion: 'A-01-1-1', cantidad: 10 }],
    });
    const todo = (await api('GET', '/inventario?branch_id=10&todas=1')).body;
    expect(todo.items.map((i: any) => i.sku)).toEqual(['CAM-001', 'PAN-002']);
    expect((await api('GET', '/inventario?branch_id=10&q=pant&todas=1')).body.items).toHaveLength(1);
    expect((await api('GET', '/inventario?branch_id=11')).status).toBe(404);
  });

  it('otra sucursal u otro rol no entran', async () => {
    expect((await api('GET', '/bitacora?branch_id=11')).status).toBe(404);
    expect((await api('GET', '/bitacora?branch_id=10', undefined, 'cajera')).status).toBe(403);
  });
});
