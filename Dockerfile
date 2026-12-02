# syntax=docker/dockerfile:1

# ---------- Stage 1: production node_modules (linux/amd64 glibc) ----------
FROM node:26-trixie-slim AS deps

WORKDIR /app

COPY package.json package-lock.json ./
# --ignore-scripts skips desktop Electron download and electron-builder native rebuild;
# @libsql/client uses the prebuilt linux-x64-gnu Node-API binary directly on Node 26.
RUN npm ci --omit=dev --ignore-scripts \
  && rm -rf \
    node_modules/7zip-bin/win \
    node_modules/7zip-bin/mac \
    node_modules/7zip-bin/linux/arm* \
    node_modules/7zip-bin/linux/ia32 \
    node_modules/@libsql/linux-x64-musl

# ---------- Stage 2: build renderer + headless server ----------
FROM node:26-trixie-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY tsconfig.json tsconfig.node.json tsconfig.web.json ./
COPY electron.vite.config.ts vite.server.config.mts drizzle.config.ts ./
COPY src ./src
COPY resources ./resources
COPY drizzle ./drizzle

RUN npm run build && npm run build:server

# ---------- Stage 3: lean runtime ----------
# Debian Forky (Testing) ships mkvtoolnix >= 103.0 and ffmpeg >= 9.0.2 required by SystemSidecarManager.
FROM debian:forky-slim AS runtime

ARG BAKASUB_UID=1000
ARG BAKASUB_GID=1000

COPY --from=build /usr/local/bin/node /usr/local/bin/node

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    libatomic1 \
    mkvtoolnix \
  && rm -rf /var/lib/apt/lists/* \
  && node --version \
  && mkvmerge --version \
  && mkvextract --version \
  && ffmpeg -version

RUN groupadd --gid "${BAKASUB_GID}" bakasub \
  && useradd --uid "${BAKASUB_UID}" --gid "${BAKASUB_GID}" --home-dir /data --shell /usr/sbin/nologin bakasub \
  && mkdir -p /data \
  && chown -R bakasub:bakasub /data

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/out/server ./out/server
COPY --from=build /app/out/renderer ./out/renderer
COPY package.json ./
COPY drizzle ./drizzle

ENV NODE_ENV=production \
    BAKASUB_HOST=0.0.0.0 \
    BAKASUB_PORT=8080 \
    BAKASUB_DATA_DIR=/data \
    BAKASUB_SIDECARS=system

# /data holds SQLite (WAL), logs and cache — mount on local disk, never NFS.
# Media roots (/media, /output) are configured via BAKASUB_MEDIA_DIRS (default: /media,/output).
VOLUME ["/data"]

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.BAKASUB_PORT || 8080) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

USER bakasub

CMD ["node", "out/server/index.mjs"]
