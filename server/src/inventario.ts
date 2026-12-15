import { HttpError } from './auth.ts';
import type { Db } from './db.ts';

/**
 * Único lugar que cambia `existencias_ubicacion`. Todo cambio deja su renglón
 * en `movimientos_ubicacion` con el saldo resultante. Debe llamarse dentro de
 * una transacción.
 */
export interface Cambio {
  org_id: number;
  branch_id: number;
  ubicacion_id: number;
  variant_id: string;
  sku: string | null;
  nombre: string;
  /** Centésimas; negativo descuenta. */
  cantidad_c: number;
  tipo: 'ENTRADA' | 'SALIDA' | 'ACOMODO' | 'BAJA' | 'CONTEO';
  referencia_tipo: 'RECEPCION' | 'CONCILIACION' | 'BITACORA' | 'CONTEO' | 'REACOMODO' | 'TRASPASO';
  referencia_id: number;
  usuario: string;
  ts: string;
}

export function moverExistencia(db: Db, c: Cambio): number {
  const saldo = (
    db
      .prepare(
        `INSERT INTO existencias_ubicacion (org_id, branch_id, ubicacion_id, variant_id, sku, nombre, cantidad_c, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (ubicacion_id, variant_id) DO UPDATE SET
           cantidad_c = cantidad_c + excluded.cantidad_c,
           sku = COALESCE(excluded.sku, sku), nombre = excluded.nombre, updated_at = excluded.updated_at
         RETURNING cantidad_c`,
      )
      .get(c.org_id, c.branch_id, c.ubicacion_id, c.variant_id, c.sku, c.nombre, c.cantidad_c, c.ts) as { cantidad_c: number }
  ).cantidad_c;
  // Lanzar aquí deshace la transacción completa del llamador.
  if (saldo < 0) throw new HttpError(422, 'La ubicación no tiene tantas piezas de ese producto.');
  db.prepare(
    `INSERT INTO movimientos_ubicacion
       (org_id, branch_id, ubicacion_id, variant_id, tipo, cantidad_c, saldo_c, referencia_tipo, referencia_id, usuario, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(c.org_id, c.branch_id, c.ubicacion_id, c.variant_id, c.tipo, c.cantidad_c, saldo, c.referencia_tipo, c.referencia_id, c.usuario, c.ts);
  return saldo;
}
