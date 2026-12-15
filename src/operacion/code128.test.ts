import { describe, expect, it } from 'vitest';
import { _PATRONES, barras, simbolos } from './code128';

describe('Code 128', () => {
  it('la tabla está completa y bien formada', () => {
    expect(_PATRONES).toHaveLength(107);
    expect(new Set(_PATRONES).size).toBe(107);
    // Cada símbolo mide 11 módulos (el alto, 13) y empieza con barra.
    _PATRONES.forEach((p, i) => expect([...p].reduce((s, d) => s + Number(d), 0)).toBe(i === 106 ? 13 : 11));
  });
  it('calcula el verificador (el ejemplo publicado de PJJ123C da 54 con inicio A; con inicio B, 55)', () => {
    expect(simbolos('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
  });
  it('los dígitos van en pares y los impares empiezan en B', () => {
    expect(simbolos('123456').slice(0, 4)).toEqual([105, 12, 34, 56]);
    expect(simbolos('7501000000011').slice(0, 5)).toEqual([104, 23, 99, 50, 10]);
    expect(barras('123456').ancho).toBe(5 * 11 + 13);
    expect(() => simbolos('ñ')).toThrow();
  });
});
