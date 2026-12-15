import { z } from 'zod';
import { AtlasError, type AtlasClient, type TipoSalida } from './atlas.ts';
import { HttpError, exigirSucursal, nombreUsuario, type Contexto } from './auth.ts';
import { aCentesimas, ahora, deCentesimas, enTransaccion, type Db } from './db.ts';
import { moverExistencia } from './inventario.ts';
import * as personal from './personal.ts';

/**
 * Bitácora de bodega: la tarjeta de papel F-WMS-01 (una por persona y por día,
 * con entradas y salidas) capturada en pantalla.
 *
 * Cada tarjeta que se registra genera hasta dos documentos, uno por lado, y
 * cada uno mueve la existencia REAL en Atlas ONE por su API de Bodega:
 *
 * - ENTRADA → entrada de proveedor (`ENTRADA_PROVEEDOR` + `aplicar`), con la
 *   persona como proveedor. Suma al momento.
 * - SALIDA  → uso interno, merma o devolución (`solicitar` + `aprobar`).
 *   Atlas ONE exige que la autorice gerente, administrador o dueño (y un
 *   gerente no autoriza la que él capturó). Si quien captura no puede, queda
 *   POR_AUTORIZAR con las piezas apartadas, y no descuenta hasta que alguien
 *   la autorice, aquí o en Atlas ONE.
 *
 * Las ubicaciones del WMS (opcionales en cada renglón) cambian solo cuando
 * Atlas ONE ya movió la existencia.
 *
 * Estados: PENDIENTE → SINCRONIZANDO → APLICADA | POR_AUTORIZAR | ERROR;
 *          POR_AUTORIZAR → APLICADA | RECHAZADA;  ERROR → reintento | CANCELADA.
 */

const LineaIn = z.object({
  variant_id: z.string().min(1).max(36),
  sku: z.string().max(80).nullish(),
  nombre: z.string().min(1).max(200),
  cantidad: z.number().positive().max(99_999_999),
  ubicacion_id: z.number().int().positive().nullish(),
});

export const TarjetaIn = z
  .object({
    branch_id: z.number().int().positive(),
    /** Empleado elegido del directorio; si viene, su nombre manda sobre `persona`. */
    persona_id: z.number().int().positive().nullish(),
    persona: z.string().trim().max(120).default(''),
    entradas: z.array(LineaIn).max(300).default([]),
    salidas: z.array(LineaIn).max(300).default([]),
    tipo_salida: z.enum(['USO_INTERNO', 'MERMA', 'DEVOLUCION_PROVEEDOR']).default('USO_INTERNO'),
    motivo: z.string().trim().max(200).nullish(),
    notas: z.string().trim().max(300).nullish(),
  })
  .refine((t) => t.persona_id != null || t.persona.length > 0, { message: 'Elige a la persona o escribe su nombre.' })
  .refine((t) => t.entradas.length + t.salidas.length > 0, { message: 'Agrega al menos una entrada o una salida.' });

export const RechazoIn = z.object({ nota: z.string().trim().min(1, 'Escribe por qué se rechaza.').max(300) });

type Lado = 'ENTRADA' | 'SALIDA';
type Estado = 'PENDIENTE' | 'SINCRONIZANDO' | 'APLICADA' | 'POR_AUTORIZAR' | 'RECHAZADA' | 'CANCELADA' | 'ERROR';

export interface Documento {
  id: number;
  folio: string;
  branch_id: number;
  lado: Lado;
  persona: string;
  fecha: string;
  tipo_salida: TipoSalida | null;
  motivo: string | null;
  notas: string | null;
  estado: Estado;
  atlas_movimiento_id: number | null;
  atlas_folio: string | null;
  error: string | null;
  usuario: string | null;
  usuario_id: number | null;
  autorizo: string | null;
  created_at: string;
  aplicada_at: string | null;
  piezas: number;
  lineas: LineaDocumento[];
}

export interface LineaDocumento {
  id: number;
  variant_id: string;
  sku: string | null;
  nombre: string;
  cantidad: number;
  ubicacion_id: number | null;
  ubicacion: string | null;
}

/** Un SINCRONIZANDO más viejo que esto se considera abandonado (el proceso murió). */
const BLOQUEO_MS = 2 * 60_000;
const ZONA = 'America/Mexico_City';
/** Los que todavía pueden cambiar la existencia: bloquean conciliar sus productos con ubicación. */
export const ESTADOS_ABIERTOS = ['PENDIENTE', 'SINCRONIZANDO', 'ERROR', 'POR_AUTORIZAR'] as const;

export const hoyMx = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(d);

function aDocumento(db: Db, r: Record<string, unknown>): Documento {
  const lineas = db
    .prepare(
      `SELECT l.*, u.codigo FROM bitacora_lineas l LEFT JOIN ubicaciones u ON u.id = l.ubicacion_id
       WHERE l.documento_id = ? ORDER BY l.id`,
    )
    .all(r.id as number)
    .map((l) => ({
      id: l.id as number,
      variant_id: l.variant_id as string,
      sku: (l.sku as string) ?? null,
      nombre: l.nombre as string,
      cantidad: deCentesimas(l.cantidad_c as number),
      ubicacion_id: (l.ubicacion_id as number) ?? null,
      ubicacion: (l.codigo as string) ?? null,
    }));
  return {
    id: r.id as number,
    folio: r.folio as string,
    branch_id: r.branch_id as number,
    lado: r.lado as Lado,
    persona: r.persona as string,
    fecha: r.fecha as string,
    tipo_salida: (r.tipo_salida as TipoSalida) ?? null,
    motivo: (r.motivo as string) ?? null,
    notas: (r.notas as string) ?? null,
    estado: r.estado as Estado,
    atlas_movimiento_id: (r.atlas_movimiento_id as number) ?? null,
    atlas_folio: (r.atlas_folio as string) ?? null,
    error: (r.error as string) ?? null,
    usuario: (r.usuario as string) ?? null,
    usuario_id: (r.usuario_id as number) ?? null,
    autorizo: (r.autorizo as string) ?? null,
    created_at: r.created_at as string,
    aplicada_at: (r.aplicada_at as string) ?? null,
    piezas: lineas.reduce((s, l) => s + aCentesimas(l.cantidad), 0) / 100,
    lineas,
  };
}

export function obtener(db: Db, ctx: Contexto, id: number): Documento {
  const r = db.prepare('SELECT * FROM bitacora_documentos WHERE id = ? AND org_id = ?').get(id, ctx.sesion.orgId);
  if (!r) throw new HttpError(404, 'Documento de bitácora no encontrado.');
  const doc = aDocumento(db, r);
  exigirSucursal(ctx, doc.branch_id);
  return doc;
}

/**
 * Registra la tarjeta y la manda a Atlas ONE. `clave` la hace idempotente: el
 * mismo envío repetido devuelve los documentos ya creados.
 */
export async function registrar(
  db: Db,
  atlas: AtlasClient,
  ctx: Contexto,
  body: z.infer<typeof TarjetaIn>,
  clave: string,
): Promise<{ documentos: Documento[]; nueva: boolean }> {
  const org = ctx.sesion.orgId;
  exigirSucursal(ctx, body.branch_id);

  const previos = db.prepare('SELECT id FROM bitacora_documentos WHERE org_id = ? AND clave = ? ORDER BY id').all(org, clave);
  if (previos.length) return { documentos: previos.map((p) => obtener(db, ctx, p.id as number)), nueva: false };

  let persona = body.persona;
  if (body.persona_id != null) {
    const p = personal.buscar(db, org, body.persona_id);
    if (!p) throw new HttpError(422, 'Esa persona ya no está en el personal de la organización. Elige otra.');
    persona = p.nombre;
  }

  const lados: [Lado, z.infer<typeof LineaIn>[], string][] = [
    ['ENTRADA', body.entradas, 'entradas'],
    ['SALIDA', body.salidas, 'salidas'],
  ];
  const preparados = lados.map(([lado, lineas, etiqueta]) => ({
    lado,
    lineas: lineas.map((l, i) => {
      try {
        return { ...l, cantidad_c: aCentesimas(l.cantidad) };
      } catch {
        throw new HttpError(422, `Renglón ${i + 1} de ${etiqueta}: máximo dos decimales.`);
      }
    }),
    etiqueta,
  }));

  // Ubicaciones: opcionales, pero si vienen deben ser de esta sucursal.
  const ids = [...new Set(preparados.flatMap((p) => p.lineas.map((l) => l.ubicacion_id).filter((x): x is number => x != null)))];
  const ubic = new Map(
    (ids.length
      ? db
          .prepare(`SELECT id, codigo, activa FROM ubicaciones WHERE org_id = ? AND branch_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
          .all(org, body.branch_id, ...ids)
      : []
    ).map((u) => [u.id as number, { codigo: u.codigo as string, activa: !!u.activa }]),
  );
  for (const p of preparados) {
    const usado = new Map<string, number>();
    p.lineas.forEach((l, i) => {
      if (l.ubicacion_id == null) return;
      const u = ubic.get(l.ubicacion_id);
      if (!u) throw new HttpError(422, `Renglón ${i + 1} de ${p.etiqueta}: la ubicación no existe o es de otra sucursal.`);
      if (p.lado === 'ENTRADA') {
        if (!u.activa) throw new HttpError(422, `Renglón ${i + 1} de entradas: ${u.codigo} está inactiva.`);
        return;
      }
      // Una salida no puede sacar de una ubicación más de lo que tiene.
      const k = `${l.ubicacion_id}:${l.variant_id}`;
      const pedido = (usado.get(k) ?? 0) + l.cantidad_c;
      usado.set(k, pedido);
      const hay =
        (db.prepare('SELECT cantidad_c FROM existencias_ubicacion WHERE ubicacion_id = ? AND variant_id = ?').get(l.ubicacion_id, l.variant_id) as
          | { cantidad_c: number }
          | undefined)?.cantidad_c ?? 0;
      if (pedido > hay)
        throw new HttpError(422, `Renglón ${i + 1} de salidas: ${u.codigo} solo tiene ${deCentesimas(hay)} de ${l.nombre}. Quita la ubicación o corrige la cantidad.`);
    });
  }

  const creados = enTransaccion(db, () => {
    let n = (db.prepare('SELECT COUNT(*) AS n FROM bitacora_documentos WHERE org_id = ?').get(org) as { n: number }).n;
    const ins = db.prepare(
      `INSERT INTO bitacora_documentos
         (org_id, branch_id, folio, clave, lado, persona, persona_user_id, fecha, tipo_salida, motivo, notas, estado, usuario_id, usuario, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDIENTE', ?, ?, ?)`,
    );
    const insL = db.prepare(
      'INSERT INTO bitacora_lineas (documento_id, ubicacion_id, variant_id, sku, nombre, cantidad_c) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const out: number[] = [];
    for (const p of preparados) {
      if (!p.lineas.length) continue;
      const folio = `BIT-${String(++n).padStart(6, '0')}`;
      const r = ins.run(
        org, body.branch_id, folio, clave, p.lado, persona, body.persona_id ?? null, hoyMx(),
        p.lado === 'SALIDA' ? body.tipo_salida : null, p.lado === 'SALIDA' ? body.motivo || null : null, body.notas || null,
        ctx.usuario.id, nombreUsuario(ctx.usuario), ahora(),
      );
      const id = Number(r.lastInsertRowid);
      for (const l of p.lineas) insL.run(id, l.ubicacion_id ?? null, l.variant_id, l.sku ?? null, l.nombre, l.cantidad_c);
      out.push(id);
    }
    return out;
  });

  const documentos: Documento[] = [];
  for (const id of creados) documentos.push(await sincronizar(db, atlas, ctx, id));
  return { documentos, nueva: true };
}

/** Manda (o vuelve a mandar) el documento a Atlas ONE. Nunca duplica el movimiento allá. */
export async function sincronizar(db: Db, atlas: AtlasClient, ctx: Contexto, id: number): Promise<Documento> {
  const doc = obtener(db, ctx, id);
  if (doc.estado === 'APLICADA' || doc.estado === 'RECHAZADA' || doc.estado === 'CANCELADA') return doc;
  if (doc.estado === 'POR_AUTORIZAR') return revisar(db, atlas, ctx, doc);

  const limite = new Date(Date.now() - BLOQUEO_MS).toISOString();
  const tomada = db
    .prepare(
      `UPDATE bitacora_documentos SET estado = 'SINCRONIZANDO', sincronizando_desde = ?, intentos = intentos + 1
       WHERE id = ? AND (estado IN ('PENDIENTE', 'ERROR') OR (estado = 'SINCRONIZANDO' AND sincronizando_desde < ?))`,
    )
    .run(ahora(), id, limite);
  if (Number(tomada.changes) === 0) throw new HttpError(409, `${doc.folio} ya se está enviando a Atlas ONE.`);

  try {
    let movId = doc.atlas_movimiento_id;
    if (movId == null) {
      const comun = { branch_id: doc.branch_id, notas: notasAtlas(doc), lineas: agrupar(doc.lineas) };
      const mov =
        doc.lado === 'ENTRADA'
          ? await atlas.crearEntrada(ctx.sesion, { ...comun, proveedor: doc.persona })
          : await atlas.crearSalida(ctx.sesion, { ...comun, tipo: doc.tipo_salida ?? 'USO_INTERNO', motivo: motivoAtlas(doc) });
      movId = mov.id;
      // Se guarda YA: si lo que sigue falla, el reintento continúa este mismo documento.
      db.prepare('UPDATE bitacora_documentos SET atlas_movimiento_id = ?, atlas_folio = ? WHERE id = ?').run(mov.id, mov.folio, id);
    }

    if (doc.lado === 'ENTRADA') {
      try {
        await atlas.aplicar(ctx.sesion, movId);
      } catch (e) {
        // 409: quizá ya se aplicó en un intento que no alcanzó a guardar la respuesta.
        if (!(e instanceof AtlasError && e.status === 409)) throw e;
        if ((await atlas.movimiento(ctx.sesion, movId)).estado !== 'APLICADA') throw e;
      }
      aplicarEnUbicaciones(db, ctx, doc, null);
    } else {
      let estado = 'PENDIENTE';
      try {
        await atlas.solicitar(ctx.sesion, movId);
      } catch (e) {
        // 409: ya no es borrador; un intento anterior la solicitó (o alguien ya la resolvió).
        if (!(e instanceof AtlasError && e.status === 409)) throw e;
        estado = (await atlas.movimiento(ctx.sesion, movId)).estado;
        if (estado === 'BORRADOR') throw e;
      }
      if (estado === 'PENDIENTE') {
        // Quien captura la autoriza de una vez si Atlas ONE se lo permite (administrador o dueño).
        try {
          await atlas.aprobar(ctx.sesion, movId);
          estado = 'APROBADA';
        } catch (e) {
          if (!(e instanceof AtlasError && (e.status === 403 || e.status === 409))) throw e;
          if (e.status === 409) estado = (await atlas.movimiento(ctx.sesion, movId)).estado;
          if (estado === 'PENDIENTE') {
            db.prepare("UPDATE bitacora_documentos SET estado = 'POR_AUTORIZAR', error = ?, sincronizando_desde = NULL WHERE id = ?").run(
              e.status === 409 ? `Atlas ONE: ${e.detail}` : null,
              id,
            );
            return obtener(db, ctx, id);
          }
        }
      }
      resolverSalida(db, ctx, doc, estado, nombreUsuario(ctx.usuario));
    }
  } catch (e) {
    const msg = e instanceof AtlasError ? `Atlas ONE: ${e.detail}` : (e as Error).message;
    db.prepare("UPDATE bitacora_documentos SET estado = 'ERROR', error = ?, sincronizando_desde = NULL WHERE id = ?").run(msg, id);
  }
  return obtener(db, ctx, id);
}

/** Una salida por autorizar: pregunta a Atlas ONE si ya la autorizaron o rechazaron allá. */
async function revisar(db: Db, atlas: AtlasClient, ctx: Contexto, doc: Documento): Promise<Documento> {
  if (doc.estado !== 'POR_AUTORIZAR' || doc.atlas_movimiento_id == null) return doc;
  const mov = await atlas.movimiento(ctx.sesion, doc.atlas_movimiento_id);
  if (mov.estado !== 'PENDIENTE') resolverSalida(db, ctx, doc, mov.estado, null);
  return obtener(db, ctx, doc.id);
}

/** Pone al día las salidas por autorizar de la sucursal. Una falla de Atlas ONE no detiene la pantalla. */
export async function revisarPendientes(db: Db, atlas: AtlasClient, ctx: Contexto, branchId: number) {
  const ids = db
    .prepare("SELECT id FROM bitacora_documentos WHERE org_id = ? AND branch_id = ? AND estado = 'POR_AUTORIZAR' ORDER BY id LIMIT 40")
    .all(ctx.sesion.orgId, branchId);
  for (const r of ids) {
    try {
      await revisar(db, atlas, ctx, obtener(db, ctx, r.id as number));
    } catch {
      /* se revisa en la siguiente consulta */
    }
  }
}

function resolverSalida(db: Db, ctx: Contexto, doc: Documento, estadoAtlas: string, autorizo: string | null) {
  if (estadoAtlas === 'APROBADA') return aplicarEnUbicaciones(db, ctx, doc, autorizo);
  if (estadoAtlas === 'RECHAZADA' || estadoAtlas === 'CANCELADA') {
    db.prepare("UPDATE bitacora_documentos SET estado = 'RECHAZADA', error = NULL, sincronizando_desde = NULL WHERE id = ? AND estado <> 'APLICADA'").run(doc.id);
    return;
  }
  throw new Error(`Atlas ONE dejó ${doc.atlas_folio ?? doc.folio} en un estado inesperado (${estadoAtlas}).`);
}

/**
 * Atlas ONE ya movió la existencia: ahora cambian las ubicaciones del WMS.
 * Una sola transacción, y solo la primera vez (dos revisiones a la vez no
 * descuentan doble). Si una ubicación ya no tiene las piezas de una salida, no
 * se fuerza: se avisa y Conciliación mostrará la diferencia.
 */
function aplicarEnUbicaciones(db: Db, ctx: Contexto, doc: Documento, autorizo: string | null) {
  const ts = ahora();
  const quien = nombreUsuario(ctx.usuario);
  enTransaccion(db, () => {
    const ganada = db
      .prepare(
        "UPDATE bitacora_documentos SET estado = 'APLICADA', aplicada_at = ?, autorizo = COALESCE(?, autorizo), error = NULL, sincronizando_desde = NULL WHERE id = ? AND estado <> 'APLICADA'",
      )
      .run(ts, autorizo, doc.id);
    if (Number(ganada.changes) === 0) return;
    const avisos: string[] = [];
    for (const l of doc.lineas) {
      if (l.ubicacion_id == null) continue;
      const c = aCentesimas(l.cantidad);
      if (doc.lado === 'SALIDA') {
        const hay =
          (db.prepare('SELECT cantidad_c FROM existencias_ubicacion WHERE ubicacion_id = ? AND variant_id = ?').get(l.ubicacion_id, l.variant_id) as
            | { cantidad_c: number }
            | undefined)?.cantidad_c ?? 0;
        if (hay < c) {
          avisos.push(`${l.ubicacion} ya no tenía ${l.cantidad} de ${l.nombre}`);
          continue;
        }
      }
      moverExistencia(db, {
        org_id: ctx.sesion.orgId, branch_id: doc.branch_id, ubicacion_id: l.ubicacion_id, variant_id: l.variant_id,
        sku: l.sku, nombre: l.nombre, cantidad_c: doc.lado === 'ENTRADA' ? c : -c,
        tipo: doc.lado, referencia_tipo: 'BITACORA', referencia_id: doc.id, usuario: quien, ts,
      });
    }
    if (avisos.length)
      db.prepare('UPDATE bitacora_documentos SET error = ? WHERE id = ?').run(`No se descontó de la ubicación: ${avisos.join('; ')}. Revisa Conciliación.`, doc.id);
  });
}

/** Autoriza una salida desde el WMS. Atlas ONE decide si este usuario puede. */
export async function autorizar(db: Db, atlas: AtlasClient, ctx: Contexto, id: number): Promise<Documento> {
  const doc = obtener(db, ctx, id);
  if (doc.estado !== 'POR_AUTORIZAR' || doc.atlas_movimiento_id == null) throw new HttpError(409, `${doc.folio} no está por autorizar.`);
  let estado = 'APROBADA';
  try {
    await atlas.aprobar(ctx.sesion, doc.atlas_movimiento_id);
  } catch (e) {
    if (!(e instanceof AtlasError && e.status === 409)) throw e;
    estado = (await atlas.movimiento(ctx.sesion, doc.atlas_movimiento_id)).estado;
    if (estado === 'PENDIENTE') throw e; // p. ej. ya no hay piezas suficientes: se le dice tal cual
  }
  resolverSalida(db, ctx, doc, estado, estado === 'APROBADA' ? nombreUsuario(ctx.usuario) : null);
  return obtener(db, ctx, id);
}

export async function rechazar(db: Db, atlas: AtlasClient, ctx: Contexto, id: number, nota: string): Promise<Documento> {
  const doc = obtener(db, ctx, id);
  if (doc.estado !== 'POR_AUTORIZAR' || doc.atlas_movimiento_id == null) throw new HttpError(409, `${doc.folio} no está por autorizar.`);
  let estado = 'RECHAZADA';
  try {
    await atlas.rechazar(ctx.sesion, doc.atlas_movimiento_id, nota);
  } catch (e) {
    if (!(e instanceof AtlasError && e.status === 409)) throw e;
    estado = (await atlas.movimiento(ctx.sesion, doc.atlas_movimiento_id)).estado;
    if (estado === 'PENDIENTE') throw e;
  }
  resolverSalida(db, ctx, doc, estado, null);
  return obtener(db, ctx, id);
}

/** Descarta un documento que no llegó a mover existencia (quedó en error). */
export async function descartar(db: Db, atlas: AtlasClient, ctx: Contexto, id: number): Promise<Documento> {
  const doc = obtener(db, ctx, id);
  if (doc.estado !== 'ERROR' && doc.estado !== 'PENDIENTE') throw new HttpError(409, `${doc.folio} no se puede descartar en su estado actual.`);
  if (doc.atlas_movimiento_id != null) {
    const mov = await atlas.movimiento(ctx.sesion, doc.atlas_movimiento_id);
    if (mov.estado === 'BORRADOR') await atlas.cancelar(ctx.sesion, doc.atlas_movimiento_id);
    else if (mov.estado !== 'CANCELADA' && mov.estado !== 'RECHAZADA')
      throw new HttpError(409, `${doc.atlas_folio} ya avanzó en Atlas ONE (${mov.estado}). Usa Reintentar para ponerlo al día.`);
  }
  db.prepare("UPDATE bitacora_documentos SET estado = 'CANCELADA', sincronizando_desde = NULL WHERE id = ? AND estado IN ('ERROR', 'PENDIENTE')").run(id);
  return obtener(db, ctx, id);
}

export interface Tarjeta {
  persona: string;
  documentos: Documento[];
  total_entradas: number;
  total_salidas: number;
}

/** Las tarjetas de un día (hora de México), una por persona, más lo que sigue por autorizar. */
export async function dia(db: Db, atlas: AtlasClient, ctx: Contexto, branchId: number, fecha?: string) {
  exigirSucursal(ctx, branchId);
  const f = fecha ?? hoyMx();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new HttpError(400, 'Fecha inválida (AAAA-MM-DD).');
  await revisarPendientes(db, atlas, ctx, branchId);
  await personal.actualizarSiToca(db, atlas, ctx);
  const org = ctx.sesion.orgId;

  const docs = db
    .prepare("SELECT * FROM bitacora_documentos WHERE org_id = ? AND branch_id = ? AND fecha = ? AND estado <> 'CANCELADA' ORDER BY id")
    .all(org, branchId, f)
    .map((r) => aDocumento(db, r));
  const tarjetas = new Map<string, Tarjeta>();
  for (const d of docs) {
    const k = d.persona.toLocaleLowerCase('es');
    let t = tarjetas.get(k);
    if (!t) tarjetas.set(k, (t = { persona: d.persona, documentos: [], total_entradas: 0, total_salidas: 0 }));
    t.documentos.push(d);
    // Los totales son lo que de verdad entró o salió, o va a salir: lo rechazado no cuenta.
    if (d.estado === 'RECHAZADA') continue;
    if (d.lado === 'ENTRADA') t.total_entradas = (aCentesimas(t.total_entradas) + aCentesimas(d.piezas)) / 100;
    else t.total_salidas = (aCentesimas(t.total_salidas) + aCentesimas(d.piezas)) / 100;
  }

  const porAutorizar = db
    .prepare("SELECT * FROM bitacora_documentos WHERE org_id = ? AND branch_id = ? AND estado = 'POR_AUTORIZAR' ORDER BY id")
    .all(org, branchId)
    .map((r) => aDocumento(db, r));
  // Nombres escritos a mano antes (gente que no es del personal: choferes, proveedores).
  const personas = db
    .prepare('SELECT persona FROM bitacora_documentos WHERE org_id = ? AND branch_id = ? AND persona_user_id IS NULL GROUP BY persona COLLATE NOCASE ORDER BY MAX(id) DESC LIMIT 40')
    .all(org, branchId)
    .map((r) => r.persona as string);
  const directorio = personal.listar(db, org);

  return {
    fecha: f,
    hoy: hoyMx(),
    branch_id: branchId,
    tarjetas: [...tarjetas.values()].sort((a, b) => a.persona.localeCompare(b.persona, 'es')),
    por_autorizar: porAutorizar,
    personas,
    personal: directorio.personas,
    personal_actualizado: directorio.actualizado,
    puede_actualizar_personal: personal.puedeActualizar(ctx),
  };
}

/** Atlas ONE no sabe de ubicaciones: recibe una línea por variante con la suma. */
function agrupar(lineas: LineaDocumento[]) {
  const m = new Map<string, number>();
  for (const l of lineas) m.set(l.variant_id, (m.get(l.variant_id) ?? 0) + aCentesimas(l.cantidad));
  return [...m].map(([variant_id, c]) => ({ variant_id, cantidad: (c / 100).toFixed(2) }));
}

const notasAtlas = (d: Documento) =>
  [`WMS ${d.folio}`, `Bitácora de ${d.persona}`, d.notas].filter(Boolean).join(' · ').slice(0, 500);

const motivoAtlas = (d: Documento) => [`Salida a ${d.persona}`, d.motivo].filter(Boolean).join(' · ').slice(0, 300);
