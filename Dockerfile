# syntax=docker/dockerfile:1.6
# WMS Atlas ONE: un proceso Node sirve la API (/api) y el frontend construido.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Si las pruebas o los tipos fallan, no hay imagen.
RUN npm run build && npm test

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    WMS_DB_PATH=/data/wms.db \
    WMS_STATIC_DIR=/app/dist \
    WMS_RESPALDOS_DIR=/respaldos
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server/src server/src
COPY server/dev/respaldo.ts server/dev/respaldo.ts
COPY --from=build /app/dist dist
RUN mkdir -p /data /respaldos && chown node:node /data /respaldos
USER node
EXPOSE 8787
ARG WMS_VERSION=desconocida
ENV WMS_VERSION=$WMS_VERSION
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:8787/api/salud').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/src/index.ts"]
