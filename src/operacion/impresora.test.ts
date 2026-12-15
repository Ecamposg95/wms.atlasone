import { afterEach, describe, expect, it, vi } from 'vitest';
import { agente } from './impresora';

const responder = (cuerpo: unknown, status = 200) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(cuerpo), { status })));

afterEach(() => vi.unstubAllGlobals());

describe('agente.impresoras', () => {
  it('lee la lista que devuelve el agente', async () => {
    responder({ printers: ['Zebra_GX420t', 'POS-80'] });
    expect(await agente.impresoras()).toEqual(['Zebra_GX420t', 'POS-80']);
  });

  it('una lista vacía sin error es que no hay impresoras', async () => {
    responder({ printers: [] });
    expect(await agente.impresoras()).toEqual([]);
  });

  it('muestra el error que el agente manda junto a la lista vacía', async () => {
    responder({ printers: [], error: 'CUPS no instalado. sudo apt install cups cups-client' });
    await expect(agente.impresoras()).rejects.toThrow('CUPS no instalado. sudo apt install cups cups-client');
  });

  it('si hay impresoras, el error no estorba', async () => {
    responder({ printers: ['Zebra'], error: 'aviso' });
    expect(await agente.impresoras()).toEqual(['Zebra']);
  });
});
