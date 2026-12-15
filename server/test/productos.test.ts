import { beforeEach, describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import { atlasFalso } from './atlas-falso.ts';

let atlas: ReturnType<typeof atlasFalso>;
let app: ReturnType<typeof crearApp>;

async function api(metodo: string, ruta: string, body?: unknown, usuario = 'dueno') {
  const res = await app.request(`/api${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer tok-${usuario}`, 'X-Organization-ID': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}
const playera = { branch_id: 10, nombre: 'Playera básica', sku: 'PLA-001', color: 'Negro', talla: 'M', precio: 199.5, costo: 80, departamento_id: 'd-ropa', marca_id: 'm-atlas' };
const PAPEL = { ancho_mm: 51, alto_mm: 25, dpi: 203, medio: 'gap', dx: 0, dy: 0, tono: null, velocidad: null };

beforeEach(() => {
  atlas = atlasFalso();
  app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlas.fetch));
});

describe('catálogo de productos', () => {
  it('lista, busca y lee con la forma del WMS', async () => {
    const r = (await api('GET', '/productos?branch_id=10')).body;
    expect(r.total).toBe(2);
    expect(r.items[0]).toMatchObject({ id: 'p-camisa', nombre: 'Camisa lino', departamento: 'Ropa', activo: true });
    expect(r.items[0].variantes[0]).toMatchObject({ id: 'v-camisa', sku: 'CAM-001', barcode: '7501000000011', precio: 450, costo: 200, existencia: 0 });
    expect((await api('GET', '/productos?branch_id=10&q=pan-002')).body.items.map((p: any) => p.nombre)).toEqual(['Pantalón']);
    expect((await api('GET', '/productos?branch_id=10&q=7501000000011')).body.total).toBe(1);
    expect((await api('GET', '/productos/p-pant')).body.nombre).toBe('Pantalón');
    expect((await api('GET', '/productos/p-nada')).status).toBe(404);
    expect((await api('GET', '/productos/catalogos')).body).toEqual({
      departamentos: [{ id: 'd-acc', nombre: 'Accesorios' }, { id: 'd-ropa', nombre: 'Ropa' }],
      marcas: [{ id: 'm-atlas', nombre: 'Atlas' }],
    });
    expect((await api('GET', '/productos/sku-sugerido?nombre=Playera&color=Negro&talla=M')).body).toEqual({ sku: 'PLA-NEG-M', available: true });
  });

  it('alta con tallas, sin existencia inicial; el producto queda disponible para Recepción', async () => {
    const r = await api('POST', '/productos', { ...playera, variantes: [{ color: 'Negro', talla: 'G' }, { color: 'Blanco', talla: 'M', sku: 'PLA-001-BM', precio: 210 }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ nombre: 'Playera básica', departamento: 'Ropa', marca: 'Atlas' });
    expect(r.body.variantes.map((v: any) => [v.sku, v.color, v.talla, v.precio, v.costo, v.existencia])).toEqual([
      ['PLA-001', 'Negro', 'M', 199.5, 80, 0],
      ['PLA-001-2', 'Negro', 'G', 199.5, 80, 0],
      ['PLA-001-BM', 'Blanco', 'M', 210, 80, 0],
    ]);
    // Atlas ONE le asignó código de barras a cada talla.
    expect(r.body.variantes.every((v: any) => v.barcode)).toBe(true);
    // Repetir el alta no duplica: el SKU es único.
    const otra = await api('POST', '/productos', playera);
    expect([otra.status, otra.body.detail]).toEqual([409, "Atlas ONE: El SKU 'PLA-001' ya existe en esta organización."]);
    // El bodeguero ya lo encuentra para recibirlo.
    const cat = (await api('GET', '/catalogo?branch_id=10&q=PLA-001-BM', undefined, 'bodega')).body;
    expect(cat[0]).toMatchObject({ sku: 'PLA-001-BM' });
  });

  it('valida antes de llamar a Atlas ONE y respeta sus rechazos', async () => {
    expect((await api('POST', '/productos', { ...playera, precio: 0 })).status).toBe(422);
    expect((await api('POST', '/productos', { ...playera, nombre: ' ' })).status).toBe(422);
    expect((await api('POST', '/productos', { ...playera, branch_id: 99 })).status).toBe(404);
  });

  it('edita el producto sin tocar sus variantes, y cada variante por separado', async () => {
    const p = (await api('POST', '/productos', { ...playera, variantes: [{ color: 'Negro', talla: 'G' }] })).body;
    const e = (await api('PUT', `/productos/${p.id}`, { nombre: 'Playera premium', departamento_id: 'd-acc', modelo: 'Slim' })).body;
    expect(e).toMatchObject({ nombre: 'Playera premium', departamento: 'Accesorios', modelo: 'Slim' });
    expect(e.variantes).toHaveLength(2);

    const v = (await api('PUT', `/productos/variantes/${p.variantes[1].id}`, { sku: 'PLA-G', precio: 250, barcode: '7509999999999' })).body;
    expect(v.variantes[1]).toMatchObject({ sku: 'PLA-G', precio: 250, barcode: '7509999999999', talla: 'G' });
    expect((await api('PUT', `/productos/variantes/${p.variantes[1].id}`, { sku: 'PLA-001' })).status).toBe(409);

    const mas = await api('POST', `/productos/${p.id}/variantes`, { variantes: [{ color: 'Negro', talla: 'XG' }] });
    expect([mas.status, mas.body.variantes.length]).toEqual([201, 3]);
  });

  it('retira una talla sin existencia y archiva el producto', async () => {
    const p = (await api('POST', '/productos', { ...playera, variantes: [{ color: 'Negro', talla: 'G' }] })).body;
    atlas.estado.existencia.set(`10:${p.variantes[1].id}`, 3);
    const con = await api('DELETE', `/productos/variantes/${p.variantes[1].id}`);
    expect([con.status, con.body.detail]).toEqual([409, 'Atlas ONE: La variante tiene existencia; ajústala a cero antes de retirarla.']);
    atlas.estado.existencia.set(`10:${p.variantes[1].id}`, 0);
    expect((await api('DELETE', `/productos/variantes/${p.variantes[1].id}`)).body).toEqual({ ok: true });
    expect((await api('GET', `/productos/${p.id}`)).body.variantes).toHaveLength(1);

    expect((await api('DELETE', `/productos/${p.id}`)).body).toEqual({ ok: true });
    expect((await api('GET', '/productos?branch_id=10&q=Playera')).body.total).toBe(0);
    expect((await api('GET', '/productos?branch_id=10&q=Playera&inactivos=1')).body.items[0].activo).toBe(false);
  });

  it('los permisos son los de Atlas ONE: gerente sí (sin ver costos), bodeguero no', async () => {
    const g = await api('POST', '/productos', playera, 'gerente');
    expect(g.status).toBe(201);
    expect(g.body.variantes[0].costo).toBeNull();
    for (const [m, ruta, body] of [
      ['GET', '/productos?branch_id=10'], ['GET', '/productos/catalogos'], ['POST', '/productos', { ...playera, sku: 'X-1' }],
      ['PUT', `/productos/${g.body.id}`, { nombre: 'Otro' }], ['DELETE', `/productos/${g.body.id}`],
      ['POST', '/etiquetas/atlas', { items: [{ variant_id: 'v-camisa', copias: 1 }], papel: PAPEL }],
    ] as [string, string, unknown?][]) {
      const r = await api(m, ruta, body, 'bodega');
      expect([ruta, r.status, r.body.detail]).toEqual([ruta, 403, 'Atlas ONE: Tu usuario solo tiene acceso a Bodega.']);
    }
    expect((await api('GET', `/productos/${g.body.id}`)).body.nombre).toBe('Playera básica');
  });

  it('etiquetas con el diseño de Atlas ONE: ZPL del lote, omitidas y vista previa', async () => {
    const r = (await api('POST', '/etiquetas/atlas', { items: [{ variant_id: 'v-camisa', copias: 3 }, { variant_id: 'v-pant', copias: 2 }, { variant_id: 'v-nada', copias: 1 }], papel: PAPEL })).body;
    expect(r.etiquetas).toBe(3);
    expect(r.omitidas).toEqual([{ variant_id: 'v-pant', sku: 'PAN-002', motivo: 'Sin código de barras' }, { variant_id: 'v-nada', sku: '', motivo: 'No está en tu catálogo' }]);
    const zpl = Buffer.from(r.content_base64, 'base64').toString();
    expect(zpl).toContain('Camisa lino');
    expect(zpl).toContain('$450.00');
    expect(zpl).toContain('^PQ3');
    const v = (await api('POST', '/etiquetas/atlas/vista', { variant_id: 'v-camisa', papel: PAPEL }, 'gerente')).body;
    expect([v.width, v.height, v.elements.length]).toEqual([408, 200, 5]);
    expect((await api('POST', '/etiquetas/atlas', { items: [], papel: PAPEL })).status).toBe(422);
  });
});

import { partirNombre } from '../src/existencias.ts';
describe('nombre de venta de Atlas ONE', () => {
  it('separa marca y prenda', () => {
    expect(partirNombre('Levis · Pantalón 501 · Azul, Talla 32', '32', 'Azul')).toEqual({ marca: 'Levis', producto: 'Pantalón 501' });
    expect(partirNombre('Levis · Pantalón 501', null, null)).toEqual({ marca: 'Levis', producto: 'Pantalón 501' });
    expect(partirNombre('Pantalón 501 · Talla 32', '32', null)).toEqual({ marca: null, producto: 'Pantalón 501' });
    expect(partirNombre('Playera (Rojo / M)', 'M', 'Rojo')).toEqual({ marca: null, producto: 'Playera' });
    expect(partirNombre('Playera', null, null)).toEqual({ marca: null, producto: 'Playera' });
  });
});
