import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { crearApp } from './app.ts';
import { AtlasClient } from './atlas.ts';
import { leerConfig } from './config.ts';
import { abrirDb } from './db.ts';

const cfg = leerConfig();
const db = abrirDb(cfg.dbPath);
const raiz = new Hono();
raiz.route('/', crearApp(db, new AtlasClient(cfg.atlasUrl)));

// En producción un solo proceso sirve la API y el frontend construido.
if (existsSync(cfg.staticDir)) {
  raiz.use('/*', serveStatic({ root: cfg.staticDir }));
  raiz.get('*', serveStatic({ path: `${cfg.staticDir}/index.html` }));
}

serve({ fetch: raiz.fetch, port: cfg.port }, (i) => {
  console.log(`WMS API en http://localhost:${i.port}  ·  Atlas ONE: ${cfg.atlasUrl}  ·  BD: ${cfg.dbPath}`);
});
