/** Configuración por variables de entorno. */
export interface Config {
  /** Base de la API de Atlas ONE, sin `/api` al final. */
  atlasUrl: string;
  /** Host con el que se presenta a Atlas ONE (ver transporte.ts); vacío = el de la URL. */
  atlasHost: string;
  port: number;
  /** Archivo SQLite del WMS (`:memory:` en pruebas). */
  dbPath: string;
  /** Carpeta con el frontend construido; si existe, el servidor también la sirve. */
  staticDir: string;
  /** Carpeta de respaldos diarios; vacía = sin respaldos automáticos. */
  respaldosDir: string;
  /** Respaldos diarios que se conservan. */
  respaldosConservar: number;
  /** Hay credencial de Claude: se activa la lectura de etiquetas con foto. */
  lectorEtiquetas: boolean;
  /** Commit desplegado, para /api/salud. */
  version: string;
}

export function leerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    atlasUrl: (env.ATLAS_API_URL ?? 'http://localhost:8000').replace(/\/+$/, ''),
    atlasHost: env.ATLAS_HOST ?? '',
    port: Number(env.PORT ?? 8787),
    dbPath: env.WMS_DB_PATH ?? 'data/wms.db',
    staticDir: env.WMS_STATIC_DIR ?? 'dist',
    respaldosDir: env.WMS_RESPALDOS_DIR ?? '',
    respaldosConservar: Number(env.WMS_RESPALDOS_CONSERVAR ?? 14),
    lectorEtiquetas: !!env.ANTHROPIC_API_KEY,
    version: env.WMS_VERSION ?? 'desarrollo',
  };
}
