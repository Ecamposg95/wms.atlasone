# Agente de impresión y etiquetas del WMS — estado y pendientes

Documento de relevo para continuar el trabajo sobre el **Agente de Impresión**
desde el WMS. Escrito el 2026-12-14 con el WMS en producción en la versión
`e324962` (PR #9). Revisado el mismo día contra el código del agente
(versión 3.1.0): la sección 3 dice qué quedó resuelto.

## 1. Qué es el agente

- Programa local que corre en cada computadora con impresora y habla con ella.
  Es común a todos los productos de Atlas.
- **Repositorio:** <https://github.com/Ecamposg95/Print-Agent-AtlasONE>
  (el nombre viejo `Atlas-Print-Agent` redirige ahí). Clonado en
  `~/Dev/Print-Agent-AtlasONE`; el agente está en `legacy/print_agent/core/main.py`
  y su contrato en `docs/integracion-agentes.md`. No está en `atlas-one` ni en
  este repo. En Atlas ONE `GET /api/printer/download-agent` redirige ahí.
- Escucha en **`https://127.0.0.1:9100`** con certificado autofirmado: el
  navegador debe aceptarlo una vez abriendo `https://localhost:9100`.
- Arranque: manual (`impresora_*.sh`) o como servicio (systemd en Linux,
  LaunchAgent `com.atlasone.print-agent` en macOS). Runbook en `atlas-one`:
  `docs/superpowers/runbooks/print-agent-autostart.md`.
- **Orígenes permitidos:** un «regex de fábrica» que acepta `localhost`,
  `127.0.0.1`, `*.up.railway.app` y **`atlasone.com.mx` con cualquier
  subdominio**, más los que se agreguen en `ATLAS_AGENT_ORIGINS` (o `--origins`
  al instalar). `https://wms.atlasone.com.mx` entra de fábrica desde la v3:
  no hace falta reinstalar nada.

### Rutas que usa el WMS (las mismas que usa Atlas ONE)

| Ruta | Uso | Respuesta esperada |
|---|---|---|
| `GET /health` | ¿está vivo? | 200 |
| `GET /printers` | impresoras de la computadora | `{ "printers": ["cola", …] }`; si no pudo leerlas (sin CUPS, sin `win32print`) responde 200 con `{ "printers": [], "error": "…" }`, y el WMS muestra ese error |
| `POST /print` | imprimir | cuerpo `{ "printer_name": "cola", "content_base64": "…" }`; error en `detail` |
| `GET /diagnostics` | ¿la cola elegida es raw?, ¿está pausada? | `queues: [{ name, is_raw, device_uri, enabled, accepting }]` en Linux y macOS (en macOS todas salen raw); en Windows no trae colas |
| `POST /printers/install` | botón **Crear la cola raw** | cuerpo `{ "uri", "queue_name", "set_default": false }`; `lpadmin -m raw` + `cupsenable` + `cupsaccept`; responde `{ "queue_name", … }` (el agente limpia el nombre a `[A-Za-z0-9_-]`); error en `detail`. Solo Linux y macOS |
| `POST /printers/{cola}/resume` | botón **Reanudar** | `cupsenable` + `cupsaccept`; error en `detail`. Solo Linux y macOS |

Atlas ONE usa además `/printers/detect`, `/printers/install`,
`/printers/{cola}/uninstall|pause|resume|clear-queue` y `/drawer/open` (ver
`frontend/src/api/printer.ts` en `atlas-one`). El WMS no las usa todavía.

## 2. Qué hace hoy el WMS

Pantalla **Etiquetas** → tarjeta **Impresora de etiquetas** → **Configurar**.

- `src/operacion/impresora.ts`: configuración por computadora (en
  `localStorage`, llave `wms_impresora_etiquetas`: `modo`, `cola`, `papel`) y
  cliente del agente (`agente.disponible`, `impresoras`, `imprimir`). El ZPL va
  en UTF-8 → base64.
- `src/operacion/zpl.ts`: genera el ZPL. Mismo modelo de papel que Atlas ONE
  (`app/services/labels/papel.py`): `ancho_mm`, `alto_mm`, `dpi` (203/300),
  `medio` (gap/marca/continuo), `dx`, `dy`, `tono`, `velocidad`, con los mismos
  límites. Encabezado `^XA ^PW ^LL ^LH [^MN] [^MD] [^PR] ^CI28 ^PQ`; los
  comandos opcionales solo salen si el ajuste no es el de omisión. Código de
  barras `^BC` (Code 128 automático). Incluye etiqueta de prueba, de alineación
  (marco + cruz) y guardar en la Zebra (`^JUS`).
- `src/operacion/code128.ts`: Code 128 para la vista previa y para calcular el
  ancho del código.
- `src/operacion/etiquetas.tsx`: la pantalla. Etiquetas de producto (nombre,
  talla, color, código; **sin precio**) y de ubicación. Dos modos: `agente`
  (ZPL directo) y `navegador` (`window.print()` con `@page` del tamaño del rollo).
- El servidor del WMS no interviene: el navegador habla directo con el agente.
  La página no manda `Content-Security-Policy`, así que nada bloquea
  `https://localhost:9100`.

## 3. Lo que ya se resolvió y lo que falta comprobar

Resuelto leyendo el código del agente (3.1.0, `legacy/print_agent/core/main.py`):

1. **El agente acepta `https://wms.atlasone.com.mx`.** Lo cubre el regex de
   fábrica (`https://([a-z0-9-]+\.)?atlasone\.com\.mx`). Si la pantalla dice
   «No hay conexión con el Agente de Impresión» con el agente abierto y el
   certificado aceptado, la causa probable es el permiso **«Acceso a la red
   local» de Chrome**: se concede por sitio y por computadora, así que el que
   tiene `app.atlasone.com.mx` no cuenta para `wms.atlasone.com.mx`.
2. **Forma de las respuestas.** `/printers` devuelve `{printers: string[]}`;
   cuando no puede leer las impresoras manda la lista vacía y el motivo en
   `error`, con status 200. El cliente ahora muestra ese motivo en lugar de
   «Sin impresoras detectadas» (`src/operacion/impresora.test.ts`). Los errores
   de `/print` vienen en `detail` (FastAPI), que el cliente ya leía.
3. **Preflight de CORS.** El agente responde `OPTIONS` en cualquier ruta, con
   `Access-Control-Allow-Private-Network: true` y `Content-Type` permitido.

Falta comprobar:

4. **Que `/print` mande el ZPL crudo en Linux.** El agente **no** pasa `-o raw`
   en Linux (sí en macOS): la cola CUPS debe estar creada en modo *raw*. Ubuntu
   da de alta sola la Zebra USB con controlador (`ZTC-GX420t`), que filtra el
   ZPL; así pasó en la caja de Eleven Boutique. La configuración de la
   impresora ahora consulta `/diagnostics` y, si la cola elegida no es raw,
   avisa (no impide imprimir) y ofrece **Crear la cola raw**: el agente crea
   una cola aparte, `zebra` (o `zebra-2`… si ese nombre ya es de otra cola),
   con la misma conexión, y el WMS la deja elegida. La cola con controlador no
   se borra, como pide la guía del agente (Ubuntu puede volver a crearla y
   otra pantalla podría usarla). El agente necesita estar en el grupo
   `lpadmin`; si no, muestra su error y el `lpadmin … -m raw` para hacerlo a
   mano. Falta verlo en una caja Linux real; el agente
   decide `is_raw` buscando «raw» en `lpstat -l -p`, así que puede equivocarse.
   Runbook: `installers/agent/README.md` §2.1 del repo del agente.
   También avisa si la cola está pausada o no acepta trabajos (`enabled` o
   `accepting` en falso) y ofrece **Reanudar**. El agente corre `cupsenable` y
   `cupsaccept` sin `sudo`: si el usuario no tiene permiso en CUPS, el WMS
   muestra el error y el comando para hacerlo a mano. Falta probarlo en una caja
   real.
5. **Impresión en una Zebra física.** El ZPL solo se validó en un simulador
   (Labelary) y los códigos con un decodificador. Falta: alineación real,
   tono, lectura con el lector de la bodega, rollos de 51×25 y de ubicación.
6. **Un 200 de `/print` no garantiza papel.** Con la impresora apagada el
   spooler acepta el trabajo y el agente responde éxito (hallazgo conocido del
   agente, C-06). El estado real llegará con `GET /jobs/{job_id}` en el agente
   unificado.

## 4. Ideas de trabajo en el agente

- Que `/health` (o una ruta nueva) diga si el origen que pregunta está
  permitido, para que el WMS distinga «apagado» de «origen o permiso de red
  local bloqueado».
- Tabletas Android: Atlas ONE imprime por la app puente RawBT
  (`esImpresoraAndroid` / `imprimirPorRawbt`); el WMS no lo tiene.

## 5. Cómo probar sin impresora

- Agente simulado: un servidor HTTPS en `127.0.0.1:9100` con certificado
  autofirmado que responda `/health`, `/printers` y guarde el cuerpo de
  `/print`. Con Playwright, abrir el contexto con `ignoreHTTPSErrors: true`.
- Dibujar el ZPL: `POST http://api.labelary.com/v1/printers/{8|12}dpmm/labels/{ancho}x{alto}/0/`
  (pulgadas; 8dpmm = 203 dpi, 12dpmm = 300 dpi). **Solo con datos de prueba**:
  es un servicio externo.
- Pruebas automáticas: `src/operacion/zpl.test.ts`, `code128.test.ts` e `impresora.test.ts`
  (`npm test`).

## 6. Lecciones de esta etapa

- **Bodeguero confinado.** En Atlas ONE el rol BODEGUERO solo alcanza
  `/api/bodegas`, `/api/auth`, `/api/users/me` y lecturas mínimas
  (`app/core/security/rol_confinado.py`). El módulo de etiquetas (`/api/labels`)
  y el de conteos (`/api/inventory/counts`, solo administración y dueño) le
  están cerrados. Por eso etiquetas y conteo del WMS son **propios** y no usan
  esos módulos: los datos salen de `/api/bodegas/existencias` (sin precios).
- **El conteo del WMS corrige ubicaciones, no la existencia de Atlas ONE.** La
  diferencia queda en Conciliación.
- **Traspasos:** el documento vive en Atlas ONE; el WMS solo guarda la llave de
  idempotencia. Un envío rechazado deja un documento CANCELADA en Atlas ONE que
  su listado sí devuelve: el WMS filtra CANCELADA y BORRADOR. Las ubicaciones
  no se mueven en el traspaso (se ajustan en Conciliación).
- **Personal:** `GET /api/users/` es solo de administración y dueño; el WMS
  guarda una copia mínima (nombre, rol, sucursal) que se refresca cuando uno de
  ellos abre la Bitácora.
- **Atlas ONE rechaza hosts desconocidos** (`TrustedHostMiddleware`): el WMS
  manda `Host: app.atlasone.com.mx` (`ATLAS_HOST`, `server/src/transporte.ts`).
- **Probar contra Atlas ONE real** encontró lo que el Atlas de prueba no
  (el caso de CANCELADA). Receta: `git archive origin/main` de `atlas-one` a una
  carpeta nueva, `docker compose -p wms-prueba-atlas up -d`,
  `python scripts/railway_init.py`, poner la organización 12 en plan PRO, crear
  usuarios de prueba por `POST /api/users/` y una segunda sucursal por
  `POST /api/branches/`; al terminar `down -v`.
- **Vista 3D sin librerías:** canvas 2D con proyección ortográfica propia; corre
  sin WebGL. Las cajas vacías van translúcidas para que se vean las ocupadas.
- **Producción:** el servidor es compartido con otras aplicaciones con usuarios.
  Solo se toca el contenedor `wms-atlasone`, sus carpetas y el bloque `wms.` del
  Caddyfile. Despliegue y verificación: `docs/DEPLOY.md` y `deploy/desplegar.sh`.

## 7. Otros pendientes del WMS

- No se sabe a qué módulo se refería el dueño con «el módulo e…» (mensaje
  cortado).
- Ubicación en traspasos (tomar al enviar, acomodar al recibir).
- Ajustar la existencia de Atlas ONE desde un conteo.
- Ningún módulo nuevo se ha probado con un usuario real en producción ni con
  lector o impresora físicos.
