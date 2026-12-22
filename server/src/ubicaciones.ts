import { z } from 'zod';
import { HttpError, exigirSucursal, nombreUsuario, type Contexto } from './auth.ts';
import { ahora, enTransaccion, type Db } from './db.ts';

export const TIPOS_UBICACION = ['RACK', 'PISO', 'RECEPCION'] as const;

const parte = z.string().trim().max(10).regex(/^[A-Za-z0-9]+$/, 'Solo letras y números.');

export const UbicacionIn = z.object({
  branch_id: z.number().int().positive(),
  zona: parte.min(1),
  rack: parte.optional(),
  nivel: parte.optional(),
  posicion: parte.optional(),
  tipo: z.enum(TIPOS_UBICACION).default('RACK'),
  /** Si no viene se arma con zona-rack-nivel-posición. */
  codigo: z.string().trim().min(1).max(40).optional(),
});

export const LoteIn = z.object({
  branch_id: z.number().int().positive(),
  zona: parte.min(1),
  rack_desde: z.number().int().min(1).max(999),
  rack_hasta: z.number().int().min(1).max(999),
  niveles: z.number().int().min(1).max(20),
  posiciones: z.number().int().min(1).max(50),
  /** `estante`: PLANTA-E04-N02-P03 (planta, estante, nivel desde abajo, posición de izquierda a derecha). */
  formato: z.enum(['corto', 'estante']).default('corto'),
});

/** Un estante del croquis con sus niveles y posiciones: PLANTA-ESTANTE-N02-P03. */
export const EstanteIn = z.object({
  branch_id: z.number().int().positive(),
  zona: parte.min(1),
  rack: parte.min(1),
  niveles: z.number().int().min(1).max(20),
  posiciones: z.number().int().min(1).max(50),
});

export const MAX_LOTE = 2000;

export interface Ubicacion {
  id: number;
  branch_id: number;
  codigo: string;
  zona: string;
  rack: string | null;
  nivel: string | null;
  posicion: string | null;
  tipo: string;
  activa: boolean;
  piezas: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function armarCodigo(u: { zona: string; rack?: string; nivel?: string; posicion?: string }) {
  return [u.zona, u.rack, u.nivel, u.posicion].filter(Boolean).join('-').toUpperCase();
}

const SELECT = `
  SELECT u.id, u.branch_id, u.codigo, u.zona, u.rack, u.nivel, u.posicion, u.tipo, u.activa,
         COALESCE((SELECT SUM(e.cantidad_c) FROM existencias_ubicacion e WHERE e.ubicacion_id = u.id), 0) AS piezas_c
  FROM ubicaciones u`;

function aUbicacion(r: Record<string, unknown>): Ubicacion {
  return {
    id: r.id as number,
    branch_id: r.branch_id as number,
    codigo: r.codigo as string,
    zona: r.zona as string,
    rack: (r.rack as string) ?? null,
    nivel: (r.nivel as string) ?? null,
    posicion: (r.posicion as string) ?? null,
    tipo: r.tipo as string,
    activa: r.activa === 1,
    piezas: (r.piezas_c as number) / 100,
  };
}

export function listar(db: Db, ctx: Contexto, branchId: number, soloActivas = false): Ubicacion[] {
  exigirSucursal(ctx, branchId);
  const filas = db
    .prepare(`${SELECT} WHERE u.org_id = ? AND u.branch_id = ? ${soloActivas ? 'AND u.activa = 1' : ''} ORDER BY u.codigo`)
    .all(ctx.sesion.orgId, branchId);
  return filas.map(aUbicacion);
}

export function obtener(db: Db, ctx: Contexto, id: number): Ubicacion {
  const r = db.prepare(`${SELECT} WHERE u.id = ? AND u.org_id = ?`).get(id, ctx.sesion.orgId);
  if (!r) throw new HttpError(404, 'Ubicación no encontrada.');
  const u = aUbicacion(r);
  exigirSucursal(ctx, u.branch_id);
  return u;
}

export function crear(db: Db, ctx: Contexto, body: z.infer<typeof UbicacionIn>): Ubicacion {
  exigirSucursal(ctx, body.branch_id);
  const codigo = (body.codigo ?? armarCodigo(body)).toUpperCase();
  const existe = db
    .prepare('SELECT 1 FROM ubicaciones WHERE org_id = ? AND branch_id = ? AND codigo = ?')
    .get(ctx.sesion.orgId, body.branch_id, codigo);
  if (existe) throw new HttpError(409, `Ya existe la ubicación ${codigo}.`);
  const r = db
    .prepare(
      `INSERT INTO ubicaciones (org_id, branch_id, codigo, zona, rack, nivel, posicion, tipo, creado_por, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ctx.sesion.orgId, body.branch_id, codigo, body.zona.toUpperCase(),
      body.rack ?? null, body.nivel ?? null, body.posicion ?? null, body.tipo,
      nombreUsuario(ctx.usuario), ahora(),
    );
  return obtener(db, ctx, Number(r.lastInsertRowid));
}

/** Da de alta un bloque de racks completo. Las que ya existen se saltan. */
export function crearLote(db: Db, ctx: Contexto, b: z.infer<typeof LoteIn>) {
  exigirSucursal(ctx, b.branch_id);
  if (b.rack_hasta < b.rack_desde) throw new HttpError(422, 'El rack final debe ser mayor o igual al inicial.');
  const total = (b.rack_hasta - b.rack_desde + 1) * b.niveles * b.posiciones;
  if (total > MAX_LOTE) throw new HttpError(422, `Son ${total} ubicaciones; el máximo por lote es ${MAX_LOTE}.`);
  const zona = b.zona.toUpperCase();
  const ins = db.prepare(
    `INSERT OR IGNORE INTO ubicaciones (org_id, branch_id, codigo, zona, rack, nivel, posicion, tipo, creado_por, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'RACK', ?, ?)`,
  );
  const quien = nombreUsuario(ctx.usuario);
  const ts = ahora();
  let creadas = 0;
  enTransaccion(db, () => {
    for (let r = b.rack_desde; r <= b.rack_hasta; r++)
      for (let n = 1; n <= b.niveles; n++)
        for (let p = 1; p <= b.posiciones; p++) {
          const rack = b.formato === 'estante' ? `E${pad(r)}` : pad(r);
          const codigo = b.formato === 'estante' ? `${zona}-${rack}-N${pad(n)}-P${pad(p)}` : armarCodigo({ zona, rack, nivel: String(n), posicion: String(p) });
          creadas += Number(ins.run(ctx.sesion.orgId, b.branch_id, codigo, zona, rack, String(n), String(p), quien, ts).changes);
        }
  });
  return { creadas, existentes: total - creadas };
}

/**
 * Da de alta las ubicaciones de un estante. Las que ya existen se saltan, así
 * que también sirve para agregarle niveles o posiciones a uno que ya tiene.
 */
export function crearEstante(db: Db, ctx: Contexto, b: z.infer<typeof EstanteIn>) {
  exigirSucursal(ctx, b.branch_id);
  const zona = b.zona.toUpperCase();
  const rack = b.rack.toUpperCase();
  const ins = db.prepare(
    `INSERT OR IGNORE INTO ubicaciones (org_id, branch_id, codigo, zona, rack, nivel, posicion, tipo, creado_por, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'RACK', ?, ?)`,
  );
  const quien = nombreUsuario(ctx.usuario);
  const ts = ahora();
  let creadas = 0;
  enTransaccion(db, () => {
    for (let n = 1; n <= b.niveles; n++)
      for (let p = 1; p <= b.posiciones; p++)
        creadas += Number(ins.run(ctx.sesion.orgId, b.branch_id, `${zona}-${rack}-N${pad(n)}-P${pad(p)}`, zona, rack, String(n), String(p), quien, ts).changes);
  });
  return { creadas, existentes: b.niveles * b.posiciones - creadas };
}

export function cambiarActiva(db: Db, ctx: Contexto, id: number, activa: boolean): Ubicacion {
  const u = obtener(db, ctx, id);
  if (!activa && u.piezas > 0) throw new HttpError(409, `${u.codigo} tiene ${u.piezas} piezas; vacíala antes de desactivarla.`);
  db.prepare('UPDATE ubicaciones SET activa = ? WHERE id = ?').run(activa ? 1 : 0, id);
  return obtener(db, ctx, id);
}
