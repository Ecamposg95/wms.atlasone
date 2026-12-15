/**
 * Código de barras Code 128 (subconjuntos B y C), para etiquetas de producto y
 * de ubicación. Devuelve los anchos de barras y espacios en módulos.
 */
const PATRONES = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ');
const INICIO_B = 104, INICIO_C = 105, A_C = 99, ALTO = 106;

/** Valores de los símbolos (inicio, datos, verificador y alto). Lanza si hay caracteres fuera de ASCII imprimible. */
export function simbolos(texto: string): number[] {
  if (!texto || !/^[\x20-\x7e]+$/.test(texto)) throw new Error('El código solo admite letras, números y signos básicos.');
  let v: number[];
  if (/^\d{4,}$/.test(texto)) {
    // Solo dígitos: en pares (subconjunto C), la mitad de ancho. Si son impares, el primero va en B.
    const pares = texto.length % 2 ? texto.slice(1) : texto;
    v = texto.length % 2 ? [INICIO_B, texto.charCodeAt(0) - 32, A_C] : [INICIO_C];
    for (let i = 0; i < pares.length; i += 2) v.push(Number(pares.slice(i, i + 2)));
  } else {
    v = [INICIO_B, ...[...texto].map((c) => c.charCodeAt(0) - 32)];
  }
  const verificador = v.reduce((s, x, i) => s + x * Math.max(i, 1), 0) % 103;
  return [...v, verificador, ALTO];
}

/** Barras como rectángulos [x, ancho] en módulos, y el ancho total (sin zonas de silencio). */
export function barras(texto: string): { rects: [number, number][]; ancho: number } {
  const rects: [number, number][] = [];
  let x = 0;
  for (const s of simbolos(texto))
    [...PATRONES[s]].forEach((d, i) => {
      const w = Number(d);
      if (i % 2 === 0) rects.push([x, w]);
      x += w;
    });
  return { rects, ancho: x };
}

export const _PATRONES = PATRONES;
