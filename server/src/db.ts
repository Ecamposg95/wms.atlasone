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
  // 5: conteo físico por ubicación (propio del WMS).
  `
  CREATE TABLE conteos (
    id            INTEGER PRIMARY KEY,
    org_id        INTEGER NOT NULL,
    branch_id     INTEGER NOT NULL,
    folio         TEXT    NOT NULL,
    alcance       TEXT    NOT NULL,
    a_ciegas      INTEGER NOT NULL DEFAULT 1,
    notas         TEXT,
    estado        TEXT    NOT NULL CHECK (estado IN ('ABIERTO', 'CERRADO', 'APLICADO', 'CANCELADO')),
    usuario       TEXT,
    created_at    TEXT    NOT NULL,
    cerrado_at    TEXT,
    aplicado_at   TEXT,
    aplicado_por  TEXT
  );
  CREATE INDEX ix_conteos ON conteos (org_id, branch_id, id);
  CREATE TABLE conteo_ubicaciones (
    conteo_id     INTEGER NOT NULL REFERENCES conteos (id),
    ubicacion_id  INTEGER NOT NULL REFERENCES ubicaciones (id),
    contada       INTEGER NOT NULL DEFAULT 0,
    contada_por   TEXT,
    contada_at    TEXT,
    PRIMARY KEY (conteo_id, ubicacion_id)
  );
  CREATE TABLE conteo_lineas (
    id            INTEGER PRIMARY KEY,
    conteo_id     INTEGER NOT NULL REFERENCES conteos (id),
    ubicacion_id  INTEGER NOT NULL,
    variant_id    TEXT    NOT NULL,
    sku           TEXT,
    nombre        TEXT    NOT NULL,
    esperado_c    INTEGER NOT NULL DEFAULT 0,
    contado_c     INTEGER,
    resultado     TEXT,
    UNIQUE (conteo_id, ubicacion_id, variant_id)
  );
  `,
  // 6: llave de idempotencia de los traspasos enviados (el documento vive en Atlas ONE).
  `
  CREATE TABLE traspasos_envios (
    org_id      INTEGER NOT NULL,
    clave       TEXT    NOT NULL,
    atlas_id    INTEGER NOT NULL,
    created_at  TEXT    NOT NULL,
    PRIMARY KEY (org_id, clave)
  );
  `,
  // 7: reacomodos entre ubicaciones (solo WMS).
  `
  CREATE TABLE reacomodos (
    id          INTEGER PRIMARY KEY,
    org_id      INTEGER NOT NULL,
    branch_id   INTEGER NOT NULL,
    origen_id   INTEGER NOT NULL REFERENCES ubicaciones(id),
    destino_id  INTEGER NOT NULL REFERENCES ubicaciones(id),
    nota        TEXT,
    usuario     TEXT,
    clave       TEXT,
    created_at  TEXT    NOT NULL
  );
  CREATE UNIQUE INDEX ux_reacomodos_clave ON reacomodos (org_id, clave) WHERE clave IS NOT NULL;
  CREATE INDEX ix_reacomodos_sucursal ON reacomodos (org_id, branch_id, id);
  CREATE TABLE reacomodo_lineas (
    reacomodo_id INTEGER NOT NULL REFERENCES reacomodos(id),
    variant_id   TEXT    NOT NULL,
    sku          TEXT,
    nombre       TEXT    NOT NULL,
    cantidad_c   INTEGER NOT NULL CHECK (cantidad_c > 0)
  );
  CREATE INDEX ix_reacomodo_lineas ON reacomodo_lineas (reacomodo_id);
  `,
  // 8: marca de que las ubicaciones de un traspaso ya se movieron (una vez por lado).
  `
  CREATE TABLE traspasos_ubicaciones (
    org_id      INTEGER NOT NULL,
    atlas_id    INTEGER NOT NULL,
    lado        TEXT    NOT NULL CHECK (lado IN ('ENVIO', 'RECIBO')),
    created_at  TEXT    NOT NULL,
    PRIMARY KEY (org_id, atlas_id, lado)
  );
  `,
  // 9: ajustes de existencia mandados a Atlas ONE desde un conteo (uno por conteo y producto).
  `
  CREATE TABLE conteo_ajustes_atlas (
    id              INTEGER PRIMARY KEY,
    org_id          INTEGER NOT NULL,
    branch_id       INTEGER NOT NULL,
    conteo_id       INTEGER NOT NULL REFERENCES conteos (id),
    variant_id      TEXT    NOT NULL,
    sku             TEXT,
    nombre          TEXT    NOT NULL,
    cantidad_c      INTEGER NOT NULL,
    estado          TEXT    NOT NULL CHECK (estado IN ('ENVIANDO', 'HECHO')),
    referencia      TEXT    NOT NULL,
    atlas_mov_id    INTEGER,
    atlas_despues_c INTEGER,
    detalle         TEXT,
    usuario         TEXT    NOT NULL,
    created_at      TEXT    NOT NULL,
    hecho_at        TEXT,
    UNIQUE (conteo_id, variant_id)
  );
  `,
  // 10: croquis de la bodega por sucursal (plantas, estantes y referencias), como JSON.
  `
  CREATE TABLE planos (
    org_id          INTEGER NOT NULL,
    branch_id       INTEGER NOT NULL,
    datos           TEXT    NOT NULL,
    actualizado_por TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL,
    PRIMARY KEY (org_id, branch_id)
  );
  `,
  // 11: libreta de bodega: apuntes gruesos de entradas y salidas (prenda, marca, piezas). No mueven existencia.
  `
  CREATE TABLE libreta_apuntes (
    id          INTEGER PRIMARY KEY,
    org_id      INTEGER NOT NULL,
    branch_id   INTEGER NOT NULL,
    fecha       TEXT    NOT NULL,
    sentido     TEXT    NOT NULL CHECK (sentido IN ('ENTRADA', 'SALIDA')),
    prenda      TEXT    NOT NULL,
    marca       TEXT,
    cantidad    INTEGER NOT NULL CHECK (cantidad > 0),
    persona     TEXT,
    nota        TEXT,
    usuario     TEXT    NOT NULL,
    clave       TEXT    NOT NULL,
    created_at  TEXT    NOT NULL,
    anulado_at  TEXT,
    anulado_por TEXT
  );
  CREATE UNIQUE INDEX ux_libreta_clave ON libreta_apuntes (org_id, clave);
  CREATE INDEX ix_libreta_dia ON libreta_apuntes (org_id, branch_id, fecha);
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
