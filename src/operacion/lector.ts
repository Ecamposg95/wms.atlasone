/**
 * Lectura de códigos de barras en una imagen. Dos motores con la misma cara:
 * - el del navegador (`BarcodeDetector`: Chrome y Edge en Android, macOS y ChromeOS), y
 * - ZXing en JavaScript para el resto (iPhone, Firefox, Windows, Linux), que se
 *   descarga solo cuando hace falta.
 */
export type Lector = (video: HTMLVideoElement) => Promise<string | null>;

/** Lo que trae una bodega: productos (EAN/UPC), etiquetas propias (Code 128) y QR. */
const NATIVOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code', 'data_matrix'];

interface DetectorNativo { detect(v: CanvasImageSource): Promise<{ rawValue: string }[]> }
interface ClaseDetector { new (o: { formats: string[] }): DetectorNativo; getSupportedFormats(): Promise<string[]> }

/** Sin los caracteres de control que algunos códigos traen al final. */
export const limpiar = (t: string) => t.replace(/[\u0000-\u001f\u007f]/g, '').trim();

async function nativo(): Promise<Lector | null> {
  const Clase = (globalThis as { BarcodeDetector?: ClaseDetector }).BarcodeDetector;
  if (!Clase) return null;
  try {
    const hay = await Clase.getSupportedFormats();
    const formatos = NATIVOS.filter((f) => hay.includes(f));
    // Sin Code 128 no leería las etiquetas del propio WMS: mejor ZXing.
    if (!formatos.includes('code_128') || !formatos.includes('ean_13')) return null;
    const d = new Clase({ formats: formatos });
    return async (video) => limpiar((await d.detect(video))[0]?.rawValue ?? '') || null;
  } catch {
    return null;
  }
}

/** Lee un código en una imagen de grises (un byte por punto). Null si no hay ninguno. */
export async function crearDecodificador(): Promise<(gris: Uint8ClampedArray, w: number, h: number) => string | null> {
  const z = await import('@zxing/library');
  const lector = new z.MultiFormatReader();
  lector.setHints(new Map<unknown, unknown>([
    [z.DecodeHintType.POSSIBLE_FORMATS, [z.BarcodeFormat.EAN_13, z.BarcodeFormat.EAN_8, z.BarcodeFormat.UPC_A, z.BarcodeFormat.UPC_E, z.BarcodeFormat.CODE_128, z.BarcodeFormat.CODE_39, z.BarcodeFormat.ITF, z.BarcodeFormat.QR_CODE, z.BarcodeFormat.DATA_MATRIX]],
    [z.DecodeHintType.TRY_HARDER, true],
  ]) as never);
  return (gris, w, h) => {
    try {
      return limpiar(lector.decodeWithState(new z.BinaryBitmap(new z.HybridBinarizer(new z.RGBLuminanceSource(gris, w, h)))).getText()) || null;
    } catch {
      return null; // No hay código en este cuadro: lo normal casi siempre.
    }
  };
}

async function zxing(): Promise<Lector> {
  const decodificar = await crearDecodificador();
  const lienzo = document.createElement('canvas');
  const ctx = lienzo.getContext('2d', { willReadFrequently: true })!;
  return async (video) => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    // Como mucho 1000 puntos de ancho: basta para un código y no traba un teléfono modesto.
    const k = Math.min(1, 1000 / vw);
    const w = Math.round(vw * k), h = Math.round(vh * k);
    if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
    ctx.drawImage(video, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const gris = new Uint8ClampedArray(w * h);
    for (let i = 0, j = 0; i < gris.length; i++, j += 4) gris[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
    return decodificar(gris, w, h);
  };
}

export const crearLector = async (): Promise<Lector> => (await nativo()) ?? (await zxing());
