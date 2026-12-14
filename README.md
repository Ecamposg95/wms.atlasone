# wms.atlasone

WMS especializado con CORE Atlas ONE.

Este repositorio contiene **Atlas / Inventory Intelligence**: la interfaz del almacén (visión general, inventario, conteos cíclicos, RFID, flota, gemelo digital, excepciones y ajustes).

> Todos los datos son ficticios. No hay backend todavía: el estado vive en el navegador (`localStorage`) y las lecturas se simulan.

## Uso

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run build
```

## Qué hace

- **Overview**: indicadores calculados del inventario (exactitud, ubicaciones verificadas, excepciones abiertas), gemelo digital y eventos recientes.
- **Digital twin**: vista isométrica por zona. Cada ubicación se puede seleccionar (clic o teclado) para ver su conteo, marcarla como verificada, levantar una discrepancia o enviar una unidad de flota. El filtro de nivel aísla N1–N4 para alcanzar las ubicaciones tapadas por los racks de enfrente.
- **Inventory**: 1,260 ubicaciones con búsqueda por ubicación o SKU, filtros por zona y estado, y paginación.
- **Cycle counts**: reconteo completo de una zona por RFID u óptico, con avance en vivo.
- **RFID**: lectores por zona; se pueden poner fuera de línea (la simulación pasa a lectura óptica en esa zona).
- **Fleet**: unidades AMR con batería y tarea; una unidad despachada llega a la ubicación, la recuenta y cierra su excepción.
- **Exceptions**: abiertas y resueltas; se resuelven a mano o enviando una unidad.
- **Settings**: nombre del sitio, simulación en vivo y su intervalo, y reinicio de los datos de demostración.

## Estructura

- `src/domain`: tipos, datos semilla deterministas, reductor (toda la lógica) y sus pruebas.
- `src/components`: gemelo digital y piezas de UI.
- `src/views`: una vista por sección del menú.
- `src/styles.css`: tema claro "Niebla" de Atlas con tokens `--dax-*`.
