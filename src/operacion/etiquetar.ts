import { api } from '../api/wms';
import { agente, leerImpresora } from './impresora';
import { zplEtiqueta } from './zpl';

/** Diseño elegido en Etiquetas: el de Atlas ONE (con precio) o el de bodega. */
export const K_DISENO = 'wms_etiqueta_diseno';
export const COPIAS_MAX = 99;

/**
 * Imprime la etiqueta de un producto sin salir de la pantalla donde se está
 * trabajando (el conteo), con la impresora y el diseño ya elegidos en
 * Etiquetas. Devuelve el mensaje para mostrar; si no se puede, lanza el motivo.
 */
export async function etiquetarProducto(
  branchId: number,
  p: { variant_id: string; sku: string | null; nombre: string },
  copias: number,
  puedeAtlas: boolean,
): Promise<string> {
  const imp = leerImpresora();
  if (imp.modo !== 'agente' || !imp.cola) throw new Error('Esta computadora todavía no tiene impresora de etiquetas elegida. Configúrala una vez en Etiquetas.');
  const n = Math.min(Math.max(Math.floor(copias) || 1, 1), COPIAS_MAX);
  const hecho = `${n} ${n === 1 ? 'etiqueta' : 'etiquetas'} de ${p.nombre} ${n === 1 ? 'enviada' : 'enviadas'} a ${imp.cola}.`;
  if (puedeAtlas && localStorage.getItem(K_DISENO) !== 'bodega') {
    const r = await api.etiquetasAtlas([{ variant_id: p.variant_id, copias: n }], imp.papel);
    if (!r.etiquetas) throw new Error(`Atlas ONE no pudo componer la etiqueta${r.omitidas[0] ? `: ${r.omitidas[0].motivo.toLowerCase()}` : ''}.`);
    await agente.imprimirBase64(imp.cola, r.content_base64);
    return hecho;
  }
  // Diseño de bodega: marca, nombre, talla, color y código salen del inventario.
  const inv = await api.inventario({ branch_id: branchId, q: p.sku || p.nombre, todas: 1, limit: 50 });
  const d = inv.items.find((x) => x.variant_id === p.variant_id);
  const codigo = d?.barcode || d?.sku || p.sku || '';
  if (!codigo) throw new Error(`${p.nombre} no tiene código de barras ni SKU en Atlas ONE; su etiqueta saldría sin barras.`);
  await agente.imprimir(
    imp.cola,
    zplEtiqueta(
      {
        marca: d?.marca ?? '',
        titulo: d?.producto ?? d?.nombre ?? p.nombre,
        detalle: [d?.talla && `Talla ${d.talla}`, d?.color].filter(Boolean).join(' · '),
        codigo,
        sku: d?.sku ?? p.sku ?? '',
      },
      imp.papel,
      n,
    ),
  );
  return hecho;
}
