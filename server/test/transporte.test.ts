import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AtlasClient } from '../src/atlas.ts';
import { fetchConHost } from '../src/transporte.ts';

// Servidor que, como Atlas ONE, rechaza hosts fuera de su lista.
let servidor: http.Server;
let base = '';
const vistos: { host?: string; auth?: string; org?: string; tipo?: string; cuerpo: string }[] = [];

beforeAll(async () => {
  servidor = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => (cuerpo += c));
    req.on('end', () => {
      vistos.push({ host: req.headers.host, auth: req.headers.authorization, org: req.headers['x-organization-id'] as string, tipo: req.headers['content-type'], cuerpo });
      if (!req.headers.host?.endsWith('.atlasone.com.mx')) {
        res.writeHead(400).end('Invalid host header');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ access_token: 't', user: { id: 1, username: 'u', role: 'BODEGUERO' } }));
    });
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => servidor.close());

describe('fetchConHost', () => {
  it('sin él, Atlas ONE rechaza el host interno', async () => {
    expect((await fetch(`${base}/api/users/me`)).status).toBe(400);
  });

  it('se presenta como app.atlasone.com.mx y conserva cabeceras y cuerpo', async () => {
    const atlas = new AtlasClient(base, fetchConHost('app.atlasone.com.mx'));
    const r = await atlas.login('bodega', '1234');
    expect(r.access_token).toBe('t');
    const v = vistos.at(-1)!;
    expect(v.host).toBe('app.atlasone.com.mx');
    expect(v.tipo).toBe('application/x-www-form-urlencoded');
    expect(v.cuerpo).toBe('username=bodega&password=1234');

    await atlas.yo({ token: 'abc', orgId: 12 });
    expect(vistos.at(-1)).toMatchObject({ host: 'app.atlasone.com.mx', auth: 'Bearer abc', org: '12' });
  });
});
