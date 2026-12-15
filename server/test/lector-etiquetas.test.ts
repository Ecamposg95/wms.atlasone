import { describe, expect, it } from 'vitest';
import { crearApp } from '../src/app.ts';
import { AtlasClient } from '../src/atlas.ts';
import { abrirDb } from '../src/db.ts';
import type { Foto, Lectura } from '../src/lector-etiquetas.ts';
import { atlasFalso } from './atlas-falso.ts';

const como = (usuario: string) => ({ Authorization: `Bearer tok-${usuario}`, 'X-Organization-ID': '1', 'Content-Type': 'application/json' });
const foto = { media_type: 'image/jpeg', data: 'A'.repeat(400) };
const leida: Lectura = { legible: true, nombre: ' Short ', modelo: '86108#', color: 'Azul rey', talla: 'S', marca: '', codigo_barras: '', texto_original: '款号: 86108# | 品名: 短裤 | 颜色: 宝蓝 | 码数: S' };

function montar(lector?: (f: Foto) => Promise<Lectura>) {
  const app = crearApp(abrirDb(':memory:'), new AtlasClient('http://atlas', atlasFalso().fetch), { lector });
  const api = async (metodo: string, ruta: string, body?: unknown, headers: Record<string, string> = como('bodega')) => {
    const r = await app.request(`/api${ruta}`, { method: metodo, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json()) as any };
  };
  return api;
}

describe('lectura de la etiqueta del proveedor', () => {
  it('devuelve los datos limpios para el alta', async () => {
    const vistas: Foto[] = [];
    const api = montar(async (f) => { vistas.push(f); return leida; });
    expect((await api('GET', '/productos/lector')).body).toEqual({ activo: true });
    const r = await api('POST', '/productos/leer-etiqueta', foto);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ nombre: 'Short', modelo: '86108', color: 'Azul rey', talla: 'S', marca: '' });
    expect(r.body.texto_original).toContain('短裤');
    expect(vistas).toEqual([foto]);
  });
  it('sin credencial queda apagada y lo dice', async () => {
    const api = montar();
    expect((await api('GET', '/productos/lector')).body).toEqual({ activo: false });
    const r = await api('POST', '/productos/leer-etiqueta', foto);
    expect(r.status).toBe(503);
    expect(r.body.detail).toMatch(/no está activada/);
  });
  it('rechaza lo que no es una etiqueta, lo que no es imagen y a quien no tiene sesión', async () => {
    const api = montar(async () => ({ ...leida, legible: false }));
    expect((await api('POST', '/productos/leer-etiqueta', foto)).status).toBe(422);
    expect((await api('POST', '/productos/leer-etiqueta', { media_type: 'application/pdf', data: foto.data })).status).toBe(422);
    expect((await api('POST', '/productos/leer-etiqueta', { media_type: 'image/jpeg', data: 'no es base64 ¡!'.repeat(20) })).status).toBe(422);
    expect((await api('POST', '/productos/leer-etiqueta', foto, { 'Content-Type': 'application/json' })).status).toBe(401);
  });
});
