import { afterEach, describe, expect, it, vi } from 'vitest';
import { agente, comandoColaRaw } from './impresora';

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

describe('agente.estadoCola', () => {
  const cola = (q: Record<string, unknown>) => ({ name: 'Zebra', device_uri: 'usb://Zebra/GX420t', accepting: true, enabled: true, is_raw: true, ...q });

  it('una cola raw no tiene avisos', async () => {
    responder({ queues: [cola({})] });
    expect(await agente.estadoCola('Zebra')).toEqual({ raw: true, uri: 'usb://Zebra/GX420t' });
  });

  it('avisa si la cola tiene controlador', async () => {
    responder({ queues: [cola({ is_raw: false })] });
    expect(await agente.estadoCola('Zebra')).toEqual({ raw: false, uri: 'usb://Zebra/GX420t' });
  });

  it('sin la cola en el diagnóstico (Windows) no hay nada que decir', async () => {
    responder({ healthy: true, win32print_available: true });
    expect(await agente.estadoCola('ZDesigner GX420t')).toBeNull();
  });

  it('un diagnóstico que falla no estorba para imprimir', async () => {
    responder({ detail: 'error' }, 500);
    expect(await agente.estadoCola('Zebra')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await agente.estadoCola('Zebra')).toBeNull();
  });
});

describe('comandoColaRaw', () => {
  it('arma el lpadmin con la misma conexión de la cola', () => {
    expect(comandoColaRaw('Zebra', 'usb://Zebra/GX420t?serial=123')).toBe("sudo lpadmin -p Zebra -E -v 'usb://Zebra/GX420t?serial=123' -m raw");
  });
  it('sin conexión conocida deja indicado dónde va', () => {
    expect(comandoColaRaw('Zebra', null)).toBe("sudo lpadmin -p Zebra -E -v '<conexión de lpinfo -v>' -m raw");
  });
});
