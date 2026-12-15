import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { HttpError } from './auth.ts';

/**
 * Lee la etiqueta que el proveedor pega en la bolsa de una prenda (casi
 * siempre en chino: 款号 modelo, 品名 producto, 颜色 color, 码数 talla) y la
 * devuelve en español, lista para llenar el alta de un producto.
 *
 * La foto sale a la API de Claude (Anthropic); nada más del WMS viaja con
 * ella. Sin `ANTHROPIC_API_KEY` en el servidor la función queda apagada.
 */
export const FotoIn = z.object({
  media_type: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  /** Base64 sin el prefijo `data:`. */
  data: z.string().min(100).max(900_000).regex(/^[A-Za-z0-9+/]+=*$/, 'No es base64.'),
});
export type Foto = z.infer<typeof FotoIn>;

export const Lectura = z.object({
  legible: z.boolean().describe('false si la foto no muestra una etiqueta de producto que se pueda leer'),
  nombre: z.string().describe('Tipo de prenda en español, en singular y con mayúscula inicial: "Short", "Camisa", "Vestido". Vacío si no aparece.'),
  modelo: z.string().describe('Número o clave de modelo tal como está impreso, sin el signo # final. Vacío si no aparece.'),
  color: z.string().describe('Color en español con mayúscula inicial: "Azul rey", "Negro". Vacío si no aparece.'),
  talla: z.string().describe('Talla tal como está impresa: "S", "M", "32", "Unitalla". Vacío si no aparece.'),
  marca: z.string().describe('Marca solo si está impresa en la etiqueta. Vacío si no aparece; no la deduzcas.'),
  codigo_barras: z.string().describe('Dígitos del código de barras si están impresos y se leen completos. Vacío si no.'),
  texto_original: z.string().describe('El texto de la etiqueta tal como está impreso, renglón por renglón separados por " | ".'),
});
export type Lectura = z.infer<typeof Lectura>;

export type LectorEtiquetas = (foto: Foto) => Promise<Lectura>;

const INSTRUCCIONES = `Vas a ver la foto de la etiqueta que un proveedor pegó en la bolsa de una prenda de ropa. Suele estar en chino, con campos como 款号 (modelo), 品名 (nombre del producto), 颜色 (color) y 码数 o 尺码 (talla); a veces está en inglés o español.

Lee la etiqueta y devuelve sus datos en español de México, para capturar el producto en el catálogo de una boutique. Copia tal cual lo que es clave o número (modelo, talla, código de barras) y traduce lo que es descripción (nombre de la prenda, color). No completes ni adivines: un campo que no está impreso o no se lee va vacío. Si la foto no muestra una etiqueta de producto legible, marca legible en false y deja lo demás vacío.`;

/** Lector real. Las credenciales salen del entorno (ANTHROPIC_API_KEY). */
export function lectorClaude(cliente: Anthropic = new Anthropic()): LectorEtiquetas {
  return async (foto) => {
    let r;
    try {
      r = await cliente.beta.messages.parse({
        model: 'claude-opus-5-5',
        max_tokens: 4000,
        // Si el modelo declina por política, la API reintenta sola en el modelo de respaldo.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        // Leer cuatro renglones no pide más razonamiento.
        output_config: { effort: 'low', format: betaZodOutputFormat(Lectura) },
        system: INSTRUCCIONES,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: foto.media_type, data: foto.data } },
              { type: 'text', text: 'Lee esta etiqueta.' },
            ],
          },
        ],
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
        throw new HttpError(503, 'La lectura de etiquetas no está bien configurada en el servidor (credencial de Claude).');
      if (e instanceof Anthropic.RateLimitError) throw new HttpError(503, 'El lector de etiquetas está saturado; intenta en un momento.');
      if (e instanceof Anthropic.BadRequestError) throw new HttpError(422, 'No se pudo leer esa foto. Toma otra, más cerca y con buena luz.');
      if (e instanceof Anthropic.APIError) throw new HttpError(502, 'El lector de etiquetas no respondió. Intenta de nuevo o captura a mano.');
      throw e;
    }
    if (r.stop_reason === 'refusal' || !r.parsed_output) throw new HttpError(422, 'No se pudo leer esa foto. Toma otra, más cerca y con buena luz.');
    return r.parsed_output;
  };
}

const limpio = (t: string) => t.replace(/\s+/g, ' ').trim();

/** Lo que la pantalla recibe: campos recortados a lo que acepta el catálogo. */
export async function leer(lector: LectorEtiquetas | undefined, foto: Foto) {
  if (!lector) throw new HttpError(503, 'La lectura de etiquetas con foto no está activada en este servidor.');
  const l = await lector(foto);
  if (!l.legible) throw new HttpError(422, 'No se ve una etiqueta de producto en la foto. Toma otra, más cerca y con buena luz.');
  return {
    nombre: limpio(l.nombre).slice(0, 200),
    modelo: limpio(l.modelo).replace(/#+$/, '').slice(0, 60),
    color: limpio(l.color).slice(0, 60),
    talla: limpio(l.talla).slice(0, 30),
    marca: limpio(l.marca).slice(0, 80),
    codigo_barras: l.codigo_barras.replace(/\D/g, '').slice(0, 20),
    texto_original: limpio(l.texto_original).slice(0, 500),
  };
}
