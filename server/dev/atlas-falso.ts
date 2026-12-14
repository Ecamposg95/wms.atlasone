/**
 * Atlas ONE de mentira para probar el WMS sin levantar el core.
 * Usuarios: bodega/1234 (bodeguero, sucursal Centro), dueno/9999 (ve todas), cajera/1111 (sin acceso).
 * Catálogo: "Camisa lino" (CAM-001) y "Pantalón" (PAN-002).
 *
 *   npm run dev:atlas-falso          # :8000, como Atlas ONE local
 */
import { serve } from '@hono/node-server';
import { atlasFalso } from '../test/atlas-falso.ts';

const { fetch } = atlasFalso();
const port = Number(process.env.PORT ?? 8000);
serve({ fetch: (req) => fetch(req.url, req), port }, () => console.log(`Atlas ONE falso en http://localhost:${port}`));
