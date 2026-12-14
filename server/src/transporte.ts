import http from 'node:http';
import https from 'node:https';

/**
 * `fetch` que se presenta a Atlas ONE con otro nombre de host.
 *
 * Atlas ONE solo acepta peticiones cuyo Host esté en su lista
 * (TrustedHostMiddleware: *.atlasone.com.mx, localhost…). Dentro del VPS el WMS
 * lo alcanza por la red de Docker como `atlas-one-prod:8000`, nombre que esa
 * lista no tiene. En vez de cambiar la configuración de Atlas ONE (reiniciar el
 * punto de venta), el WMS se conecta a la dirección interna y manda
 * `Host: app.atlasone.com.mx`. El fetch de Node descarta la cabecera Host, por
 * eso esto va sobre node:http.
 */
export function fetchConHost(host: string): typeof fetch {
  return (async (entrada: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(entrada instanceof Request ? entrada.url : entrada));
    const cliente = url.protocol === 'https:' ? https : http;
    const headers: Record<string, string> = Object.fromEntries(new Headers(init.headers).entries());
    headers.host = host;
    const cuerpo = init.body == null ? undefined : typeof init.body === 'string' ? init.body : String(init.body);
    if (cuerpo !== undefined) headers['content-length'] = String(Buffer.byteLength(cuerpo));

    return new Promise<Response>((resolver, rechazar) => {
      const req = cliente.request(url, { method: init.method ?? 'GET', headers, signal: init.signal ?? undefined }, (res) => {
        const partes: Buffer[] = [];
        res.on('data', (p: Buffer) => partes.push(p));
        res.on('error', rechazar);
        res.on('end', () => {
          const status = res.statusCode ?? 502;
          const h = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(', ') : v);
          const sinCuerpo = status === 204 || status === 304 || init.method === 'HEAD';
          resolver(new Response(sinCuerpo ? null : Buffer.concat(partes), { status, headers: h }));
        });
      });
      req.on('error', rechazar);
      if (cuerpo !== undefined) req.write(cuerpo);
      req.end();
    });
  }) as typeof fetch;
}
