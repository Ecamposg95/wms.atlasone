import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

// getBuiltinModule y no un import: Vite (pruebas) no reconoce 'node:sqlite' como módulo de Node.
const sqlite = process.getBuiltinModule('node:sqlite');

/**
 * Datos propios del WMS. Lo que ya existe en Atlas ONE (catálogo, sucursales,
 * existencia total por sucursal, usuarios) NO se copia aquí: se pide a su API.
 *
 * Cantidades en centésimas (INTEGER): Atlas ONE usa Numeric(10,2) y así no hay
 * errores de redondeo al sumar.
 */
const MIGRACIONES: string[] = [
  `
  CREATE TABLE ubicaciones (
    id          INTEGER PRIMARY KEY,
    org_id      INTEGER NOT NULL,
    branch_id   INTEGER NOT NULL,
    codigo      TEXT    NOT NULL,
    zona        TEXT    NOT NULL,
    rack        TEXT,
    nivel       TEXT,
    posicion    TEXT,
    tipo        TEXT    NOT NULL DEFAULT 'RACK',
    activa      INTEGER NOT NULL DEFAULT 1,
    creado_por  TEXT,
    created_at  TEXT    NOT NULL,
    UNIQUE (org_id, branch_id, codigo)
  );

  CREATE TABLE recepciones (
    id                  INTEGER PRIMARY KEY,
    org_id              INTEGER NOT NULL,
    branch_id           INTEGER NOT NULL,
    folio               TEXT    NOT NULL,
    clave               TEXT    NOT NULL,
    proveedor           TEXT,
    referencia          TEXT,
    notas               TEXT,
    estado              TEXT    NOT NULL,
    atlas_movimiento_id INTEGER,
    atlas_folio         TEXT,
    error               TEXT,
    intentos            INTEGER NOT NULL DEFAULT 0,
    sincronizando_desde TEXT,
    usuario_id          INTEGER,
    usuario             TEXT,
    created_at          TEXT    NOT NULL,
    aplicada_at         TEXT,
    UNIQUE (org_id, clave),
    UNIQUE (org_id, folio)
  );

  CREATE TABLE recepcion_lineas (
    id             INTEGER PRIMARY KEY,
    recepcion_id   INTEGER NOT NULL REFERENCES recepciones(id),
    ubicacion_id   INTEGER NOT NULL REFERENCES ubicaciones(id),
    variant_id     TEXT    NOT NULL,
    sku            TEXT,
    nombre         TEXT    NOT NULL,
    cantidad_c     INTEGER NOT NULL CHECK (cantidad_c > 0),
    costo_c        INTEGER
  );
  CREATE INDEX ix_lineas_recepcion ON recepcion_lineas (recepcion_id);

  CREATE TABLE existencias_ubicacion (
    org_id        INTEGER NOT NULL,
    branch_id     INTEGER NOT NULL,
    ubicacion_id  INTEGER NOT NULL REFERENCES ubicaciones(id),
    variant_id    TEXT    NOT NULL,
    sku           TEXT,
    nombre        TEXT    NOT NULL,
    cantidad_c    INTEGER NOT NULL,
    updated_at    TEXT    NOT NULL,
    PRIMARY KEY (ubicacion_id, variant_id)
  );
  CREATE INDEX ix_exist_branch ON existencias_ubicacion (org_id, branch_id);

  -- Bitácora: cada cambio de existencia por ubicación, con su origen.
  CREATE TABLE movimientos_ubicacion (
    id              INTEGER PRIMARY KEY,
    org_id          INTEGER NOT NULL,
    branch_id       INTEGER NOT NULL,
    ubicacion_id    INTEGER NOT NULL,
    variant_id      TEXT    NOT NULL,
    tipo            TEXT    NOT NULL,
    cantidad_c      INTEGER NOT NULL,
    saldo_c         INTEGER NOT NULL,
    referencia_tipo TEXT    NOT NULL,
    referencia_id   INTEGER NOT NULL,
    usuario         TEXT,
    created_at      TEXT    NOT NULL
  );
  CREATE INDEX ix_mov_ubicacion ON movimientos_ubicacion (ubicacion_id, created_at);
  `,
  // 2: conciliación contra Atlas ONE. Cada ajuste guarda las dos existencias
  // que vio al hacerse, para poder explicarlo después.
  `
  CREATE TABLE ajustes_conciliacion (
    id            INTEGER PRIMARY KEY,
    org_id        INTEGER NOT NULL,
    branch_id     INTEGER NOT NULL,
    ubicacion_id  INTEGER NOT NULL REFERENCES ubicaciones(id),
    variant_id    TEXT    NOT NULL,
    tipo          TEXT    NOT NULL CHECK (tipo IN ('ACOMODO', 'BAJA')),
    cantidad_c    INTEGER NOT NULL CHECK (cantidad_c > 0),
    atlas_c       INTEGER NOT NULL,
    wms_c         INTEGER NOT NULL,
    nota          TEXT,
    usuario       TEXT,
    created_at    TEXT    NOT NULL
  );
  CREATE INDEX ix_ajustes_branch ON ajustes_conciliacion (org_id, branch_id, created_at);
  `,
  // 3: bitácora de bodega (tarjeta por persona y día). Un documento por lado
  // de la tarjeta; cada uno es un movimiento en Atlas ONE.
  `
  CREATE TABLE bitacora_documentos (
    id                   INTEGER PRIMARY KEY,
    org_id               INTEGER NOT NULL,
    branch_id            INTEGER NOT NULL,
    folio                TEXT    NOT NULL,
    clave                TEXT    NOT NULL,
    lado                 TEXT    NOT NULL CHECK (lado IN ('ENTRADA', 'SALIDA')),
    persona              TEXT    NOT NULL,
    fecha                TEXT    NOT NULL,
    tipo_salida          TEXT,
    motivo               TEXT,
    notas                TEXT,
    estado               TEXT    NOT NULL,
    atlas_movimiento_id  INTEGER,
    atlas_folio          TEXT,
    error                TEXT,
    intentos             INTEGER NOT NULL DEFAULT 0,
    sincronizando_desde  TEXT,
    usuario_id           INTEGER,
    usuario              TEXT,
    autorizo             TEXT,
    created_at           TEXT    NOT NULL,
    aplicada_at          TEXT,
    UNIQUE (org_id, clave, lado),
    UNIQUE (org_id, folio)
  );
  CREATE INDEX ix_bitacora_dia ON bitacora_documentos (org_id, branch_id, fecha);
  CREATE INDEX ix_bitacora_estado ON bitacora_documentos (org_id, branch_id, estado);

  CREATE TABLE bitacora_lineas (
    id            INTEGER PRIMARY KEY,
    documento_id  INTEGER NOT NULL REFERENCES bitacora_documentos(id),
    ubicacion_id  INTEGER REFERENCES ubicaciones(id),
    variant_id    TEXT    NOT NULL,
    sku           TEXT,
    nombre        TEXT    NOT NULL,
    cantidad_c    INTEGER NOT NULL CHECK (cantidad_c > 0)
  );
  CREATE INDEX ix_bitacora_lineas ON bitacora_lineas (documento_id);
  `,
  // 4: directorio de personal (copia mínima de los usuarios de Atlas ONE) para
  // elegir a la persona de una tarjeta. Sin usuario de acceso ni PIN.
  `
  CREATE TABLE personal (
    org_id      INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    nombre      TEXT    NOT NULL,
    rol         TEXT    NOT NULL,
    branch_id   INTEGER,
    activo      INTEGER NOT NULL DEFAULT 1,
    updated_at  TEXT    NOT NULL,
    PRIMARY KEY (org_id, user_id)
  );
  ALTER TABLE bitacora_documentos ADD COLUMN persona_user_id INTEGER;
  `,
];

export type Db = DatabaseSync;

export function abrirDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new sqlite.DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrar(db);
  return db;
}

function migrar(db: Db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const fila = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
  let version = fila?.version ?? 0;
  if (!fila) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
  for (; version < MIGRACIONES.length; version++) {
    enTransaccion(db, () => {
      db.exec(MIGRACIONES[version]);
      db.prepare('UPDATE schema_version SET version = ?').run(version + 1);
    });
  }
}

export function enTransaccion<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const ahora = () => new Date().toISOString();

/** 2.5 → 250. Rechaza más de dos decimales en vez de redondear en silencio. */
export function aCentesimas(n: number): number {
  const c = Math.round(n * 100);
  if (Math.abs(c - n * 100) > 1e-6) throw new Error('Máximo dos decimales.');
  return c;
}

export const deCentesimas = (c: number) => c / 100;
