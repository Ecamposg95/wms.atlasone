import type { AtlasClient } from './atlas.ts';
import { exigirSucursal, type Contexto } from './auth.ts';
import { calcular } from './conciliacion.ts';
import { deCentesimas, type Db } from './db.ts';
import * as movimientos from './movimientos.ts';

/**
 * Inicio: lo que espera a alguien en la sucursal y lo que se movió hoy.
 * Solo lectura. Lo del WMS sale de su base; lo que depende de Atlas ONE
 * (traspasos y conciliación) viene aparte y, si Atlas ONE no responde, llega
 * en `null` con el motivo: el resto de la pantalla no se cae por eso.
 */
export async function resumen(db: Db, atlas: AtlasClient, ctx: Contexto, branchId: number, tzMin?: number) {
  exigirSucursal(ctx, branchId);
  const org = ctx.sesion.orgId;
  const uno = (sql: string, ...args: (string | number)[]) => db.prepare(sql).get(org, branchId, ...args) as Record<string, number>;
  const cuenta = (tabla: string, donde: string) => uno(`SELECT COUNT(*) AS n FROM ${tabla} WHERE org_id = ? AND branch_id = ? AND ${donde}`).n;

  // Inicio del día en la zona del navegador (`tz` = minutos al oeste de UTC).
  const tz = Number.isFinite(tzMin) ? Math.max(-840, Math.min(840, Math.round(tzMin!))) : 0;
  const local = new Date(Date.now() - tz * 60_000);
  const desde = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + tz * 60_000).toISOString();
  const h = uno(
    `SELECT COUNT(*) AS movimientos,
       COALESCE(SUM(CASE WHEN referencia_tipo <> 'REACOMODO' AND cantidad_c > 0 THEN cantidad_c END), 0) AS entraron_c,
       COALESCE(SUM(CASE WHEN referencia_tipo <> 'REACOMODO' AND cantidad_c < 0 THEN -cantidad_c END), 0) AS salieron_c,
       COALESCE(SUM(CASE WHEN referencia_tipo = 'REACOMODO' AND cantidad_c > 0 THEN cantidad_c END), 0) AS reacomodadas_c
     FROM movimientos_ubicacion WHERE org_id = ? AND branch_id = ? AND created_at >= ?`,
    desde,
  );
  const b = uno(
    `SELECT (SELECT COUNT(*) FROM ubicaciones WHERE org_id = ?1 AND branch_id = ?2 AND activa = 1) AS ubicaciones,
            COUNT(DISTINCT ubicacion_id) AS ocupadas, COUNT(DISTINCT variant_id) AS productos, COALESCE(SUM(cantidad_c), 0) AS piezas_c
     FROM existencias_ubicacion WHERE org_id = ?1 AND branch_id = ?2 AND cantidad_c > 0`,
  );

  const deAtlas = async <T>(fn: () => Promise<T>): Promise<{ dato: T | null; error: string | null }> => {
    try {
      return { dato: await fn(), error: null };
    } catch (e) {
      return { dato: null, error: (e as Error).message };
    }
  };
  const [tras, conc] = await Promise.all([
    deAtlas(async () => {
      const items = (await atlas.traspasos(ctx.sesion, branchId)).items;
      return {
        por_recibir: items.filter((m) => m.estado === 'EN_TRANSITO' && m.destino_branch_id === branchId).length,
        en_camino: items.filter((m) => m.estado === 'EN_TRANSITO' && m.branch_id === branchId).length,
        con_diferencia: items.filter((m) => m.estado === 'CON_DIFERENCIA').length,
      };
    }),
    deAtlas(async () => {
      const filas = [...(await calcular(db, atlas, ctx, branchId)).values()];
      const suma = (fn: (d: number) => number) => deCentesimas(filas.reduce((s, f) => s + fn(f.atlas_c - f.wms_c), 0));
      return {
        con_diferencia: filas.filter((f) => f.atlas_c !== f.wms_c).length,
        sin_ubicar: suma((d) => Math.max(d, 0)),
        de_mas: suma((d) => Math.max(-d, 0)),
      };
    }),
  ]);

  return {
    hoy: {
      movimientos: h.movimientos,
      entraron: deCentesimas(h.entraron_c),
      salieron: deCentesimas(h.salieron_c),
      reacomodadas: deCentesimas(h.reacomodadas_c),
    },
    bodega: { ubicaciones: b.ubicaciones, ocupadas: b.ocupadas, productos: b.productos, piezas: deCentesimas(b.piezas_c) },
    pendientes: {
      bitacora_error: cuenta('bitacora_documentos', "estado IN ('ERROR', 'PENDIENTE')"),
      bitacora_por_autorizar: cuenta('bitacora_documentos', "estado = 'POR_AUTORIZAR'"),
      recepciones_sin_aplicar: cuenta('recepciones', "estado IN ('ERROR', 'PENDIENTE')"),
      conteos_abiertos: cuenta('conteos', "estado = 'ABIERTO'"),
      conteos_por_aplicar: cuenta('conteos', "estado = 'CERRADO'"),
      ajustes_por_verificar: cuenta('conteo_ajustes_atlas', "estado = 'ENVIANDO'"),
    },
    traspasos: tras.dato,
    conciliacion: conc.dato,
    atlas_error: tras.error ?? conc.error,
    recientes: movimientos.listar(db, ctx, { branch_id: branchId, limit: 6 }).items,
  };
}
