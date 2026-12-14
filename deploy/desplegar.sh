#!/usr/bin/env bash
# Publica el commit actual en el VPS. Uso: deploy/desplegar.sh [host-ssh]
# Ver docs/DEPLOY.md. Requiere el alta inicial hecha en el servidor.
set -euo pipefail

HOST="${1:-ionos}"
APP=/srv/apps/wms-atlasone
COMMIT="$(git rev-parse --short HEAD)"

if [ -n "$(git status --porcelain)" ]; then
  echo "Hay cambios sin commit; se publica solo lo que está en el commit $COMMIT." >&2
  read -r -p "¿Continuar? [s/N] " r
  [ "$r" = "s" ] || exit 1
fi

echo "→ Respaldo de la base actual"
ssh "$HOST" "if docker ps --format '{{.Names}}' | grep -qx wms-atlasone; then docker exec wms-atlasone node server/dev/respaldo.ts antes-de-$COMMIT; else echo '  (sin contenedor todavía)'; fi"

echo "→ Código del commit $COMMIT"
ssh "$HOST" "find $APP/src -mindepth 1 -delete"
git archive --format=tar HEAD | ssh "$HOST" "tar -x -C $APP/src"

echo "→ Imagen (aquí corren tipos y pruebas) y contenedor"
ssh "$HOST" "cd $APP && WMS_VERSION=$COMMIT docker compose build && docker compose up -d"

echo "→ Esperando /api/salud con la versión $COMMIT"
for _ in $(seq 30); do
  if ssh "$HOST" "docker exec wms-atlasone node -e \"fetch('http://localhost:8787/api/salud').then(r=>r.json()).then(d=>process.exit(d.version==='$COMMIT'?0:1)).catch(()=>process.exit(1))\""; then
    echo "✓ WMS $COMMIT en línea"
    exit 0
  fi
  sleep 2
done
echo "✗ El WMS no respondió con la versión $COMMIT. Revisa: ssh $HOST docker logs --tail 50 wms-atlasone" >&2
exit 1
