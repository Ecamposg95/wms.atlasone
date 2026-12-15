import { describe, expect, it } from 'vitest';
import { buscarUbicacion } from './ubicacion';

describe('buscar una ubicación escaneada', () => {
  const l = [{ codigo: 'P01-E04-N02-P03' }, { codigo: 'A-01-2-3' }, { codigo: 'A-0-12-3' }, { codigo: 'RECIBO' }];
  it('exacta, o sin guiones si solo una coincide', () => {
    expect(buscarUbicacion(l, ' p01-e04-n02-p03 ')?.codigo).toBe('P01-E04-N02-P03');
    expect(buscarUbicacion(l, 'P01E04N02P03')?.codigo).toBe('P01-E04-N02-P03');
    expect(buscarUbicacion(l, 'A-01-2-3')?.codigo).toBe('A-01-2-3');
    expect(buscarUbicacion(l, 'A0123')).toBeUndefined();
    expect(buscarUbicacion(l, '')).toBeUndefined();
    expect(buscarUbicacion(l, 'recibo')?.codigo).toBe('RECIBO');
  });
});
