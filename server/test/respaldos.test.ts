import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { abrirDb } from '../src/db.ts';
import { podar, respaldar } from '../src/respaldos.ts';

const sqlite = process.getBuiltinModule('node:sqlite');

describe('respaldos', () => {
  it('copia la base completa y se puede abrir', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wms-resp-'));
    const db = abrirDb(join(dir, 'wms.db'));
    db.prepare("INSERT INTO ubicaciones (org_id, branch_id, codigo, zona, created_at) VALUES (1, 10, 'A-01', 'A', 'x')").run();
    const archivo = respaldar(db, join(dir, 'respaldos'));
    respaldar(db, join(dir, 'respaldos')); // el mismo día se reemplaza, no falla
    const copia = new sqlite.DatabaseSync(archivo, { readOnly: true });
    expect(copia.prepare('SELECT codigo FROM ubicaciones').all()).toEqual([{ codigo: 'A-01' }]);
    copia.close();
  });

  it('poda los diarios más viejos y respeta otros archivos', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wms-poda-'));
    for (const d of ['20261201', '20261202', '20261203', '20261204']) writeFileSync(join(dir, `wms-${d}.db`), '');
    writeFileSync(join(dir, 'wms-20261202-antes-de-migrar.db'), '');
    podar(dir, 2);
    expect(readdirSync(dir).sort()).toEqual(['wms-20261202-antes-de-migrar.db', 'wms-20261203.db', 'wms-20261204.db']);
  });
});
