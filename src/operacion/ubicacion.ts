/**
 * Encontrar una ubicación a partir de lo que se escaneó o se escribió.
 * La etiqueta de una ubicación larga (P01-E04-N02-P03) lleva el código de
 * barras sin guiones para que las barras salgan gruesas en un rollo de 51 mm;
 * por eso, si no hay coincidencia exacta, se compara sin guiones, y solo se
 * acepta cuando una sola ubicación coincide.
 */
export const sinGuiones = (t: string) => t.replace(/[-\s]/g, '').toUpperCase();

export function buscarUbicacion<T extends { codigo: string }>(lista: readonly T[], texto: string): T | undefined {
  const t = texto.trim().toUpperCase();
  if (!t) return undefined;
  const exacta = lista.find((u) => u.codigo === t);
  if (exacta) return exacta;
  const c = lista.filter((u) => sinGuiones(u.codigo) === sinGuiones(t));
  return c.length === 1 ? c[0] : undefined;
}
