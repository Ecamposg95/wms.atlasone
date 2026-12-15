import { describe, expect, it } from 'vitest';
import { EtiquetaNoCabe, normalizar, PAPEL, zplAlineacion, zplEtiqueta, zplGuardar, zplLote, lienzo } from './zpl';

const camisa = { titulo: 'Camisa lino', detalle: 'Talla M · Azul', codigo: '7501000000011' };

describe('ZPL de etiquetas', () => {
  it('con el papel de omisión no manda ajustes a la impresora', () => {
    const z = zplEtiqueta(camisa, PAPEL, 3);
    expect(z.split('\n').slice(0, 6)).toEqual(['^XA', '^PW408', '^LL200', '^LH0,0', '^CI28', '^PQ3']);
    expect(z).not.toMatch(/\^MN|\^MD|\^PR/);
    expect(z).toMatch(/\^BY2,3,\d+\^BCN,\d+,N,N,N,A\^FD7501000000011\^FS/);
    expect(z).toContain('^FDCamisa lino^FS');
    expect(z).toContain('^FDTalla M · Azul^FS');
    expect(z.endsWith('^XZ')).toBe(true);
  });
  it('los ajustes del rollo salen en el encabezado', () => {
    const p = normalizar({ ancho_mm: 76, alto_mm: 51, dpi: 300, medio: 'marca', dx: 12, dy: -8, tono: 10, velocidad: 4 });
    expect(lienzo(p)).toEqual([898, 602]);
    expect(zplEtiqueta(camisa, p).split('\n').slice(0, 9)).toEqual(['^XA', '^PW898', '^LL602', '^LH12,-8', '^MNM', '^MD10', '^PR4', '^CI28', '^PQ1']);
    expect(zplGuardar(PAPEL).split('\n')).toEqual(['^XA', '^PW408', '^LL200', '^LH0,0', '^MNY', '^CI28', '^JUS', '^XZ']);
    expect(zplAlineacion(p)).toContain('^FO0,0^GB898,602,4^FS');
  });
  it('nada se dibuja fuera del papel', () => {
    for (const p of [PAPEL, normalizar({ ancho_mm: 100, alto_mm: 50 }), normalizar({ ancho_mm: 51, alto_mm: 51, dpi: 300 }), normalizar({ ancho_mm: 30, alto_mm: 15 })]) {
      const [W, H] = lienzo(p);
      for (const e of [{ ...camisa, codigo: 'PAN-002' }, { titulo: 'A-01-1-1', detalle: 'Centro', codigo: 'A-01-1-1', grande: true }, { titulo: 'Un nombre de producto muy largo que no cabe en un renglón', detalle: '', codigo: 'X1' }]) {
        const z = zplEtiqueta(e, p);
        for (const m of z.matchAll(/\^FO(\d+),(\d+)(?:\^A0N,(\d+)|\^BY\d+,3,(\d+))/g)) {
          expect(Number(m[1])).toBeLessThan(W);
          expect(Number(m[2]) + Number(m[3] ?? m[4])).toBeLessThanOrEqual(H);
        }
      }
    }
  });
  it('avisa si el código no cabe, limpia órdenes de ZPL y agrupa copias', () => {
    expect(() => zplEtiqueta({ ...camisa, codigo: 'CODIGO-LARGUISIMO-QUE-NO-CABE-EN-EL-ROLLO' }, normalizar({ ancho_mm: 25, alto_mm: 25 }))).toThrow(EtiquetaNoCabe);
    expect(zplEtiqueta({ titulo: 'Malo ^XZ ~JR', detalle: '', codigo: 'A1' }, PAPEL)).toContain('^FDMalo XZ JR^FS');
    const lote = zplLote([camisa, camisa, { ...camisa, codigo: 'B2' }, camisa], PAPEL);
    expect(lote.match(/\^XA/g)).toHaveLength(3);
    expect(lote.match(/\^PQ\d+/g)).toEqual(['^PQ2', '^PQ1', '^PQ1']);
  });
  it('la de producto lleva marca arriba y SKU abajo, sin salirse', () => {
    const e = { marca: 'Levis', titulo: 'Pantalón 501', detalle: 'Talla 32 · Azul', codigo: '7501000000011', sku: 'LEV-501-AZU-32' };
    const z = zplEtiqueta(e, PAPEL);
    const y = (t: string) => Number(new RegExp(`\\^FO\\d+,(\\d+)\\^A0N[^\\n]*\\^FD${t}\\^FS`).exec(z)![1]);
    expect(y('Levis')).toBeLessThan(y('Pantalón 501'));
    expect(y('7501000000011')).toBe(y('LEV-501-AZU-32'));
    expect(z).toMatch(/\^FB\d+,1,0,R\^FDLEV-501-AZU-32\^FS/);
    for (const p of [PAPEL, normalizar({ ancho_mm: 30, alto_mm: 20 }), normalizar({ ancho_mm: 51, alto_mm: 51, dpi: 300 })]) {
      const [W, H] = lienzo(p);
      for (const m of zplEtiqueta(e, p).matchAll(/\^FO(\d+),(\d+)(?:\^A0N,(\d+)|\^BY\d+,3,(\d+))/g)) {
        expect(Number(m[1])).toBeLessThan(W);
        expect(Number(m[2]) + Number(m[3] ?? m[4])).toBeLessThanOrEqual(H);
      }
    }
    // Sin código de barras el SKU es el código: no se repite.
    expect(zplEtiqueta({ ...e, codigo: e.sku }, PAPEL).match(/LEV-501-AZU-32\^FS/g)).toHaveLength(2);
  });
  it('una ubicación larga lleva las barras sin guiones para que salgan gruesas', () => {
    const z = zplEtiqueta({ titulo: 'P01-E04-N02-P03', detalle: 'Caridad', codigo: 'P01-E04-N02-P03', grande: true }, PAPEL);
    expect(z).toContain('^FDP01-E04-N02-P03^FS');
    expect(z).toMatch(/\^BY2,3,\d+\^BCN,\d+,N,N,N,A\^FDP01E04N02P03\^FS/);
    // Las cortas no cambian.
    expect(zplEtiqueta({ titulo: 'A-01-2-3', detalle: '', codigo: 'A-01-2-3', grande: true }, PAPEL)).toContain('A^FDA-01-2-3^FS');
  });
  it('normaliza valores fuera de rango', () => {
    expect(normalizar({ ancho_mm: 500, alto_mm: 1, dpi: 999 as never, dx: 900, tono: 99, velocidad: '' as never })).toEqual({ ancho_mm: 120, alto_mm: 10, dpi: 203, medio: 'gap', dx: 200, dy: 0, tono: 30, velocidad: null });
  });
});
