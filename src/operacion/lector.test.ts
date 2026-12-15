import { describe, expect, it } from 'vitest';
import { barras } from './code128';
import { crearDecodificador, limpiar } from './lector';

/** Imagen de grises con el código dibujado: `modulo` puntos por barra, silencio a los lados. */
function imagen(texto: string, modulo = 3, alto = 80) {
  const { rects, ancho } = barras(texto);
  const w = (ancho + 24) * modulo;
  const gris = new Uint8ClampedArray(w * alto).fill(255);
  for (let y = 10; y < alto - 10; y++) for (const [x, n] of rects) gris.fill(0, y * w + (x + 12) * modulo, y * w + (x + 12 + n) * modulo);
  return { gris, w, h: alto };
}

describe('lector de códigos', () => {
  it('lee las etiquetas que imprime el propio WMS', async () => {
    const leer = await crearDecodificador();
    for (const t of ['7501000000011', 'PAN-002', 'A-01-1-1', 'MUELLE-1']) {
      const { gris, w, h } = imagen(t);
      expect(leer(gris, w, h)).toBe(t);
    }
  });
  it('sin código devuelve null y no truena', async () => {
    const leer = await crearDecodificador();
    expect(leer(new Uint8ClampedArray(200 * 80).fill(255), 200, 80)).toBeNull();
  });
  it('quita caracteres de control', () => expect(limpiar(' 7501\r\n')).toBe('7501'));
});
