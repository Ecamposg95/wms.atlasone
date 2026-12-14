/** Configuración por variables de entorno. */
export interface Config {
  /** Base de la API de Atlas ONE, sin `/api` al final. */
  atlasUrl: string;
  port: number;
  /** Archivo SQLite del WMS (`:memory:` en pruebas). */
  dbPath: string;
  /** Carpeta con el frontend construido; si existe, el servidor también la sirve. */
  staticDir: string;
}

export function leerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    atlasUrl: (env.ATLAS_API_URL ?? 'http://localhost:8000').replace(/\/+$/, ''),
    port: Number(env.PORT ?? 8787),
    dbPath: env.WMS_DB_PATH ?? 'data/wms.db',
    staticDir: env.WMS_STATIC_DIR ?? 'dist',
  };
}
