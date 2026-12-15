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
const atlasTiene = (v: string) => atlas.estado.existencia.get(`10:${v}`);
const linea = (p: any, v: string) => p.lineas.find((l: any) => l.variant_id === v);

/** Conteo aplicado: en A-01-1-1 hay 8 camisas (faltan 2) y en A-01-1-2 hay 5 pantalones (sobra 1). */
async function conteoAplicado() {
  const c = (await api('POST', '/conteos', { branch_id: 10, zona: 'A', rack: '01' })).body;
  await api('PUT', `/conteos/${c.id}/ubicaciones/${u['A-01-1-1']}`, { lineas: [camisa(8)] });
  await api('PUT', `/conteos/${c.id}/ubicaciones/${u['A-01-1-2']}`, { lineas: [pant(5)] });
  await api('POST', `/conteos/${c.id}/cerrar`);
  expect((await api('POST', `/conteos/${c.id}/aplicar`)).body.estado).toBe('APLICADO');
  return c.id as number;
}

beforeEach(async () => {
  atlas = atlasFalso();
  db = abrirDb(':memory:');
  app = crearApp(db, new AtlasClient('http://atlas', atlas.fetch));
  await api('POST', '/ubicaciones/lote', { branch_id: 10, zona: 'A', rack_desde: 1, rack_hasta: 2, niveles: 1, posiciones: 2 });
  u = Object.fromEntries((await api('GET', '/ubicaciones?branch_id=10')).body.map((x: any) => [x.codigo, x.id]));
  await entra(camisa(10), 'A-01-1-1');
  await entra(pant(4), 'A-01-1-2');
  expect([atlasTiene('v-camisa'), atlasTiene('v-pant')]).toEqual([10, 4]);
});

describe('ajuste de Atlas ONE desde un conteo', () => {
  it('solo administración o dueño, y solo con el conteo aplicado', async () => {
    const c = (await api('POST', '/conteos', { branch_id: 10, zona: 'A', rack: '01' })).body;
    expect((await api('GET', `/conteos/${c.id}/ajuste-atlas`, undefined, 'dueno')).status).toBe(409);
    await api('POST', `/conteos/${c.id}/cancelar`);
    const id = await conteoAplicado();
    for (const quien of ['bodega', 'gerente']) {
      expect((await api('GET', `/conteos/${id}/ajuste-atlas`, undefined, quien)).status).toBe(403);
      expect((await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-camisa'] }, quien)).status).toBe(403);
      expect((await api('POST', `/conteos/${id}/ajuste-atlas/verificar`, { variant_id: 'v-camisa' }, quien)).status).toBe(403);
    }
    expect([atlasTiene('v-camisa'), atlas.estado.kardex.length]).toEqual([10, 0]);
  });

  it('propone lo que encontró el conteo y lo manda una sola vez', async () => {
    const id = await conteoAplicado();
    const p = (await api('GET', `/conteos/${id}/ajuste-atlas`, undefined, 'dueno')).body;
    expect(p.lineas.map((l: any) => [l.sku, l.conteo, l.atlas, l.wms, l.propuesto, l.estado])).toEqual([
      ['CAM-001', -2, 10, 8, -2, 'PROPUESTO'],
      ['PAN-002', 1, 4, 5, 1, 'PROPUESTO'],
    ]);

    const r = (await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-camisa'] }, 'dueno')).body;
    expect(r.errores).toEqual([]);
    expect(linea(r, 'v-camisa')).toMatchObject({ estado: 'HECHO', atlas: 8, hecho: { cantidad: -2, atlas_despues: 8, usuario: 'dueno' } });
    expect(linea(r, 'v-pant').estado).toBe('PROPUESTO');
    expect(atlasTiene('v-camisa')).toBe(8);
    expect(atlas.estado.kardex[0]).toMatchObject({ branch_id: 10, variant_id: 'v-camisa', qty_change: '-2', movement_type: 'ADJUSTMENT_OUT' });
    expect(atlas.estado.kardex[0].reference).toMatch(/^Conteo WMS CNT-000001 [0-9a-f]{8}$/);

    // Repetirlo, incluso los dos productos juntos, no vuelve a tocar la camisa.
    const otra = (await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-camisa', 'v-pant', 'v-pant'] }, 'dueno')).body;
    expect(otra.errores).toEqual([{ variant_id: 'v-camisa', detalle: 'Ese producto ya se ajustó o está por verificar.' }]);
    expect([atlasTiene('v-camisa'), atlasTiene('v-pant'), atlas.estado.kardex.length]).toEqual([8, 5, 2]);
    // Las ubicaciones del WMS no cambian con el ajuste.
    const conc = (await api('GET', '/conciliacion?branch_id=10')).body;
    expect(conc.resumen.con_diferencia).toBe(0);
    expect((await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-otro'] }, 'dueno')).status).toBe(422);
  });

  it('no descuenta dos veces lo que una venta ya explicó, ni pasa de la diferencia vigente', async () => {
    // Atlas ONE ya vendió 2 camisas (el WMS aún no lo sabe) y 1 camisa más después del conteo.
    atlas.estado.existencia.set('10:v-camisa', 8);
    const id = await conteoAplicado();
    let p = (await api('GET', `/conteos/${id}/ajuste-atlas`, undefined, 'dueno')).body;
    expect(linea(p, 'v-camisa')).toMatchObject({ propuesto: 0, estado: 'NADA', motivo: 'Atlas ONE ya coincide con el WMS.' });
    const r = (await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-camisa'] }, 'dueno')).body;
    expect(r.errores).toHaveLength(1);
    expect([atlasTiene('v-camisa'), atlas.estado.kardex.length]).toEqual([8, 0]);

    // El conteo halló 2 de menos pero hoy solo falta 1 por explicar: se propone 1.
    atlas.estado.existencia.set('10:v-camisa', 9);
    p = (await api('GET', `/conteos/${id}/ajuste-atlas`, undefined, 'dueno')).body;
    expect(linea(p, 'v-camisa')).toMatchObject({ propuesto: -1, estado: 'PROPUESTO' });
    // Diferencia en sentido contrario: no se propone nada.
    atlas.estado.existencia.set('10:v-camisa', 6);
    p = (await api('GET', `/conteos/${id}/ajuste-atlas`, undefined, 'dueno')).body;
    expect(linea(p, 'v-camisa')).toMatchObject({ propuesto: 0, estado: 'NADA' });
    expect(linea(p, 'v-camisa').motivo).toMatch(/sentido contrario/);
  });

  it('si Atlas ONE lo rechaza queda libre para reintentar', async () => {
    const id = await conteoAplicado();
    // El gerente no puede en el WMS; se simula el rechazo de Atlas con un producto que allá no existe.
    db.prepare("UPDATE conteo_lineas SET variant_id = 'v-fantasma' WHERE variant_id = 'v-pant'").run();
    db.prepare("UPDATE existencias_ubicacion SET variant_id = 'v-fantasma' WHERE variant_id = 'v-pant'").run();
    const r = (await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-fantasma'] }, 'dueno')).body;
    expect(r.errores).toEqual([{ variant_id: 'v-fantasma', detalle: 'Atlas ONE: Producto no encontrado' }]);
    expect(linea(r, 'v-fantasma').estado).toBe('PROPUESTO');
    expect(db.prepare('SELECT COUNT(*) AS n FROM conteo_ajustes_atlas').get()).toEqual({ n: 0 });
  });

  it('respuesta perdida: queda por verificar y el kardex decide, sin reenviar a ciegas', async () => {
    const id = await conteoAplicado();
    const viejo = () => db.prepare("UPDATE conteo_ajustes_atlas SET created_at = '2020-01-01T00:00:00.000Z' WHERE estado = 'ENVIANDO'").run();

    // 1) Atlas ONE ajustó pero la respuesta se cortó.
    atlas.estado.ajustarYFallar = 1;
    let r = (await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-camisa'] }, 'dueno')).body;
    expect(r.errores[0].detalle).toMatch(/No se supo si Atlas ONE lo aplicó/);
    expect(linea(r, 'v-camisa')).toMatchObject({ estado: 'POR_VERIFICAR', propuesto: 0 });
    expect(atlasTiene('v-camisa')).toBe(8);
    // No se reenvía, y recién hecho todavía no se verifica.
    await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-camisa'] }, 'dueno');
    expect(atlas.estado.kardex).toHaveLength(1);
    expect((await api('POST', `/conteos/${id}/ajuste-atlas/verificar`, { variant_id: 'v-camisa' }, 'dueno')).status).toBe(409);
    viejo();
    r = (await api('POST', `/conteos/${id}/ajuste-atlas/verificar`, { variant_id: 'v-camisa' }, 'dueno')).body;
    expect(r.aplicado).toBe(true);
    expect(linea(r, 'v-camisa')).toMatchObject({ estado: 'HECHO', hecho: { cantidad: -2, atlas_despues: 8 } });

    // 2) Atlas ONE falló sin ajustar: al verificar queda libre y se puede mandar de nuevo.
    atlas.estado.fallarAjuste = 1;
    r = (await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-pant'] }, 'dueno')).body;
    expect(linea(r, 'v-pant').estado).toBe('POR_VERIFICAR');
    expect(atlasTiene('v-pant')).toBe(4);
    viejo();
    r = (await api('POST', `/conteos/${id}/ajuste-atlas/verificar`, { variant_id: 'v-pant' }, 'dueno')).body;
    expect(r.aplicado).toBe(false);
    expect(linea(r, 'v-pant')).toMatchObject({ estado: 'PROPUESTO', propuesto: 1 });
    r = (await api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-pant'] }, 'dueno')).body;
    expect(linea(r, 'v-pant').estado).toBe('HECHO');
    expect([atlasTiene('v-pant'), atlas.estado.kardex.length]).toEqual([5, 2]);
    expect((await api('POST', `/conteos/${id}/ajuste-atlas/verificar`, { variant_id: 'v-pant' }, 'dueno')).status).toBe(409);
  });

  it('dos envíos a la vez ajustan una sola vez', async () => {
    const id = await conteoAplicado();
    const [a, b] = await Promise.all([
      api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-camisa'] }, 'dueno'),
      api('POST', `/conteos/${id}/ajuste-atlas`, { variantes: ['v-camisa'] }, 'dueno'),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([atlasTiene('v-camisa'), atlas.estado.kardex.length]).toEqual([8, 1]);
  });
});
