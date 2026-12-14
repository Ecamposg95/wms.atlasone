/**
 * Respaldo manual, por ejemplo antes de actualizar:
 *   WMS_DB_PATH=/data/wms.db WMS_RESPALDOS_DIR=/respaldos npm run respaldo -- antes-de-v2
 */
import { leerConfig } from '../src/config.ts';
import { abrirDb } from '../src/db.ts';
import { respaldar } from '../src/respaldos.ts';

const cfg = leerConfig();
if (!cfg.respaldosDir) throw new Error('Define WMS_RESPALDOS_DIR.');
const etiqueta = process.argv[2]?.replace(/[^a-z0-9-]/gi, '');
console.log(respaldar(abrirDb(cfg.dbPath), cfg.respaldosDir, etiqueta ? `-${etiqueta}` : '-manual'));
