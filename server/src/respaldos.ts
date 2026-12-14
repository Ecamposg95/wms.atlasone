import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db.ts';

/**
 * Respaldo diario de la base del WMS con `VACUUM INTO`: copia consistente sin
 * detener el servicio. Atlas ONE respalda su Postgres; esta base es aparte y
 * necesita el suyo.
 *
 * Revisa cada hora y respalda si hoy (hora de México) todavía no hay archivo y
 * ya pasó la hora indicada. Así un reinicio no se salta el día ni lo duplica.
 */
const ZONA = 'America/Mexico_City';
const PREFIJO = 'wms-';

function hoy(ahora = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false })
    .formatToParts(ahora)
    .reduce<Record<string, string>>((m, x) => ((m[x.type] = x.value), m), {});
  return { fecha: `${p.year}${p.month}${p.day}`, hora: Number(p.hour) % 24 };
}

export function respaldar(db: Db, dir: string, sufijo = ''): string {
  mkdirSync(dir, { recursive: true });
  const archivo = join(dir, `${PREFIJO}${hoy().fecha}${sufijo}.db`);
  rmSync(archivo, { force: true }); // VACUUM INTO no sobrescribe
  db.prepare('VACUUM INTO ?').run(archivo);
  return archivo;
}

/** Borra los respaldos diarios más viejos y conserva los `conservar` más recientes. */
export function podar(dir: string, conservar: number) {
  const diarios = readdirSync(dir)
    .filter((f) => /^wms-\d{8}\.db$/.test(f))
    .sort()
    .reverse();
  for (const f of diarios.slice(conservar)) rmSync(join(dir, f), { force: true });
}

export function programarRespaldos(db: Db, dir: string, opciones: { hora?: number; conservar?: number } = {}) {
  const hora = opciones.hora ?? 3;
  const conservar = opciones.conservar ?? 14;
  const revisar = () => {
    try {
      const { fecha, hora: ahora } = hoy();
      const ya = (() => {
        try {
          return statSync(join(dir, `${PREFIJO}${fecha}.db`)).isFile();
        } catch {
          return false;
        }
      })();
      if (ya || ahora < hora) return;
      const f = respaldar(db, dir);
      podar(dir, conservar);
      console.log(`Respaldo del WMS: ${f}`);
    } catch (e) {
      console.error('Falló el respaldo del WMS:', e);
    }
  };
  revisar();
  const t = setInterval(revisar, 60 * 60_000);
  t.unref();
  return () => clearInterval(t);
}
