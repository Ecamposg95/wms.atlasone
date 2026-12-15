import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { crearApp } from './app.ts';
import { AtlasClient } from './atlas.ts';
import { leerConfig } from './config.ts';
import { lectorClaude } from './lector-etiquetas.ts';
import { abrirDb } from './db.ts';
import { programarRespaldos } from './respaldos.ts';
import { fetchConHost } from './transporte.ts';

const cfg = leerConfig();
const db = abrirDb(cfg.dbPath);
const raiz = new Hono();
const atlas = new AtlasClient(cfg.atlasUrl, cfg.atlasHost ? fetchConHost(cfg.atlasHost) : fetch);
raiz.route('/', crearApp(db, atlas, { version: cfg.version, lector: cfg.lectorEtiquetas ? lectorClaude() : undefined }));

// En producción un solo proceso sirve la API y el frontend construido.
if (existsSync(cfg.staticDir)) {
  // Los archivos con hash no cambian nunca; index.html se revisa siempre.
  raiz.use('*', async (c, next) => {
    await next();
    if (c.req.path.startsWith('/api/')) return;
    c.header('Cache-Control', c.req.path.startsWith('/assets/') && c.res.status === 200 ? 'public, max-age=31536000, immutable' : 'no-cache');
  });
  raiz.use('/*', serveStatic({ root: cfg.staticDir }));
  raiz.get('*', serveStatic({ path: `${cfg.staticDir}/index.html` }));
}

const parar = cfg.respaldosDir ? programarRespaldos(db, cfg.respaldosDir, { conservar: cfg.respaldosConservar }) : () => {};

const servidor = serve({ fetch: raiz.fetch, port: cfg.port }, (i) => {
  console.log(
    `WMS ${cfg.version} en :${i.port} · Atlas ONE: ${cfg.atlasUrl}${cfg.atlasHost ? ` (Host: ${cfg.atlasHost})` : ''} · BD: ${cfg.dbPath} · respaldos: ${cfg.respaldosDir || 'apagados'}`,
  );
});

// docker stop manda SIGTERM: termina lo que está en curso y cierra la base limpia.
for (const senal of ['SIGTERM', 'SIGINT'] as const)
  process.on(senal, () => {
    parar();
    servidor.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
