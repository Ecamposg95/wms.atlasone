import { z } from 'zod';
import { HttpError, exigirSucursal, nombreUsuario, type Contexto } from './auth.ts';
import { ahora, type Db } from './db.ts';

/**
 * Croquis de la bodega: por planta, dónde está cada estante y las referencias
 * (escalera, escritorio). Es un dibujo sin escala en unidades de cuadrícula;
 * la mercancía sigue viviendo en `ubicaciones`. Un estante del croquis se
 * enlaza con sus ubicaciones por planta (zona) y código (rack): P01 + E04.
 */
const codigo = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,10}$/, 'Solo letras y números, hasta 10.');
const medida = z.number().int().min(0).max(400);

const Elemento = z.object({
  tipo: z.enum(['estante', 'escalera', 'escritorio', 'referencia']),
  /** En un estante, su código (E04). En lo demás, el texto que se muestra. */
  codigo: z.string().trim().min(1).max(24),
  x: medida,
  y: medida,
  w: medida.min(2),
  h: medida.min(2),
});

export const PlanoIn = z.object({
  branch_id: z.number().int().positive(),
  plantas: z
    .array(
      z.object({
        codigo,
        nombre: z.string().trim().min(1).max(40),
        elementos: z.array(Elemento).max(200),
      }),
    )
    .min(1)
    .max(10),
});
export type Plano = Omit<z.infer<typeof PlanoIn>, 'branch_id'>;

export function obtener(db: Db, ctx: Contexto, branchId: number) {
  exigirSucursal(ctx, branchId);
  const r = db.prepare('SELECT datos, actualizado_por, updated_at FROM planos WHERE org_id = ? AND branch_id = ?').get(ctx.sesion.orgId, branchId) as
    | { datos: string; actualizado_por: string; updated_at: string }
    | undefined;
  if (!r) return { branch_id: branchId, plantas: [] as Plano['plantas'], actualizado_por: null, updated_at: null };
  return { branch_id: branchId, ...(JSON.parse(r.datos) as Plano), actualizado_por: r.actualizado_por, updated_at: r.updated_at };
}

export function guardar(db: Db, ctx: Contexto, b: z.infer<typeof PlanoIn>) {
  exigirSucursal(ctx, b.branch_id);
  const plantas = new Set<string>();
  for (const p of b.plantas) {
    if (plantas.has(p.codigo)) throw new HttpError(422, `La planta ${p.codigo} está repetida.`);
    plantas.add(p.codigo);
    const estantes = new Set<string>();
    for (const e of p.elementos) {
      if (e.tipo !== 'estante') continue;
      const c = e.codigo.toUpperCase();
      if (!/^[A-Z0-9]{1,10}$/.test(c)) throw new HttpError(422, `El código de estante «${e.codigo}» solo lleva letras y números.`);
      if (estantes.has(c)) throw new HttpError(422, `El estante ${c} está repetido en ${p.codigo}.`);
      estantes.add(c);
      e.codigo = c;
    }
  }
  db.prepare(
    `INSERT INTO planos (org_id, branch_id, datos, actualizado_por, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (org_id, branch_id) DO UPDATE SET datos = excluded.datos, actualizado_por = excluded.actualizado_por, updated_at = excluded.updated_at`,
  ).run(ctx.sesion.orgId, b.branch_id, JSON.stringify({ plantas: b.plantas }), nombreUsuario(ctx.usuario), ahora());
  return obtener(db, ctx, b.branch_id);
}
