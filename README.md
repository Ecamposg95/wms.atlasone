# wms.atlasone

WMS especializado con CORE Atlas ONE.

Este repositorio contiene **Atlas / Inventory Intelligence**: la interfaz del almacén (visión general, inventario, conteos cíclicos, RFID, flota, gemelo digital, excepciones y ajustes).

> **Operación** (Recepción, Ubicaciones, Existencias) trabaja con datos reales de Atlas ONE. Las demás secciones son la **demo**: datos ficticios en el navegador.

## Cómo se conecta con Atlas ONE

El WMS **no reconstruye Atlas ONE: lo usa por su API**. Tiene su propia API (`server/`, Node + TypeScript) que guarda solo lo que Atlas ONE no tiene, y pide todo lo demás al core.

```
Navegador ──/api──▶ API del WMS (server/) ──/api──▶ Atlas ONE (FastAPI)
                     │ SQLite: ubicaciones,          login, usuario, sucursales,
                     │ existencias por ubicación,    catálogo, existencia total
                     │ recepciones, bitácora         (entrada de proveedor)
```

| Dato | Dónde vive | Cómo se obtiene |
|---|---|---|
| Usuarios, PIN, roles, módulos | Atlas ONE | `POST /api/auth/login`, `GET /api/users/me` |
| Sucursales que puede operar | Atlas ONE | `GET /api/bodegas/ubicaciones` (exige rol de bodega y módulo `logistics`) |
| Catálogo | Atlas ONE | `GET /api/bodegas/existencias?todas=true` (nombre, SKU o código de barras) |
| Existencia total por sucursal | Atlas ONE | Cada recepción crea una `ENTRADA_PROVEEDOR` y la aplica |
| Ubicaciones (zona-rack-nivel-posición) | WMS | Propio |
| Existencia por ubicación y su bitácora | WMS | Propio |

**Recepción.** Se guarda primero en el WMS y luego se manda a Atlas ONE. Solo cuando Atlas ONE la aplicó se suman las piezas a las ubicaciones, así que las dos existencias no se separan si falla la red. Si algo falla, queda en `ERROR` y se reintenta sin duplicar: el folio de Atlas ONE se guarda en cuanto se crea, y la cabecera `Idempotency-Key` evita registrar dos veces el mismo envío. En Atlas ONE la entrada lleva la nota `WMS REC-000001`, que aparece en su kardex.

**Solo rutas de Bodega.** El rol BODEGUERO de Atlas ONE está confinado a `/api/bodegas`, `/api/auth` y `/api/users/me` (`app/core/security/rol_confinado.py`); el WMS no usa ninguna otra, y el Atlas ONE falso de las pruebas aplica la misma regla.

**Sesión.** Es la de Atlas ONE: mismo usuario y PIN. La API del WMS valida el token contra Atlas ONE en cada petición (con 60 s de caché), así que los permisos los decide el core.

## Uso

Requiere Node 24 o más reciente (usa `node:sqlite` y ejecuta TypeScript sin compilar).

```bash
npm install
```

Desarrollo, en tres terminales. Usa `dev:atlas-falso` si no tienes Atlas ONE corriendo en `:8000`:

```bash
npm run dev:atlas-falso   # Atlas ONE de prueba en :8000 (bodega / 1234; ver server/dev/atlas-falso.ts)
npm run dev:api           # API del WMS en :8787 (ATLAS_API_URL=http://localhost:8000)
npm run dev               # frontend en :5173, /api → :8787
```

```bash
npm test                  # reductor de la demo + API del WMS contra un Atlas ONE falso
npm run build             # tipos (frontend y API) + frontend en dist/
npm start                 # producción: un proceso sirve la API y dist/
```

| Variable | Por omisión | Para qué |
|---|---|---|
| `ATLAS_API_URL` | `http://localhost:8000` | Base de la API de Atlas ONE |
| `ATLAS_HOST` | (vacío) | Host con el que se presenta a Atlas ONE cuando se le habla por una dirección interna (`app.atlasone.com.mx` en el VPS) |
| `PORT` | `8787` | |
| `WMS_DB_PATH` | `data/wms.db` | Base SQLite del WMS |
| `WMS_STATIC_DIR` | `dist` | Frontend construido |
| `WMS_RESPALDOS_DIR` | (vacío = sin respaldos) | Respaldo diario después de las 03:00 (México) |
| `WMS_RESPALDOS_CONSERVAR` | `14` | Respaldos diarios que se guardan |
| `VITE_MOSTRAR_DEMO` | (vacío) | Al construir: `1` deja la demo visible en producción |

## Producción

Una imagen Docker (`Dockerfile`) corre tipos y pruebas al construirse y sirve la API y las pantallas en un solo proceso. Se despliega junto a Atlas ONE en el VPS: alta, Caddy, DNS, actualización, respaldos y cómo volver atrás en [docs/DEPLOY.md](docs/DEPLOY.md).

En un build de producción **la demo no aparece**: solo Recepción, Ubicaciones, Existencias y Conciliación.

## Operación (datos reales)

- **Inicio**: la pantalla al entrar. Lo pendiente de la sucursal (traspasos por recibir o con diferencia, salidas por autorizar, documentos sin terminar, conteos abiertos o por aplicar, ajustes por verificar, productos que no cuadran con Atlas ONE), cada renglón con enlace a su pantalla; piezas que entraron y salieron hoy, ocupación de la bodega, atajos y los últimos movimientos. Solo lectura; si Atlas ONE no responde, lo propio del WMS se sigue viendo.
- **Bitácora**: la libreta de bodega en pantalla, una sola captura para todo. Salida o entrada, a quién se le registra (se elige del personal o se escribe), qué es en texto libre («tenis Air Force blancos»), marca, piezas y nota. Lo ya apuntado queda como botón, lo más usado primero. Un apunte equivocado se anula y queda tachado.
  - **Escrito a mano**: solo queda apuntado; no mueve existencia en Atlas ONE ni en las ubicaciones.
  - **Con producto del catálogo**: al escribir, la pantalla ofrece los productos que coinciden; si se elige uno, el renglón además mueve la existencia real en Atlas ONE (entrada de proveedor, o salida por uso interno, merma o devolución), pide la persona y acepta una ubicación. Queda abajo, agrupado como la tarjeta de papel F-WMS-01: una por persona y por día, salidas a la izquierda y entradas a la derecha.
  - **Persona**: se elige del personal de la organización (primero el de la sucursal) o se escribe el nombre si es alguien de fuera. En Atlas ONE la lista de usuarios solo la leen administración y dueño, así que el WMS guarda una copia mínima (nombre, rol y sucursal) y la pone al día cuando uno de ellos abre la Bitácora.
  - **Entradas**: se aplican al registrar. En Atlas ONE quedan como entrada de proveedor, con la persona como proveedor.
  - **Salidas** (uso interno, merma o devolución a proveedor): Atlas ONE exige que las autorice gerencia, administración o el dueño, y un gerente no autoriza la que él capturó. Si quien captura no puede, quedan **por autorizar** con las piezas apartadas y no descuentan hasta que un responsable las autorice, en el WMS o en Atlas ONE. Administración y dueño capturan y autorizan en un paso.
  - La ubicación es opcional en cada renglón. Si se indica, el WMS la suma o descuenta cuando Atlas ONE ya movió la existencia; si no, la diferencia aparece en Conciliación.
  - Un documento en error se puede reintentar (nunca duplica el movimiento en Atlas ONE) o descartar.
- **Recepción**: proveedor, factura o remisión; cada renglón es un producto del catálogo de Atlas ONE, una cantidad y una ubicación. Al registrar suma en Atlas ONE y acomoda en el WMS. Historial con reintento.
- **Productos**: alta, edición y archivo del catálogo de Atlas ONE desde el WMS: nombre, marca, departamento, modelo, y por cada talla o color su SKU (con sugerencia), código de barras, precio y costo; agregar, editar y retirar variantes. El catálogo sigue viviendo en Atlas ONE y sus permisos mandan: hoy administración, dueño y gerencia (gerencia sin ver costos); al bodeguero Atlas ONE le niega el catálogo y la pantalla se lo explica. El alta nunca carga existencia: la mercancía entra por Recepción o Bitácora. Desde la ficha se mandan las variantes a Etiquetas.
- **Leer etiqueta con foto** (en el alta de Productos): se toma una foto de la etiqueta que el proveedor pega en la bolsa (casi siempre en chino: 款号, 品名, 颜色, 码数) y el WMS llena modelo, producto, color y talla en español; la marca y el precio los pone quien captura. La foto se reduce en el teléfono y sale a la API de Claude (Anthropic); nada más viaja con ella. Solo se activa si el servidor tiene `ANTHROPIC_API_KEY`; sin la llave el botón no aparece.
- **Inventario**: todos los productos de la sucursal con talla, color, SKU y código de barras; la existencia, lo apartado y lo disponible según Atlas ONE, y en qué ubicaciones del WMS están. Solo lectura.
- **Traspasos**: enviar mercancía a otra sucursal, recibir lo que llega y aclarar diferencias, con las reglas de Atlas ONE (el documento vive allá). Envía y recibe quien opera la sucursal, incluido el bodeguero; las diferencias las aclara gerencia, administración o el dueño. Al enviar se elige de qué ubicación sale cada producto y al recibir en cuál se acomoda (una para todo o una por producto); el WMS las actualiza cuando Atlas ONE acepta el paso. Lo que va sin ubicación se ajusta después en Conciliación, igual que las piezas que regresan al aclarar una diferencia.
- **Plano**: el croquis de la bodega por planta, sin escala: estantes, escalera y escritorios. Cada estante se enlaza con sus ubicaciones por planta y código (P01 + E04) y se pinta según lo que guarda; al tocarlo se ve de frente, nivel por nivel, y cada posición muestra sus piezas. Se arranca con un croquis de dos plantas y diez estantes o en blanco, y se edita arrastrando (mover, cambiar tamaño, agregar o quitar estantes y plantas). El croquis es solo el dibujo: no crea ni borra ubicaciones. El editor permite redibujar: se dibujan estantes, escaleras, escritorios y referencias arrastrando sobre la cuadrícula; cada elemento se mueve, cambia de tamaño (arrastrando, con el teclado o con medidas exactas), se gira, se duplica o se quita; hay Deshacer y Rehacer (Ctrl+Z, Ctrl+Y) y «Vaciar planta» para empezar una planta de nuevo. Nada se guarda hasta pulsar «Guardar croquis». Al tocar un estante sin ubicaciones se dan de alta ahí mismo sus niveles y posiciones (`P01-E04-N02-P03`); a uno que ya tiene se le pueden agregar más, marcar una posición como «sin uso» e imprimir las etiquetas de todo el estante. Desde ahí también se cuenta: «Contar este estante» abre un conteo a ciegas solo de ese estante (o retoma el que esté en curso) y la tarjeta dice cuándo se contó por última vez.
- **Bodega 3D**: la bodega armada con sus ubicaciones (zona, rack, nivel, posición); el color dice cuántas piezas hay. Se gira, se acerca, se filtra por nivel y se busca un producto para ver dónde está. Canvas 2D propio, sin WebGL ni librerías. Si la bodega tiene croquis en Plano, la 3D se arma sobre él: cada planta con sus estantes en su lugar y a su tamaño, los estantes sin ubicaciones punteados en el piso, y escalera y escritorios como referencia; lo que no está en el croquis (zonas de proceso) se acomoda aparte.
- **Conteo**: conteo físico por ubicación, con escáner y a ciegas si se quiere. Es propio del WMS y lo usa cualquier rol de bodega. Al aplicar corrige dónde está cada pieza; la existencia de Atlas ONE no cambia sola. Una ubicación que se movió después de contarla se omite. Mientras se cuenta, «Etiquetar» en cada producto imprime sus etiquetas (por omisión, tantas como piezas) con la impresora y el diseño elegidos en Etiquetas, sin perder lo capturado.
- **Ajuste de Atlas ONE desde un conteo**: con el conteo aplicado, administración o dueño pueden llevar a Atlas ONE lo que el conteo halló de más o de menos (queda en su kardex como «Conteo WMS CNT-…»). El servidor calcula la cantidad: nunca pasa de lo que halló el conteo ni de la diferencia vigente con Atlas ONE, así que una venta ya registrada no se descuenta dos veces. Un ajuste por conteo y producto; si la respuesta de Atlas ONE se pierde queda «por verificar» y se resuelve leyendo su kardex, sin reenviar a ciegas. Es lo único del WMS que cambia la existencia total del core.
- **Reacomodo**: pasar piezas de una ubicación a otra en tres pasos (de dónde, qué, a dónde), con cámara o lector; «Mover todo» vacía una ubicación. Deja folio `REA-…` e historial. Solo cambia dónde está cada pieza en el WMS; la existencia en Atlas ONE no cambia. Lo hace cualquier rol de bodega.
- **Historial de movimientos**: cada cambio que el WMS hizo en una ubicación, con fecha, producto, cantidad, saldo, documento que lo causó (recepción, bitácora, reacomodo, traspaso, conteo, conciliación) y quién. Filtros por texto, tipo, documento y fechas; descarga en CSV. Solo lectura, para cualquier rol de bodega.
- **Tema claro y oscuro**: botón de sol/luna en el menú y en la entrada. Sin elección, sigue al sistema; se guarda por navegador. La interfaz es la referencia de UI de Atlas: ver [`docs/UI-REFERENCIA.md`](docs/UI-REFERENCIA.md).
- **Escáner con la cámara**: los códigos de barras se leen con la cámara del teléfono, la tableta o la computadora, sin lector de mano.
  - Pantalla **Escáner**: se lee un código y dice qué es: el producto (existencia, apartado, disponible y dónde está) o la ubicación (qué tiene).
  - Botón de cámara junto a cada campo donde se escanea: Recepción y Bitácora (producto y ubicación), Traspasos y Conteo (la cámara queda abierta y cada código suma una pieza), Etiquetas, Inventario, Por ubicación y Bodega 3D.
  - Lee EAN, UPC, Code 128, Code 39, ITF, QR y Data Matrix. Usa el lector del navegador cuando existe (Chrome y Edge en Android) y, si no, ZXing (iPhone, Firefox, Windows), que se descarga solo al abrir la cámara.
  - Necesita https y el permiso de cámara del navegador. El mismo código a la vista no se cuenta dos veces: hay que retirarlo y volver a apuntar.
- **Etiquetas**: de producto y de ubicación. La de producto tiene dos diseños: **Atlas ONE, con precio** (la misma etiqueta que imprime Atlas ONE: marca, nombre, talla, código de barras, SKU y precio; el ZPL y la vista previa los compone su módulo de etiquetas, así que sale idéntica) y **Bodega, sin precio** (marca, nombre, talla y color, código de barras Code 128 y abajo el código y el SKU; propia del WMS). La de Atlas ONE la imprime quien Atlas ONE deja entrar a su módulo de etiquetas (no el bodeguero, que no ve precios); la de bodega, cualquier rol.
  - **Impresora de etiquetas** (se configura por computadora y se guarda en el navegador): directo a la Zebra en ZPL por el Agente de Impresión de Atlas ONE (`https://localhost:9100`, el mismo de los tickets), o por el diálogo de impresión del navegador.
  - **Rollo**: medidas en mm, 203 o 300 dpi, tipo de rollo (separación, marca negra, continuo), desplazamiento, tono y velocidad; mismos límites y comandos que Atlas ONE. Incluye etiqueta de prueba, etiqueta de alineación y guardar las medidas en la Zebra.
  - El agente acepta `wms.atlasone.com.mx` de fábrica (cualquier subdominio de `atlasone.com.mx`). En cada computadora hay que aceptar una vez su certificado y, en Chrome, permitir el «Acceso a la red local» para el sitio del WMS: el permiso es por sitio, así que el de Atlas ONE no cuenta.
  - En Linux la Zebra necesita una cola CUPS en modo *raw*; con la cola que Ubuntu crea sola (con controlador) el ZPL no sale bien. Detalles en [docs/AGENTE-IMPRESION.md](docs/AGENTE-IMPRESION.md).
- **Ubicaciones**: alta de estantes o racks completos (planta o zona, estantes, niveles, posiciones) o de una ubicación suelta (andén, piso). Dos formatos de código: de estante, `P01-E04-N02-P03` (planta, estante, nivel desde abajo, posición de izquierda a derecha), y corto, `A-01-2-3`. Un botón crea las zonas de proceso RECIBO, APARTADOS, SALIDAS y REVISION. La etiqueta de una ubicación larga lleva las barras sin guiones para que salgan gruesas en 51 mm; al escanear o escribir, el WMS encuentra la ubicación con o sin guiones. No se puede desactivar una ubicación con piezas.
- **Existencias**: qué hay en cada ubicación, con búsqueda por ubicación, SKU o producto.
- **Conciliación**: compara, producto por producto, la existencia de Atlas ONE en la sucursal contra la suma de sus ubicaciones en el WMS.
  - **Sin ubicar** (Atlas ONE tiene más): inventario previo al WMS o entradas hechas directo en Atlas ONE. Se **acomoda** en una ubicación. Así se hace también la carga inicial, sin crear entradas en Atlas ONE.
  - **De más** (el WMS tiene más): ventas, mermas o ajustes que Atlas ONE ya descontó. Se **da de baja** de la ubicación de donde salió.
  - Los ajustes solo cambian el WMS y no pueden pasar de la diferencia vigente, recalculada contra Atlas ONE en el momento. Una recepción que no terminó de aplicarse bloquea conciliar sus productos hasta reintentarla, para no contarla dos veces. Cada ajuste guarda las dos existencias que vio y quién lo hizo.

## Demo (datos ficticios)

Solo en desarrollo (o con `VITE_MOSTRAR_DEMO=1`).

- **Overview**: indicadores calculados del inventario (exactitud, ubicaciones verificadas, excepciones abiertas), gemelo digital y eventos recientes.
- **Digital twin**: vista isométrica por zona. Cada ubicación se puede seleccionar (clic o teclado) para ver su conteo, marcarla como verificada, levantar una discrepancia o enviar una unidad de flota. El filtro de nivel aísla N1–N4 para alcanzar las ubicaciones tapadas por los racks de enfrente.
- **Inventory**: 1,260 ubicaciones con búsqueda por ubicación o SKU, filtros por zona y estado, y paginación.
- **Cycle counts**: reconteo completo de una zona por RFID u óptico, con avance en vivo.
- **RFID**: lectores por zona; se pueden poner fuera de línea (la simulación pasa a lectura óptica en esa zona).
- **Fleet**: unidades AMR con batería y tarea; una unidad despachada llega a la ubicación, la recuenta y cierra su excepción.
- **Exceptions**: abiertas y resueltas; se resuelven a mano o enviando una unidad.
- **Settings**: nombre del sitio, simulación en vivo y su intervalo, y reinicio de los datos de demostración.

## Estructura

- `server/src`: API del WMS. `atlas.ts` es la única puerta hacia Atlas ONE; `recepciones.ts`, `ubicaciones.ts` y `existencias.ts` llevan la lógica; `db.ts` el esquema y las migraciones.
- `server/test`: pruebas de la API y el Atlas ONE falso que imita sus contratos.
- `src/api` y `src/operacion`: cliente de la API, sesión y pantallas de operación.
- `src/domain`: tipos, datos semilla deterministas, reductor (toda la lógica) y sus pruebas.
- `src/components`: gemelo digital y piezas de UI.
- `src/views`: una vista por sección del menú.
- `src/styles.css`: tema claro "Niebla" de Atlas con tokens `--dax-*`.

## Siguientes pasos

1. **Postgres** en lugar de SQLite cuando haya más de un proceso.
2. **Llave de servidor** (como `channel_keys` de Atlas ONE) para lectores RFID y procesos sin usuario.
