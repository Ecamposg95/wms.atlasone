import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import { atlasFalso } from './atlas-falso.ts';

let app: ReturnType<typeof crearApp>;
beforeEach(() => {
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlasFalso().fetch));
});
const como = (usuario: string) => ({ Authorization: `Bearer tok-${usuario}`, 'X-Organization-ID': '1', 'Content-Type': 'application/json' });
async function api(metodo: string, ruta: string, body?: unknown, headers = como('bodega')) {
  const r = await app.request(`/api${ruta}`, { method: metodo, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
}
const estante = (codigo: string, x = 0) => ({ tipo: 'estante', codigo, x, y: 0, w: 8, h: 30 });

describe('croquis de la bodega', () => {
  it('empieza vacío, se guarda y se vuelve a leer', async () => {
    expect((await api('GET', '/plano?branch_id=10')).body).toMatchObject({ plantas: [], updated_at: null });
    const plantas = [
      { codigo: 'p01', nombre: 'Primer piso', elementos: [estante('e01'), estante('E02', 10), { tipo: 'escalera', codigo: 'Escalera', x: 40, y: 0, w: 15, h: 9 }] },
      { codigo: 'PB', nombre: 'Planta baja', elementos: [estante('E08')] },
    ];
    const r = await api('PUT', '/plano', { branch_id: 10, plantas });
    expect(r.status).toBe(200);
    expect(r.body.plantas[0]).toMatchObject({ codigo: 'P01', elementos: [{ codigo: 'E01' }, { codigo: 'E02' }, { codigo: 'Escalera' }] });
    expect(r.body.actualizado_por).toBeTruthy();
    // Reemplaza el anterior.
    await api('PUT', '/plano', { branch_id: 10, plantas: [plantas[1]] });
    expect((await api('GET', '/plano?branch_id=10')).body.plantas).toHaveLength(1);
  });
  it('rechaza estantes o plantas repetidos, medidas fuera de rango y sucursal ajena', async () => {
    const p = (elementos: unknown[]) => ({ branch_id: 10, plantas: [{ codigo: 'P01', nombre: 'Primer piso', elementos }] });
    expect((await api('PUT', '/plano', p([estante('E01'), estante('e01', 10)]))).status).toBe(422);
    expect((await api('PUT', '/plano', p([{ ...estante('E01'), w: 0 }]))).status).toBe(422);
    expect((await api('PUT', '/plano', p([estante('E-01')]))).status).toBe(422);
    const dos = { branch_id: 10, plantas: [{ codigo: 'P01', nombre: 'A', elementos: [] }, { codigo: 'p01', nombre: 'B', elementos: [] }] };
    expect((await api('PUT', '/plano', dos)).status).toBe(422);
    expect((await api('GET', '/plano?branch_id=999')).status).toBe(404);
    expect((await api('PUT', '/plano', { ...p([]), branch_id: 999 })).status).toBe(404);
  });
});
