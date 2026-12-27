import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import { atlasFalso } from './atlas-falso.ts';

let app: ReturnType<typeof crearApp>;
let n = 0;

beforeEach(() => {
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlasFalso().fetch));
});

async function api(metodo: string, ruta: string, body?: unknown, clave?: string) {
  const res = await app.request(`/api${ruta}`, {
    method: metodo,
    headers: {
      Authorization: 'Bearer tok-bodega', 'X-Organization-ID': '1',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(metodo === 'POST' && body ? { 'Idempotency-Key': clave ?? `k${++n}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const apunte = (x: object, clave?: string) => api('POST', '/libreta', { branch_id: 10, sentido: 'ENTRADA', prenda: 'Tenis', cantidad: 1, ...x }, clave);

describe('libreta de bodega', () => {
  it('apunta entradas y salidas y las suma por prenda', async () => {
    expect((await apunte({ marca: 'Nike', cantidad: 12, persona: 'Proveedor Juan' })).status).toBe(201);
    await apunte({ prenda: 'Sudadera', marca: 'Prada', cantidad: 5 });
    await apunte({ sentido: 'SALIDA', marca: 'Nike', cantidad: 3, nota: 'Para tienda Roma' });
    const { body } = await api('GET', '/libreta?branch_id=10');
    expect(body.total_entradas).toBe(17);
    expect(body.total_salidas).toBe(3);
    expect(body.resumen).toEqual([
      { prenda: 'Sudadera', entradas: 5, salidas: 0 },
      { prenda: 'Tenis', entradas: 12, salidas: 3 },
    ]);
    expect(body.apuntes[0]).toMatchObject({ sentido: 'SALIDA', prenda: 'Tenis', marca: 'Nike', cantidad: 3, usuario: expect.any(String) });
    expect(body.marcas).toEqual(['Nike', 'Prada']);
    expect(body.personas).toEqual(['Proveedor Juan']);
  });

  it('iguala lo escrito a mano con lo ya usado y recuerda prendas nuevas', async () => {
    await apunte({ prenda: 'tenis', marca: 'nike' });
    await apunte({ prenda: '  chaleco ', marca: 'NIKE' });
    const { body } = await api('GET', '/libreta?branch_id=10');
    expect(body.apuntes.map((a: any) => [a.prenda, a.marca])).toEqual([['Chaleco', 'Nike'], ['Tenis', 'Nike']]);
    expect(body.prendas.at(-1)).toBe('Chaleco');
    expect(body.frecuentes).toEqual(['Chaleco', 'Tenis']);
    expect(body.marcas).toEqual(['Nike']);
  });

  it('acepta una descripción libre y la ofrece primero la más usada', async () => {
    await apunte({ prenda: 'tenis air force blancos', cantidad: 6 });
    await apunte({ prenda: 'Tenis Air Force blancos', sentido: 'SALIDA', cantidad: 2 });
    await apunte({ prenda: 'Sudadera con gorro gris' });
    const { body } = await api('GET', '/libreta?branch_id=10');
    expect(body.frecuentes).toEqual(['Tenis air force blancos', 'Sudadera con gorro gris']);
    expect(body.resumen).toContainEqual({ prenda: 'Tenis air force blancos', entradas: 6, salidas: 2 });
  });

  it('no duplica si se reenvía con la misma clave', async () => {
    const a = await apunte({ cantidad: 4 }, 'igual');
    const b = await apunte({ cantidad: 4 }, 'igual');
    expect(b.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
    expect((await api('GET', '/libreta?branch_id=10')).body.total_entradas).toBe(4);
  });

  it('un apunte anulado queda a la vista pero no suma', async () => {
    const a = await apunte({ cantidad: 9 });
    await apunte({ cantidad: 2 });
    const r = await api('POST', `/libreta/${a.body.id}/anular`);
    expect(r.body.anulado_por).toBeTruthy();
    const { body } = await api('GET', '/libreta?branch_id=10');
    expect(body.total_entradas).toBe(2);
    expect(body.apuntes).toHaveLength(2);
  });

  it('rechaza cantidades inválidas y sucursales ajenas', async () => {
    expect((await apunte({ cantidad: 0 })).status).toBe(422);
    expect((await apunte({ cantidad: 1.5 })).status).toBe(422);
    expect((await apunte({ branch_id: 999 })).status).toBe(404);
    expect((await api('POST', '/libreta/123/anular')).status).toBe(404);
  });
});
