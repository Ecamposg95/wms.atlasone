/**
 * Atlas ONE de mentira para probar el WMS sin levantar el core.
 * Usuarios: bodega/1234 (bodeguero, sucursal Centro), dueno/9999 (ve todas), cajera/1111 (sin acceso).
 * Catálogo: "Camisa lino" (CAM-001) y "Pantalón" (PAN-002, con 8 piezas previas en Centro).
 * Simular una venta en Atlas ONE: curl -X POST 'localhost:8000/_falso/vender?branch=10&variant=v-camisa&cantidad=3'
 *
 *   npm run dev:atlas-falso          # :8000, como Atlas ONE local
 */
import { serve } from '@hono/node-server';
import { atlasFalso } from '../test/atlas-falso.ts';

const { fetch, estado } = atlasFalso();
// Inventario que "ya existía" antes del WMS: aparece en Conciliación como sin ubicar.
estado.existencia.set('10:v-pant', 8);
const port = Number(process.env.PORT ?? 8000);
serve({
  fetch: (req) => {
    const url = new URL(req.url);
    if (url.pathname === '/_falso/vender') {
      const k = `${url.searchParams.get('branch')}:${url.searchParams.get('variant')}`;
      estado.existencia.set(k, (estado.existencia.get(k) ?? 0) - Number(url.searchParams.get('cantidad')));
      return Response.json({ existencia: estado.existencia.get(k) });
    }
    return fetch(req.url, req);
  },
  port }, () => console.log(`Atlas ONE falso en http://localhost:${port}`));
