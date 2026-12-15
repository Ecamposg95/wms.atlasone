# Despliegue del WMS en el VPS de IONOS

El WMS corre como **un contenedor más** en el VPS donde vive Atlas ONE, con el mismo patrón que `atlas-one-prod` (ver `atlas-one/docs/infra/ionos-vps.md`). No toca la configuración, el contenedor ni la base de Atlas ONE.

```
                 Caddy (:443, TLS)
                    │ red docker "edge"
        ┌───────────┴────────────┐
        ▼                        ▼
  atlas-one-prod:8000  ◀──  wms-atlasone:8787
  (punto de venta)          API + pantallas del WMS
                            /data/wms.db (SQLite)
                            /respaldos → /srv/backups/wms
```

- El WMS habla con Atlas ONE **por la red interna** (`http://atlas-one-prod:8000`), sin salir a internet.
- Atlas ONE solo acepta los hosts de su lista (`TrustedHostMiddleware`), y `atlas-one-prod` no está en ella. Por eso el WMS se presenta con `ATLAS_HOST=app.atlasone.com.mx` (`server/src/transporte.ts`). Así no hay que reiniciar el punto de venta para cambiar su configuración.
- Un solo proceso sirve la API (`/api`) y las pantallas. Desplegar el WMS **no reinicia Atlas ONE**.

## Antes de usarlo: en Atlas ONE

1. **Módulo de logística** encendido en la organización (Plataforma → organización → módulos → `logistics`). Sin él, el bodeguero recibe 403. En `main`, administradores y dueños entran aunque no esté.
2. **Usuarios de bodega**: rol `BODEGUERO` (o gerente, administrador o dueño), con su sucursal asignada. Entran al WMS con el mismo usuario y PIN.

## Alta inicial (una sola vez)

Todo como root en el VPS (`ssh ionos`). Fuera del horario de las tiendas, aunque nada de esto corta a Atlas ONE.

```bash
mkdir -p /srv/apps/wms-atlasone/src /srv/apps/wms-atlasone/datos /srv/backups/wms
chown 1000:1000 /srv/apps/wms-atlasone/datos /srv/backups/wms   # el contenedor corre como el usuario node (1000)
```

Copiar `deploy/docker-compose.yml` de este repo a `/srv/apps/wms-atlasone/docker-compose.yml`.

**DNS (Cloudflare):** registro `A` del subdominio elegido → IP del VPS, en **DNS only** (nube gris), igual que `app`.

**Caddy:** el WMS vive en `wms.atlasone.com.mx`. Se reemplaza el bloque `wms.atlasone.com.mx` del `Caddyfile` en `/srv/caddy/`, que antes servía la pantalla de Bodega estática de `/srv/wms` (esa pantalla sigue en `app.atlasone.com.mx/bodega`):

```caddyfile
wms.atlasone.com.mx {
    encode zstd gzip
    reverse_proxy wms-atlasone:8787
}
```

El `Caddyfile` se monta en el contenedor **como archivo suelto**. Un editor que escribe un archivo nuevo y lo renombra (`sed -i`, `mv`) cambia el inode, y el contenedor sigue viendo el viejo. Por eso: respaldo con `cp`, validar la versión nueva con `docker exec -i caddy caddy validate --adapter caddyfile --config /dev/stdin < nuevo`, y escribirla **encima** con `cat nuevo > /srv/caddy/Caddyfile`.

Y recargar **sin corte**: `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`. Si Caddy pidió el certificado antes de que existiera el DNS, hay que usar `--force`. **No** recrear ni reiniciar el contenedor de Caddy: eso corta todos los sitios del servidor.

> **El job `deploy-wms` del CI de Atlas ONE** sigue publicando la pantalla de Bodega en `/srv/wms` en cada push a `main`. Ya no la sirve nadie, pero no estorba. Retirarlo es un cambio en el repositorio de Atlas ONE y queda para cuando se decida allá.

## Desplegar o actualizar

Desde este repo, en la rama que se va a publicar. Necesita el host `ionos` en `~/.ssh/config`. No reinicia Atlas ONE ni Caddy:

```bash
deploy/desplegar.sh            # usa el host ssh "ionos"
```

El script:
1. Respalda la base actual (`wms-AAAAMMDD-antes-de-<commit>.db`).
2. Copia el código del commit (`git archive`), sin `node_modules` ni la base.
3. Construye la imagen: dentro corren los tipos y las pruebas, y si fallan no hay imagen nueva y sigue la anterior.
4. Levanta el contenedor y espera a que `/api/salud` responda con el commit nuevo.

Para comprobarlo a mano: `curl https://<subdominio>.atlasone.com.mx/api/salud` → `{"ok":true,"version":"<commit>"}`.

## Volver atrás

- **Código:** volver a desplegar el commit anterior (`git checkout <commit> && deploy/desplegar.sh`).
- **Datos:** detener el contenedor, copiar el respaldo y levantarlo de nuevo:

```bash
cd /srv/apps/wms-atlasone
docker compose stop
cp datos/wms.db datos/wms.db.descartada-$(date +%Y%m%d%H%M)
cp /srv/backups/wms/wms-AAAAMMDD.db datos/wms.db && chown 1000:1000 datos/wms.db
rm -f datos/wms.db-wal datos/wms.db-shm
docker compose up -d
```

Restaurar datos del WMS **no** cambia Atlas ONE. Después de restaurar, revisa **Conciliación**: las recepciones posteriores al respaldo ya están sumadas en Atlas ONE, y aparecerán como piezas sin ubicar.

## Respaldos

- Diario, después de las 03:00 hora de México, en `/srv/backups/wms/wms-AAAAMMDD.db`. Se conservan 14 (`WMS_RESPALDOS_CONSERVAR`).
- Es una copia consistente (`VACUUM INTO`) hecha sin detener el servicio. Cada respaldo es una base SQLite completa que se abre tal cual.
- Viven en el mismo disco, igual que los de Postgres. Cuando se instale la copia fuera del servidor de Atlas ONE (`ionos-vps.md`, "Respaldos fuera del servidor"), conviene incluir `/srv/backups/wms`.
- Respaldo manual: `docker exec wms-atlasone npm run respaldo -- motivo`.

## Primer día de uso

1. **Ubicaciones:** dar de alta los racks de cada sucursal (bloques) y las ubicaciones sueltas (andén, piso).
2. **Carga inicial:** en **Conciliación**, todo lo que ya existe en Atlas ONE aparece como *sin ubicar*. Se **acomoda** producto por producto en su ubicación. No crea entradas en Atlas ONE.
3. **A partir de ahí:** la mercancía nueva entra por **Recepción**, y suma en Atlas ONE y en la ubicación a la vez. Lo que Atlas ONE venda o ajuste aparece en Conciliación como *de más* y se **da de baja** de su ubicación.

## Revisar que está sano

```bash
docker ps --filter name=wms-atlasone        # STATUS debe decir (healthy)
docker logs --tail 50 wms-atlasone
ls -lht /srv/backups/wms | head -3
```

## Lectura de etiquetas con foto (opcional)

El alta de Productos puede leer la etiqueta del proveedor con una foto. Usa la API de Claude y necesita una llave:

1. Crear una llave en la consola de Anthropic (platform.claude.com), de preferencia en un espacio de trabajo solo para el WMS y con tope de gasto.
2. En el servidor, escribirla en `/srv/apps/wms-atlasone/.env` (permisos 600): `ANTHROPIC_API_KEY=...`. No va en el repo ni en el chat.
3. El `docker-compose.yml` del servidor debe tener la línea `ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-}` (ya está en `deploy/docker-compose.yml`).
4. `docker compose up -d` en esa carpeta (solo recrea el contenedor del WMS).

Sin la llave todo lo demás funciona igual; el botón «Leer etiqueta con foto» no aparece. Cada lectura es una llamada al modelo `claude-opus-5-5` con una imagen reducida (~300 KB).
