# UI de referencia — WMS de Atlas ONE

La interfaz de este WMS es la **referencia de UI** para las aplicaciones de Atlas
(decisión del dueño, 2026-12-14). Este documento dice qué la define y cómo
repetirla en otra aplicación. La identidad de marca (colores, tipografía, voz)
sale de Atlas Horizon; aquí está cómo se aplica a un producto de trabajo diario.

Dónde está cada cosa:

| Qué | Archivo |
|---|---|
| Variables de color, cascarón y componentes | `src/styles.css` |
| Menú lateral, encabezado y rutas | `src/App.tsx` |
| Iconos, tarjeta y píldoras de estado | `src/components/ui.tsx` |
| Tema claro/oscuro | `src/operacion/tema.tsx` y el `<script>` de `index.html` |
| Pantalla de entrada | `src/operacion/login.tsx` y `login.css` |

## 1. Principios

1. **Hecha para quien trabaja de pie.** Una pantalla, una tarea. Lo primero que
   se ve es el campo donde se escanea o se escribe; lo demás va debajo.
2. **Calma.** Mucho aire, tipografía ligera, un solo acento (ember) por pantalla.
   El color se reserva para lo que pide atención: una diferencia, un error, lo
   elegido.
3. **Sin librerías de UI.** React y CSS propio con variables. Los componentes
   son clases (`.card`, `.btn`, `.field`), no un framework.
4. **Responsiva de verdad.** El mismo flujo sirve en un teléfono de 320 px y en
   un monitor; nada se desborda a lo ancho.
5. **Español llano.** Los textos dicen qué pasa y qué hacer. Los errores
   explican la causa y el siguiente paso.
6. **Dos temas, un solo código.** Ningún componente escribe un color fijo.

## 2. Temas: Niebla (claro) y Horizon (oscuro)

- El tema vive en `<html data-tema="claro|oscuro">`.
- Mientras la persona no elija, sigue al sistema (`prefers-color-scheme`). Al
  elegir con el botón de sol/luna se guarda en `localStorage` (`wms_tema`), por
  navegador.
- `index.html` pone el tema **antes de pintar** para que no parpadee;
  `tema.tsx` lo mantiene (botón `BotonTema`, hook `useTema`, cambios del sistema
  y de otra pestaña) y actualiza `meta theme-color`.
- El botón va en el pie del menú lateral y en la esquina de la pantalla de entrada.

### Variables (las mismas en los dos temas)

| Variable | Para qué | Niebla | Horizon |
|---|---|---|---|
| `--dax-bg` | fondo de la página | `#ececf0` | `#050505` |
| `--dax-surface` | tarjetas, campos | `#ffffff` | `#121110` |
| `--dax-well` | zona hundida (formulario dentro de tarjeta) | `#f1f1f5` | `#1c1a18` |
| `--dax-ink` | texto principal y botón primario | `#17162b` | `#f5f2ee` |
| `--dax-ink-rgb` | tinta para bordes y realces translúcidos | `23 22 43` | `245 242 238` |
| `--dax-muted` / `--dax-faint` | texto secundario / etiquetas | `#55546b` / `#62617a` | `#a8a29a` / `#8a837b` |
| `--dax-rule` | divisores | tinta al 12% | tinta al 14% |
| `--dax-ember` | luz y rellenos de acento | `#f2622a` | `#ff6a1f` |
| `--dax-ember-text` | acento como texto, foco | `#b53a09` | `#ff7a36` |
| `--dax-ember-wash` | fondo de aviso o error | `#fce6db` | ember al 16% |
| `--dax-indigo` | segundo color como texto o cifra | `#2e2b5f` | `#9aa6e0` |
| `--dax-indigo-fill` | segundo color como relleno | `#2e2b5f` | `#5b58b8` |
| `--dax-indigo-wash` | fondo informativo | `#e4e6f5` | índigo al 26% |
| `--dax-good` / `--dax-good-wash` | éxito | `#17643f` / `#e3f2ea` | `#9fe0c0` / al 13% |
| `--dax-on-ink` | texto sobre relleno de tinta | `#f4f4f8` | `#050505` |
| `--dax-on-fill` | texto sobre índigo o ember | `#f4f4f8` | `#f4f4f8` |
| `--dax-glass`, `--dax-float`, `--dax-side`, `--dax-top` | vidrio de botones, paneles flotantes, menú y encabezado | blancos translúcidos | blanco al 3–5% y negro translúcido |
| `--dax-shadow-rgb` | color de las sombras | tinta | negro |

Reglas:

- **Un color nuevo es una variable nueva**, con valor en los dos temas.
- Bordes y realces: `rgb(var(--dax-ink-rgb) / 0.2)`. Así el mismo borde es
  oscuro sobre claro y claro sobre oscuro.
- El índigo tiene dos variables porque en oscuro el texto necesita un índigo
  claro y el relleno uno medio.
- Lo que se dibuja en `<canvas>` no lee CSS: lleva su paleta por tema en el
  código (ver `PALETAS` en `bodega3d.tsx`) y se repinta con `useTema()`.
- Lo que representa papel (vista previa de etiquetas) queda blanco en los dos
  temas. El visor de la cámara es siempre oscuro.
- Contraste de texto mínimo 4.5:1 en los dos temas (se comprueba en el recorrido
  de navegador).

## 3. Tipografía

- **Inter** para todo; **JetBrains Mono** para códigos, folios, SKU, ubicaciones
  y los rótulos de grupo del menú (mayúsculas, espaciado amplio).
- Pesos: 300 en títulos y cifras; 400 en cuerpo; 500 en botones, nombres y lo
  elegido. **Nunca 700.**
- Tamaños: cuerpo 14 px; título de pantalla `clamp(20px, 2.6vw, 28px)` peso 300
  con tracking −0.03em; cifras 32–40 px peso 300 tracking −0.035em; etiquetas de
  campo 13 px.
- Campos de la pantalla de entrada a 16 px (por debajo, iOS hace zoom).

## 4. Cascarón

- **Menú lateral** de 248 px con el lockup (`Atlas` + `ONE · WMS`), grupos con
  rótulo (Movimientos, Inventario, Herramientas), y al pie la persona, el botón
  de tema y Salir.
  - En escritorio se reduce a 72 px (solo iconos); se recuerda en `localStorage`.
  - Hasta 900 px es un cajón que entra desde la izquierda con un velo detrás;
    se cierra con Escape, con el velo o al navegar.
- **Encabezado** pegado arriba, translúcido con desenfoque: botón de menú (solo
  en móvil), título de la pantalla y la píldora de sucursal (con selector si hay
  varias).
- **Contenido** en una columna de tarjetas con 16 px de separación.
- Pie discreto en mono: `ATLAS ONE · WMS · CONECTADO A ATLAS ONE`.
- Agrupar el menú **como se trabaja**, no por tipo técnico. Cada entrada: icono
  de línea de 24 px, nombre corto en el menú y título completo en el encabezado.

## 5. Componentes

| Componente | Clase | Notas |
|---|---|---|
| Tarjeta | `.card` (`<Card title right>`) | radio 16 px, borde de tinta al 8%, relleno 20–22 px. Título a la izquierda, acciones a la derecha. |
| Cifra | `.kpi`, `.cifras` | etiqueta arriba, número grande ligero; la secundaria en índigo. |
| Botón | `.btn`, `.btn.primary`, `.btn.ghost` | píldora, 36 px de alto (44 px en acciones táctiles). Un solo primario por tarjeta. |
| Botón de icono | `.icono` | 40 × 40 px, siempre con `aria-label`. |
| Campo | `.field` | etiqueta visible arriba, radio 10 px, ayuda en `small`. |
| Renglón de captura | `.linea` | formulario en zona hundida: buscador ancho, cantidades cortas, botón al final; se parte en renglones en móvil. |
| Buscador con sugerencias | `.buscador` + `.opciones` | busca al escribir (250 ms); Enter elige la primera; un código exacto entra solo. |
| Campo con cámara | `.con-camara` + `BotonCamara` | botón de cámara pegado al campo donde se escanea. |
| Segmentado | `.seg` | dos o tres opciones excluyentes. |
| Estado | `.pill-good/-bad/-info/-mute` (`<Pill>`) | el texto dice el estado; el color solo acompaña. |
| Avisos | `.ok`, `.err`, `.info` | bloque con fondo suave; `role="status"` o `role="alert"`. |
| Vacío | `.empty` | una frase que dice qué hacer para que deje de estar vacío. |
| Tabla | `table` dentro de `.scroll` | la tabla se desplaza dentro de su tarjeta; la página nunca. |
| Fichas táctiles | `.fichas`, `.ficha` | rejilla de botones grandes para elegir con el dedo. |
| Pasos de cantidad | `.paso` | − número + de 44 px. |

Patrones de trabajo:

- **Escanear es escribir.** Todo campo de código acepta lector de mano, teclado
  o cámara, y hace lo mismo con los tres.
- **Acción irreversible:** se confirma, y el botón dice lo que hará con sus
  números («Enviar traspaso · 6 piezas»).
- **Mientras trabaja:** el botón se desactiva y cambia su texto («Enviando…»).
- **Después:** un aviso `.ok` dice qué pasó, con folio o cantidades.
- **Errores:** junto a donde se originan, con la causa y el siguiente paso.

## 6. Responsivo

- Cortes: **900 px** (el menú pasa a cajón) y **700 px** (ajustes de teléfono:
  cifras más chicas, botones a lo ancho).
- Rejillas con `repeat(auto-fit, minmax(…, 1fr))` y `flex-wrap`; anchos con
  `min()`, `clamp()` y `minmax(0, 1fr)` en vez de medidas fijas.
- Objetivos táctiles de 44 px en lo que se toca con el dedo en bodega.
- `100dvh` y `env(safe-area-inset-*)` para teléfonos con barra o muesca.
- Se comprueba de 320 × 640 a 1920 × 1080: ninguna pantalla se desborda a lo ancho.

## 7. Accesibilidad

- Foco visible en todo: contorno de 2 px en `--dax-ember-text`.
- Todo control tiene nombre: etiqueta visible, o `aria-label` si es solo icono;
  `.sr` para etiquetas solo de lector.
- Diálogos a pantalla completa con `role="dialog"`, cierre con Escape y botón.
- `aria-expanded`, `aria-pressed` y `aria-live` donde el estado cambia.
- Respeta `prefers-reduced-motion` en las animaciones de la entrada.

## 8. Llevarla a otra aplicación

1. Copiar `src/styles.css` (variables, cascarón y componentes) y
   `src/components/ui.tsx`.
2. Copiar `src/operacion/tema.tsx` y el `<script>` de `index.html`; cambiar la
   llave `wms_tema` por la de la aplicación.
3. Armar el cascarón como en `src/App.tsx`: grupos del menú, encabezado con
   título y contexto (sucursal), pie con persona, tema y salida.
4. Cambiar el lockup (`Atlas` + nombre del producto) y los iconos.
5. Si el producto necesita un color nuevo, darlo de alta como variable en los
   dos temas; no escribir colores en los componentes.

Si se usan las variables de Atlas ONE (`--dax-*` en `frontend/src/index.css`,
con `.dark` para el oscuro), son la misma paleta: lo que cambia es el selector
del tema (`data-tema="oscuro"` aquí, `.dark` allá).

## 9. Antes de entregar una pantalla

- [ ] Se ve bien en claro y en oscuro; no hay colores fijos nuevos.
- [ ] Contraste de texto ≥ 4.5:1 en los dos temas.
- [ ] No se desborda a lo ancho de 320 px a 1920 px.
- [ ] Se puede usar con teclado y cada control tiene nombre.
- [ ] Un solo botón primario por tarjeta y un solo acento ember por pantalla.
- [ ] Estados vacío, cargando, error y éxito con texto claro.
- [ ] Ningún peso 700; códigos en mono.
