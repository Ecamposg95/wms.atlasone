import { simbolos } from './code128';

/**
 * ZPL para la impresora de etiquetas (Zebra). Mismo modelo de papel que Atlas
 * ONE (`app/services/labels/papel.py`): el rollo se describe con sus medidas,
 * la resolución, el tipo de rollo y los ajustes finos, y de ahí sale el ZPL.
 * Los comandos extra (^MN, ^MD, ^PR) solo se emiten si el ajuste no es el de
 * omisión, para no cambiarle nada a una Zebra ya calibrada.
 */
export interface Papel {
  ancho_mm: number;
  alto_mm: number;
  dpi: 203 | 300;
  medio: 'gap' | 'marca' | 'continuo';
  /** Desplazamiento en puntos (^LH). */
  dx: number;
  dy: number;
  /** Tono relativo (^MD) y velocidad en pulgadas por segundo (^PR); null = lo que traiga la impresora. */
  tono: number | null;
  velocidad: number | null;
}
export const PAPEL: Papel = { ancho_mm: 51, alto_mm: 25, dpi: 203, medio: 'gap', dx: 0, dy: 0, tono: null, velocidad: null };
export const LIMITES = { ancho: [20, 120], alto: [10, 300], desplazamiento: 200, tono: [-30, 30], velocidad: [1, 14] } as const;
const MEDIOS = { gap: 'Y', marca: 'M', continuo: 'N' } as const;

export interface DatosEtiqueta {
  titulo: string;
  detalle: string;
  codigo: string;
  grande?: boolean;
  /** Etiqueta de producto: la marca va arriba del nombre y el SKU abajo, junto al código. */
  marca?: string;
  sku?: string;
}

export class EtiquetaNoCabe extends Error {}

const entre = (n: number, [a, b]: readonly [number, number]) => Math.min(b, Math.max(a, n));

/** Deja el papel dentro de los límites que acepta la impresora (los mismos de Atlas ONE). */
export function normalizar(p: Partial<Papel>): Papel {
  const n = (v: unknown, omision: number) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : omision);
  const opcional = (v: unknown, lim: readonly [number, number]) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(entre(Number(v), lim)));
  return {
    ancho_mm: Math.round(entre(n(p.ancho_mm, PAPEL.ancho_mm), LIMITES.ancho) * 10) / 10,
    alto_mm: Math.round(entre(n(p.alto_mm, PAPEL.alto_mm), LIMITES.alto) * 10) / 10,
    dpi: Number(p.dpi) === 300 ? 300 : 203,
    medio: p.medio === 'marca' || p.medio === 'continuo' ? p.medio : 'gap',
    dx: Math.round(entre(n(p.dx, 0), [-LIMITES.desplazamiento, LIMITES.desplazamiento])),
    dy: Math.round(entre(n(p.dy, 0), [-LIMITES.desplazamiento, LIMITES.desplazamiento])),
    tono: opcional(p.tono, LIMITES.tono),
    velocidad: opcional(p.velocidad, LIMITES.velocidad),
  };
}

export const lienzo = (p: Papel): [number, number] => [Math.round((p.ancho_mm * p.dpi) / 25.4), Math.round((p.alto_mm * p.dpi) / 25.4)];
export const descripcion = (p: Papel) => `${p.ancho_mm} × ${p.alto_mm} mm · ${p.dpi} dpi`;

/** Sin los caracteres que ZPL toma como órdenes. */
const seguro = (t: string) => t.replace(/[\^~\\\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();

function encabezado(p: Papel, copias: number | null): string[] {
  const [W, H] = lienzo(p);
  const l = ['^XA', `^PW${W}`, `^LL${H}`, `^LH${p.dx},${p.dy}`];
  if (p.medio !== 'gap') l.push(`^MN${MEDIOS[p.medio]}`);
  if (p.tono !== null) l.push(`^MD${p.tono}`);
  if (p.velocidad !== null) l.push(`^PR${p.velocidad}`);
  l.push('^CI28');
  if (copias !== null) l.push(`^PQ${Math.max(1, Math.floor(copias))}`);
  return l;
}

/** La fuente A0 de la Zebra no es de ancho fijo: ~0,55 del alto por letra, con holgura. */
const caben = (ancho: number, alto: number) => Math.max(1, Math.floor(ancho / (alto * 0.55)));
const recortar = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, Math.max(1, n - 1)).trimEnd()}…`);

/**
 * Lo que va en las barras. En una etiqueta de ubicación, si el código con
 * guiones obliga a barras de un punto (difíciles de leer con la cámara) y sin
 * guiones caben de dos, se codifica sin guiones. El texto impreso no cambia.
 */
export function paraBarras(e: Pick<DatosEtiqueta, 'codigo' | 'grande'>, p: Papel): string {
  const codigo = seguro(e.codigo);
  if (!e.grande || !codigo.includes('-')) return codigo;
  const k = p.dpi / 203;
  const util = lienzo(p)[0] - 2 * Math.max(8, Math.round(12 * k));
  const modulo = (c: string) => { try { return Math.floor(util / (simbolos(c).length * 11 + 22)); } catch { return 0; } };
  const corto = codigo.replace(/-/g, '');
  return modulo(codigo) < 2 && modulo(corto) > modulo(codigo) ? corto : codigo;
}

/** Una etiqueta (con sus copias). Lanza `EtiquetaNoCabe` si el código no entra a lo ancho. */
export function zplEtiqueta(e: DatosEtiqueta, p: Papel, copias = 1): string {
  const [W, H] = lienzo(p);
  const k = p.dpi / 203;
  const margen = Math.max(8, Math.round(12 * k));
  const util = W - 2 * margen;
  const hueco = Math.max(3, Math.round(4 * k));
  const codigo = seguro(e.codigo);
  const l = encabezado(p, copias);
  const centrado = (y: number, alto: number, texto: string, renglones = 1) =>
    l.push(`^FO${margen},${y}^A0N,${alto},${alto}^FB${util},${renglones},0,C^FD${texto}^FS`);

  // Texto: el título (grande en una etiqueta de ubicación) y, si cabe, el detalle.
  let y = margen;
  const titulo = seguro(e.titulo);
  let altoTitulo = e.grande
    ? Math.round(Math.min(H * 0.34, (util / Math.max(titulo.length, 4)) / 0.6))
    : Math.round(Math.min(Math.max(H * 0.13, 18 * k), 44 * k));
  altoTitulo = Math.max(Math.round(14 * k), altoTitulo);
  const marca = e.grande ? '' : seguro(e.marca ?? '');
  if (marca) {
    // Marca arriba, un poco más grande que el nombre (como en la etiqueta de Atlas ONE).
    const altoMarca = Math.round(Math.max(14 * k, Math.min(H * 0.11, 30 * k)));
    centrado(y, altoMarca, recortar(marca, caben(util, altoMarca)));
    y += altoMarca + hueco;
    altoTitulo = Math.round(Math.max(14 * k, Math.min(altoTitulo, altoMarca * 0.9)));
  }
  const altoCodigo = Math.round(Math.max(14 * k, Math.min(altoTitulo * 0.8, 26 * k)));
  const minBarras = Math.round(Math.max(30 * k, H * 0.22));
  const detalle = seguro(e.detalle);
  const altoDetalle = Math.round(altoTitulo * (e.grande ? 0.4 : 0.85));
  const libre = (usado: number) => H - margen - usado - (codigo ? minBarras + hueco + (e.grande ? 0 : altoCodigo + hueco) : 0);
  // Dos renglones de título solo si sobra alto para todo lo demás.
  const dosRenglones = !e.grande && !marca && titulo.length > caben(util, altoTitulo) && libre(y + 2 * altoTitulo + hueco) >= altoDetalle;
  const renglones = dosRenglones ? 2 : 1;
  centrado(y, altoTitulo, recortar(titulo, caben(util, altoTitulo) * renglones), renglones);
  y += altoTitulo * renglones + hueco;
  if (detalle && libre(y + altoDetalle + hueco) >= 0) {
    centrado(y, altoDetalle, recortar(detalle, caben(util, altoDetalle)));
    y += altoDetalle + hueco;
  }

  if (codigo) {
    const barras = paraBarras(e, p);
    let modulos: number;
    try {
      modulos = simbolos(barras).length * 11 + 2;
    } catch {
      throw new EtiquetaNoCabe(`«${codigo}» tiene caracteres que no van en un código de barras.`);
    }
    // 10 módulos de silencio por lado.
    const modulo = Math.min(Math.max(2, Math.round(3 * k)), Math.floor(util / (modulos + 20)));
    if (modulo < 1) throw new EtiquetaNoCabe(`El código ${codigo} no cabe a lo ancho de una etiqueta de ${p.ancho_mm} mm: usa un rollo más ancho.`);
    const abajo = H - margen - (e.grande ? 0 : altoCodigo + hueco);
    const alto = abajo - y;
    if (alto < Math.round(20 * k)) throw new EtiquetaNoCabe(`La etiqueta de ${p.alto_mm} mm es muy baja para el código de barras.`);
    l.push(`^FO${Math.round((W - modulos * modulo) / 2)},${y}^BY${modulo},3,${alto}^BCN,${alto},N,N,N,A^FD${barras}^FS`);
    const sku = e.grande ? '' : seguro(e.sku ?? '');
    if (!e.grande && sku && sku !== codigo) {
      // Código a la izquierda y SKU a la derecha, en el mismo renglón.
      const n = caben(util, altoCodigo);
      const s = recortar(sku, Math.max(4, n - codigo.length - 2));
      l.push(`^FO${margen},${abajo + hueco}^A0N,${altoCodigo},${altoCodigo}^FD${codigo}^FS`);
      l.push(`^FO${margen},${abajo + hueco}^A0N,${altoCodigo},${altoCodigo}^FB${util},1,0,R^FD${s}^FS`);
    } else if (!e.grande) centrado(abajo + hueco, altoCodigo, codigo);
  }
  l.push('^XZ');
  return l.join('\n');
}

/** Todo el trabajo: las etiquetas iguales seguidas salen como copias (^PQ). */
export function zplLote(etiquetas: DatosEtiqueta[], p: Papel): string {
  const grupos: { e: DatosEtiqueta; copias: number }[] = [];
  for (const e of etiquetas) {
    const u = grupos[grupos.length - 1];
    if (u && u.e.titulo === e.titulo && u.e.detalle === e.detalle && u.e.codigo === e.codigo && (u.e.marca ?? '') === (e.marca ?? '') && (u.e.sku ?? '') === (e.sku ?? '') && !!u.e.grande === !!e.grande) u.copias++;
    else grupos.push({ e, copias: 1 });
  }
  return grupos.map((g) => zplEtiqueta(g.e, p, g.copias) + '\n').join('');
}

export const zplPrueba = (p: Papel) => zplEtiqueta({ marca: 'ATLAS TECH', titulo: 'Etiqueta de prueba WMS', detalle: descripcion(p), codigo: '2017000000013', sku: 'PRUEBA-WMS' }, p);

/** Marco al borde, cruz al centro y las medidas: si sale cortado o corrido, se ajusta el desplazamiento o el tamaño. */
export function zplAlineacion(p: Papel): string {
  const [W, H] = lienzo(p);
  const grueso = Math.max(2, Math.round((3 * p.dpi) / 203));
  const letra = Math.max(14, Math.min(28, Math.floor(H / 8)));
  const cx = Math.floor(W / 2), cy = Math.floor(H / 2), brazo = Math.floor(Math.min(W, H) / 6);
  return [
    ...encabezado(p, 1),
    `^FO0,0^GB${W},${H},${grueso}^FS`,
    `^FO${cx - brazo},${cy}^GB${2 * brazo},${grueso},${grueso}^FS`,
    `^FO${cx},${cy - brazo}^GB${grueso},${2 * brazo},${grueso}^FS`,
    `^FO${grueso + 6},${grueso + 6}^A0N,${letra},${letra}^FD${seguro(descripcion(p))}^FS`,
    `^FO${grueso + 6},${H - grueso - 6 - letra}^A0N,${letra},${letra}^FDdx ${p.dx} dy ${p.dy}^FS`,
    '^XZ',
  ].join('\n');
}

/** Deja tamaño, tipo de rollo y desplazamiento guardados en la Zebra (^JUS). */
export function zplGuardar(p: Papel): string {
  const l = encabezado(p, null);
  if (p.medio === 'gap') l.splice(4, 0, '^MNY');
  return [...l, '^JUS', '^XZ'].join('\n');
}
