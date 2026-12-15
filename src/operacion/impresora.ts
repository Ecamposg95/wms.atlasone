import { normalizar, PAPEL, type Papel } from './zpl';

/**
 * Impresora de etiquetas de ESTA computadora. Se guarda en el navegador: cada
 * computadora tiene su Zebra y su rollo.
 *
 * Dos formas de imprimir:
 * - `agente`: ZPL directo a la Zebra por el Agente de Impresión de Atlas ONE
 *   (`https://localhost:9100`), el mismo que usan los tickets y las etiquetas
 *   de Atlas ONE.
 * - `navegador`: el diálogo de impresión del navegador (cualquier impresora).
 */
export interface Impresora { modo: 'agente' | 'navegador'; cola: string; papel: Papel }

const K = 'wms_impresora_etiquetas';
export const AGENTE = 'https://localhost:9100';
/** Mismo criterio que el agente: lo que él rechaza no se guarda. */
export const COLA_VALIDA = /^[A-Za-z0-9 _\-.@()+#:]{1,128}$/;

export function leerImpresora(): Impresora {
  try {
    const g = JSON.parse(localStorage.getItem(K) ?? '{}') as Partial<Impresora>;
    return { modo: g.modo === 'agente' ? 'agente' : 'navegador', cola: typeof g.cola === 'string' && COLA_VALIDA.test(g.cola) ? g.cola : '', papel: normalizar(g.papel ?? PAPEL) };
  } catch {
    return { modo: 'navegador', cola: '', papel: { ...PAPEL } };
  }
}
export const guardarImpresora = (i: Impresora) => localStorage.setItem(K, JSON.stringify({ ...i, papel: normalizar(i.papel) }));

export class AgenteSinConexion extends Error {
  constructor() {
    super(
      `No se pudo conectar con el Agente de Impresión (${AGENTE}). Revisa que esté abierto en esta computadora y que hayas aceptado su certificado: ` +
        `abre ${AGENTE} una vez en el navegador y acepta la advertencia. Si ya lo hiciste, permite el «Acceso a la red local» para ${location.origin} en Chrome (icono junto a la dirección).`,
    );
  }
}

async function pedir(ruta: string, init: RequestInit = {}, ms = 4000): Promise<Response> {
  try {
    return await fetch(`${AGENTE}${ruta}`, { ...init, signal: AbortSignal.timeout(ms) });
  } catch {
    // Apagado, certificado sin aceptar u origen no permitido: el navegador no dice cuál.
    throw new AgenteSinConexion();
  }
}

/** `pausada`: CUPS no la está mandando a la impresora o no acepta trabajos (`enabled` o `accepting` en falso). */
export interface EstadoCola { raw: boolean; uri: string | null; pausada: boolean }

const comillas = (t: string) => `'${t.replace(/'/g, `'\\''`)}'`;
/** Comando para volver a crear la cola en modo raw con la misma conexión. */
const nombreShell = (cola: string) => (/^[A-Za-z0-9_.-]+$/.test(cola) ? cola : comillas(cola));
export function comandoColaRaw(cola: string, uri: string | null): string {
  const nombre = nombreShell(cola);
  return `sudo lpadmin -p ${nombre} -E -v ${comillas(uri ?? '<conexión de lpinfo -v>')} -m raw`;
}

/**
 * Nombre de la cola raw que se crea para la Zebra: `zebra`, como en la guía de
 * instalación del agente. Se crea aparte de la que Ubuntu da de alta sola (esa
 * trae controlador y Ubuntu puede volver a crearla). Si `zebra` es justo la
 * cola elegida se convierte ahí mismo; si es otra, no se pisa.
 */
export function nombreColaRaw(colas: string[], elegida: string): string {
  const libre = (n: string) => n === elegida || !colas.includes(n);
  if (libre('zebra')) return 'zebra';
  let i = 2;
  while (!libre(`zebra-${i}`)) i++;
  return `zebra-${i}`;
}

export const agente = {
  async disponible(): Promise<boolean> {
    try {
      return (await pedir('/health', {}, 2500)).ok;
    } catch {
      return false;
    }
  },
  async impresoras(): Promise<string[]> {
    const r = await pedir('/printers');
    if (!r.ok) throw new Error(`El agente respondió ${r.status} al pedir las impresoras.`);
    // El agente responde `{printers: string[]}`; si no pudo leerlas (sin CUPS, sin
    // win32print) manda la lista vacía y el motivo en `error`, con status 200.
    const d = (await r.json()) as { printers?: unknown; error?: unknown } | unknown[];
    const lista = Array.isArray(d) ? d : Array.isArray(d.printers) ? d.printers : [];
    const colas = lista.map((x) => (typeof x === 'string' ? x : String((x as { name?: string })?.name ?? ''))).filter(Boolean);
    if (!colas.length && !Array.isArray(d) && typeof d.error === 'string' && d.error) {
      throw new Error(`El agente no pudo leer las impresoras de esta computadora: ${d.error}`);
    }
    return colas;
  },
  /**
   * Cómo ve el agente la cola en CUPS (`/diagnostics`). En Linux la Zebra solo
   * recibe el ZPL si la cola es raw: el agente no fuerza `-o raw` ahí, y la
   * cola que Ubuntu crea sola trae controlador. En macOS el agente fuerza el
   * raw y marca todas las colas como raw; en Windows no hay colas CUPS.
   * `null` si no hay nada que decir: sin la cola en el diagnóstico o sin
   * respuesta. El diagnóstico nunca impide imprimir.
   */
  async estadoCola(cola: string): Promise<EstadoCola | null> {
    try {
      const r = await pedir('/diagnostics', {}, 8000);
      if (!r.ok) return null;
      const d = (await r.json()) as { queues?: unknown };
      if (!Array.isArray(d.queues)) return null;
      const q = d.queues.find((x) => (x as { name?: unknown })?.name === cola) as
        | { is_raw?: unknown; device_uri?: unknown; enabled?: unknown; accepting?: unknown }
        | undefined;
      if (!q || typeof q.is_raw !== 'boolean') return null;
      return {
        raw: q.is_raw,
        uri: typeof q.device_uri === 'string' && q.device_uri ? q.device_uri : null,
        pausada: q.enabled === false || q.accepting === false,
      };
    } catch {
      return null;
    }
  },
  /**
   * Crea una cola CUPS raw con la conexión de la impresora (`/printers/install`:
   * `lpadmin -m raw`, `cupsenable`, `cupsaccept`). Devuelve el nombre que quedó.
   */
  async crearColaRaw(nombre: string, uri: string): Promise<string> {
    const r = await pedir(
      '/printers/install',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri, queue_name: nombre, set_default: false }) },
      30000,
    );
    const d = (await r.json().catch(() => ({}))) as { queue_name?: unknown; detail?: string };
    if (!r.ok) throw new Error(`El agente no pudo crear la cola: ${d.detail ?? `respondió ${r.status}`}`);
    return typeof d.queue_name === 'string' && d.queue_name ? d.queue_name : nombre;
  },
  /** Reanuda una cola pausada (`cupsenable` y `cupsaccept` en el agente). */
  async reanudar(cola: string): Promise<void> {
    const r = await pedir(`/printers/${encodeURIComponent(cola)}/resume`, { method: 'POST' }, 10000);
    if (!r.ok) {
      const d = (await r.json().catch(() => ({}))) as { detail?: string };
      const n = nombreShell(cola);
      throw new Error(
        `El agente no pudo reanudar la cola (${d.detail ?? `respondió ${r.status}`}). Pide a quien administra la computadora que corra: sudo cupsenable ${n} && sudo cupsaccept ${n}`,
      );
    }
  },
  /** Manda el ZPL tal cual (UTF-8, por ^CI28) a la cola elegida. */
  async imprimir(cola: string, zpl: string): Promise<void> {
    const bytes = new TextEncoder().encode(zpl);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const r = await pedir('/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ printer_name: cola, content_base64: btoa(bin) }) }, 20000);
    if (!r.ok) {
      const d = (await r.json().catch(() => ({}))) as { detail?: string; message?: string; error?: string };
      throw new Error(d.detail ?? d.message ?? d.error ?? `El agente respondió ${r.status} al imprimir.`);
    }
  },
};
