import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { AtlasError, type AtlasClient } from './atlas.ts';
import { HttpError, autenticar, exigirSucursal, type Env } from './auth.ts';
import type { Db } from './db.ts';
import * as bitacora from './bitacora.ts';
import * as libreta from './libreta.ts';
import * as conciliacion from './conciliacion.ts';
import * as existencias from './existencias.ts';
import * as ajustesAtlas from './ajustes-atlas.ts';
import * as conteos from './conteos.ts';
import * as inicio from './inicio.ts';
import * as productos from './productos.ts';
import * as personal from './personal.ts';
import * as movimientos from './movimientos.ts';
import * as reacomodos from './reacomodos.ts';
import * as recepciones from './recepciones.ts';
import * as traspasos from './traspasos.ts';
import * as lectorEtiquetas from './lector-etiquetas.ts';
import * as planos from './planos.ts';
import * as ubicaciones from './ubicaciones.ts';

/** La API del WMS. Todo bajo `/api`; el frontend habla solo con ella. */
export function crearApp(db: Db, atlas: AtlasClient, opciones: { version?: string; lector?: lectorEtiquetas.LectorEtiquetas } = {}) {
  const app = new Hono<Env>().basePath('/api');

  app.use('*', secureHeaders());
  // Una recepción de 300 renglones pesa ~60 KB; 1 MB sobra y corta abusos.
  app.use('*', bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ detail: 'La petición es demasiado grande.' }, 413) }));
  app.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.onError((e, c) => {
    if (e instanceof HttpError) return c.json({ detail: e.message }, e.status);
    if (e instanceof z.ZodError) return c.json({ detail: e.issues.map((i) => `${i.path.join('.') || 'cuerpo'}: ${i.message}`).join('; ') }, 422);
    if (e instanceof AtlasError) return c.json({ detail: `Atlas ONE: ${e.detail}` }, e.status === 401 || e.status === 403 ? e.status : 502);
    console.error(e);
    return c.json({ detail: 'Error interno del WMS.' }, 500);
  });

  app.get('/salud', (c) => {
    try {
      db.prepare('SELECT 1').get();
      return c.json({ ok: true, version: opciones.version ?? 'desarrollo' });
    } catch {
      return c.json({ ok: false, detail: 'La base del WMS no responde.' }, 503);
    }
  });

  // ── Sesión: el login es el de Atlas ONE ──────────────────────────────────
  app.post('/auth/login', async (c) => {
    const { username, pin } = z.object({ username: z.string().trim().min(1), pin: z.string().min(1) }).parse(await cuerpo(c));
    let r;
    try {
      r = await atlas.login(username, pin);
    } catch (e) {
      // Atlas ONE responde 401 con textos distintos según el caso; al usuario le basta uno.
      if (e instanceof AtlasError && e.status === 401) throw new HttpError(401, 'Usuario o contraseña incorrectos. Intenta de nuevo.');
      throw e;
    }
    return c.json({ access_token: r.access_token, user: r.user, organization: r.organization ?? null, branch: r.branch ?? null });
  });

  app.use('/*', autenticar(atlas));

  app.get('/sesion', (c) => {
    const { usuario, sucursales, sesion } = c.get('ctx');
    return c.json({ usuario, organizacion_id: sesion.orgId, sucursales });
  });

  // ── Catálogo: se busca en Atlas ONE, no se copia ─────────────────────────
  app.get('/catalogo', async (c) => {
    const ctx = c.get('ctx');
    const branchId = entero(c.req.query('branch_id'), 'branch_id');
    exigirSucursal(ctx, branchId);
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 2) return c.json([]);
    const r = await atlas.buscarEnCatalogo(ctx.sesion, branchId, q);
    return c.json(
      r.items.map((v) => ({
        variant_id: v.variant_id,
        sku: v.sku,
        barcode: v.barcode,
        nombre: [v.nombre, v.talla, v.color].filter(Boolean).join(' · '),
        existencia: Number(v.existencia),
      })),
    );
  });

  // ── Ubicaciones (propias del WMS) ────────────────────────────────────────
  // ── Croquis de la bodega ─────────────────────────────────────────────────
  app.get('/plano', (c) => c.json(planos.obtener(db, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'))));
  app.put('/plano', async (c) => c.json(planos.guardar(db, c.get('ctx'), planos.PlanoIn.parse(await cuerpo(c)))));

  app.get('/ubicaciones', (c) =>
    c.json(ubicaciones.listar(db, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'), c.req.query('activas') === '1')),
  );
  app.post('/ubicaciones', async (c) =>
    c.json(ubicaciones.crear(db, c.get('ctx'), ubicaciones.UbicacionIn.parse(await cuerpo(c))), 201),
  );
  app.post('/ubicaciones/lote', async (c) =>
    c.json(ubicaciones.crearLote(db, c.get('ctx'), ubicaciones.LoteIn.parse(await cuerpo(c))), 201),
  );
  app.post('/ubicaciones/estante', async (c) =>
    c.json(ubicaciones.crearEstante(db, c.get('ctx'), ubicaciones.EstanteIn.parse(await cuerpo(c))), 201),
  );
  app.patch('/ubicaciones/:id', async (c) => {
    const { activa } = z.object({ activa: z.boolean() }).parse(await cuerpo(c));
    return c.json(ubicaciones.cambiarActiva(db, c.get('ctx'), entero(c.req.param('id'), 'id'), activa));
  });

  // ── Recepciones ──────────────────────────────────────────────────────────
  app.get('/recepciones', (c) =>
    c.json(recepciones.listar(db, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'), Number(c.req.query('limit') ?? 50))),
  );
  app.get('/recepciones/:id', (c) => c.json(recepciones.obtener(db, c.get('ctx'), entero(c.req.param('id'), 'id'))));
  app.post('/recepciones', async (c) => {
    const clave = c.req.header('Idempotency-Key')?.trim();
    if (!clave || clave.length > 100) throw new HttpError(400, 'Falta la cabecera Idempotency-Key.');
    const body = recepciones.RecepcionIn.parse(await cuerpo(c));
    const { recepcion, nueva } = await recepciones.crear(db, atlas, c.get('ctx'), body, clave);
    return c.json(recepcion, nueva ? 201 : 200);
  });
  app.post('/recepciones/:id/reintentar', async (c) =>
    c.json(await recepciones.sincronizar(db, atlas, c.get('ctx'), entero(c.req.param('id'), 'id'))),
  );

  // ── Bitácora de bodega: tarjeta por persona y día ────────────────────────
  app.get('/bitacora', async (c) =>
    c.json(await bitacora.dia(db, atlas, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'), c.req.query('fecha') || undefined)),
  );
  app.post('/bitacora', async (c) => {
    const clave = c.req.header('Idempotency-Key')?.trim();
    if (!clave || clave.length > 100) throw new HttpError(400, 'Falta la cabecera Idempotency-Key.');
    const body = bitacora.TarjetaIn.parse(await cuerpo(c));
    const { documentos, nueva } = await bitacora.registrar(db, atlas, c.get('ctx'), body, clave);
    return c.json(documentos, nueva ? 201 : 200);
  });
  // ── Libreta de bodega: apuntes gruesos, sin mover existencia ─────────────
  app.get('/libreta', (c) => c.json(libreta.dia(db, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'), c.req.query('fecha') || undefined)));
  app.post('/libreta', async (c) => {
    const clave = c.req.header('Idempotency-Key')?.trim();
    if (!clave || clave.length > 100) throw new HttpError(400, 'Falta la cabecera Idempotency-Key.');
    const { apunte, nuevo } = libreta.crear(db, c.get('ctx'), libreta.ApunteIn.parse(await cuerpo(c)), clave);
    return c.json(apunte, nuevo ? 201 : 200);
  });
  app.post('/libreta/:id/anular', (c) => c.json(libreta.anular(db, c.get('ctx'), entero(c.req.param('id'), 'id'))));

  app.post('/personal/actualizar', async (c) => c.json(await personal.actualizar(db, atlas, c.get('ctx'))));
  app.post('/bitacora/:id/reintentar', async (c) =>
    c.json(await bitacora.sincronizar(db, atlas, c.get('ctx'), entero(c.req.param('id'), 'id'))),
  );
  app.post('/bitacora/:id/autorizar', async (c) =>
    c.json(await bitacora.autorizar(db, atlas, c.get('ctx'), entero(c.req.param('id'), 'id'))),
  );
  app.post('/bitacora/:id/rechazar', async (c) => {
    const { nota } = bitacora.RechazoIn.parse(await cuerpo(c));
    return c.json(await bitacora.rechazar(db, atlas, c.get('ctx'), entero(c.req.param('id'), 'id'), nota));
  });
  app.post('/bitacora/:id/descartar', async (c) =>
    c.json(await bitacora.descartar(db, atlas, c.get('ctx'), entero(c.req.param('id'), 'id'))),
  );

  // ── Conciliación contra Atlas ONE ───────────────────────────────────────
  app.get('/conciliacion', async (c) => {
    const branchId = entero(c.req.query('branch_id'), 'branch_id');
    exigirSucursal(c.get('ctx'), branchId);
    // Una salida autorizada en Atlas ONE debe verse aquí antes de comparar.
    await bitacora.revisarPendientes(db, atlas, c.get('ctx'), branchId);
    return c.json(await conciliacion.conciliar(db, atlas, c.get('ctx'), branchId));
  });
  app.get('/conciliacion/ajustes', (c) =>
    c.json(conciliacion.historial(db, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'), Number(c.req.query('limit') ?? 50))),
  );
  app.post('/conciliacion/acomodar', async (c) =>
    c.json(await conciliacion.ajustar(db, atlas, c.get('ctx'), 'ACOMODO', conciliacion.AjusteIn.parse(await cuerpo(c))), 201),
  );
  app.post('/conciliacion/baja', async (c) =>
    c.json(await conciliacion.ajustar(db, atlas, c.get('ctx'), 'BAJA', conciliacion.AjusteIn.parse(await cuerpo(c))), 201),
  );

  // ── Reacomodo entre ubicaciones (propio del WMS) ─────────────────────────
  app.get('/reacomodos', (c) => c.json(reacomodos.listar(db, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'))));
  app.post('/reacomodos', async (c) =>
    c.json(reacomodos.crear(db, c.get('ctx'), reacomodos.ReacomodoIn.parse(await cuerpo(c)), c.req.header('Idempotency-Key')?.slice(0, 80) || undefined), 201),
  );

  // ── Conteo físico por ubicación (propio del WMS) ─────────────────────────
  const idDe = (c: { req: { param: (k: string) => string | undefined } }, k = 'id') => entero(c.req.param(k), k);
  app.get('/conteos', (c) => c.json(conteos.listar(db, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'))));
  app.post('/conteos', async (c) => c.json(conteos.crear(db, c.get('ctx'), conteos.ConteoIn.parse(await cuerpo(c))), 201));
  app.get('/conteos/:id', (c) => c.json(conteos.obtener(db, c.get('ctx'), idDe(c))));
  app.put('/conteos/:id/ubicaciones/:ubicacion', async (c) =>
    c.json(conteos.contar(db, c.get('ctx'), idDe(c), idDe(c, 'ubicacion'), conteos.ContarIn.parse(await cuerpo(c)))),
  );
  app.post('/conteos/:id/cerrar', (c) => c.json(conteos.cerrar(db, c.get('ctx'), idDe(c))));
  app.post('/conteos/:id/reabrir', (c) => c.json(conteos.reabrir(db, c.get('ctx'), idDe(c))));
  app.post('/conteos/:id/cancelar', (c) => c.json(conteos.cancelar(db, c.get('ctx'), idDe(c))));
  app.post('/conteos/:id/aplicar', (c) => c.json(conteos.aplicar(db, c.get('ctx'), idDe(c))));
  // Ajuste de Atlas ONE con lo que encontró el conteo: solo administración y dueño.
  app.get('/conteos/:id/ajuste-atlas', async (c) => c.json(await ajustesAtlas.propuesta(db, atlas, c.get('ctx'), idDe(c))));
  app.post('/conteos/:id/ajuste-atlas', async (c) =>
    c.json(await ajustesAtlas.ajustar(db, atlas, c.get('ctx'), idDe(c), ajustesAtlas.AjustarIn.parse(await cuerpo(c)))),
  );
  app.post('/conteos/:id/ajuste-atlas/verificar', async (c) =>
    c.json(await ajustesAtlas.verificar(db, atlas, c.get('ctx'), idDe(c), ajustesAtlas.VerificarIn.parse(await cuerpo(c)))),
  );

  // ── Traspasos entre sucursales (el documento vive en Atlas ONE) ──────────
  app.get('/traspasos', async (c) => c.json(await traspasos.listar(atlas, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'))));
  app.post('/traspasos', async (c) => {
    const clave = c.req.header('Idempotency-Key')?.trim();
    if (!clave || clave.length > 100) throw new HttpError(400, 'Falta la cabecera Idempotency-Key.');
    return c.json(await traspasos.enviar(db, atlas, c.get('ctx'), traspasos.TraspasoIn.parse(await cuerpo(c)), clave), 201);
  });
  app.get('/traspasos/:id', async (c) => c.json(await traspasos.obtener(atlas, c.get('ctx'), idDe(c))));
  app.post('/traspasos/:id/recibir', async (c) =>
    c.json(await traspasos.recibir(db, atlas, c.get('ctx'), idDe(c), traspasos.RecibirIn.parse(await cuerpo(c)))),
  );
  app.post('/traspasos/:id/resolver', async (c) =>
    c.json(await traspasos.resolver(atlas, c.get('ctx'), idDe(c), traspasos.ResolverIn.parse(await cuerpo(c)))),
  );

  // ── Inventario de productos: existencia de Atlas ONE + ubicaciones del WMS ──
  app.get('/inventario', async (c) =>
    c.json(
      await existencias.inventario(db, atlas, c.get('ctx'), {
        branch_id: entero(c.req.query('branch_id'), 'branch_id'),
        q: c.req.query('q'),
        todas: c.req.query('todas') === '1',
        limit: Number(c.req.query('limit') ?? 50),
        offset: Number(c.req.query('offset') ?? 0),
      }),
    ),
  );

  // ── Historial de movimientos por ubicación (solo lectura) ────────────────
  // ── Catálogo de productos (vive en Atlas ONE; sus permisos mandan) ───────
  app.get('/productos', async (c) =>
    c.json(await productos.listar(atlas, c.get('ctx'), {
      branch_id: entero(c.req.query('branch_id'), 'branch_id'), q: c.req.query('q') || undefined,
      limit: c.req.query('limit') ? entero(c.req.query('limit'), 'limit') : undefined,
      offset: Math.max(Math.floor(Number(c.req.query('offset'))) || 0, 0),
      inactivos: c.req.query('inactivos') === '1',
    })),
  );
  app.get('/productos/catalogos', async (c) => c.json(await productos.catalogos(atlas, c.get('ctx'))));
  // Foto de la etiqueta del proveedor → datos para el alta. Cualquier sesión; la foto llega ya reducida.
  app.get('/productos/lector', (c) => c.json({ activo: !!opciones.lector }));
  app.post('/productos/leer-etiqueta', async (c) => c.json(await lectorEtiquetas.leer(opciones.lector, lectorEtiquetas.FotoIn.parse(await cuerpo(c)))));
  app.get('/productos/sku-sugerido', async (c) => {
    const q = (k: string) => c.req.query(k) || undefined;
    return c.json(await productos.skuSugerido(atlas, c.get('ctx'), { name: q('nombre'), brand: q('marca'), model: q('modelo'), color: q('color'), size: q('talla'), gender: q('genero') }));
  });
  app.post('/productos', async (c) => c.json(await productos.crear(atlas, c.get('ctx'), productos.ProductoIn.parse(await cuerpo(c))), 201));
  app.put('/productos/variantes/:variante', async (c) =>
    c.json(await productos.cambiarVariante(atlas, c.get('ctx'), c.req.param('variante'), productos.VarianteCambio.parse(await cuerpo(c)))),
  );
  app.delete('/productos/variantes/:variante', async (c) => c.json(await productos.retirarVariante(atlas, c.get('ctx'), c.req.param('variante'))));
  app.get('/productos/:id', async (c) => c.json(await productos.obtener(atlas, c.get('ctx'), c.req.param('id'))));
  app.put('/productos/:id', async (c) => c.json(await productos.cambiar(atlas, c.get('ctx'), c.req.param('id'), productos.ProductoCambio.parse(await cuerpo(c)))));
  app.delete('/productos/:id', async (c) => c.json(await productos.archivar(atlas, c.get('ctx'), c.req.param('id'))));
  app.post('/productos/:id/variantes', async (c) =>
    c.json(await productos.agregarVariantes(atlas, c.get('ctx'), c.req.param('id'), productos.VariantesIn.parse(await cuerpo(c))), 201),
  );
  app.post('/etiquetas/atlas', async (c) => c.json(await productos.etiquetas(atlas, c.get('ctx'), productos.EtiquetasIn.parse(await cuerpo(c)))));
  app.post('/etiquetas/atlas/vista', async (c) => c.json(await productos.vistaEtiqueta(atlas, c.get('ctx'), productos.VistaIn.parse(await cuerpo(c)))));

  app.get('/inicio', async (c) =>
    c.json(await inicio.resumen(db, atlas, c.get('ctx'), entero(c.req.query('branch_id'), 'branch_id'), c.req.query('tz') ? Number(c.req.query('tz')) : undefined)),
  );
  app.get('/movimientos', (c) => {
    const q = (k: string) => c.req.query(k) || undefined;
    return c.json(
      movimientos.listar(db, c.get('ctx'), {
        branch_id: entero(c.req.query('branch_id'), 'branch_id'),
        q: q('q'), variant_id: q('variant_id'), tipo: q('tipo'), origen: q('origen'), desde: q('desde'), hasta: q('hasta'),
        ubicacion_id: q('ubicacion_id') ? entero(q('ubicacion_id'), 'ubicacion_id') : undefined,
        tz: Number(c.req.query('tz') ?? 0),
        limit: Number(c.req.query('limit') ?? 50),
        offset: Number(c.req.query('offset') ?? 0),
      }),
    );
  });

  // ── Existencias por ubicación ────────────────────────────────────────────
  app.get('/existencias', (c) =>
    c.json(
      existencias.listar(db, c.get('ctx'), {
        branch_id: entero(c.req.query('branch_id'), 'branch_id'),
        ubicacion_id: c.req.query('ubicacion_id') ? entero(c.req.query('ubicacion_id'), 'ubicacion_id') : undefined,
        q: c.req.query('q'),
        limit: Number(c.req.query('limit') ?? 50),
        offset: Number(c.req.query('offset') ?? 0),
      }),
    ),
  );

  return app;
}

function entero(v: string | undefined, nombre: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Falta o es inválido: ${nombre}.`);
  return n;
}

async function cuerpo(c: Context<Env>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new HttpError(400, 'El cuerpo debe ser JSON.');
  }
}
