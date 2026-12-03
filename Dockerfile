# syntax=docker/dockerfile:1

# Base images are pinned by digest (reproducible builds); Dependabot (.github/dependabot.yml)
# proposes the new digest when a tag moves, and the release workflow rebuilds the image weekly.

# ---------- Stage 1: build renderer + bundled headless server ----------
FROM node:26-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS build

WORKDIR /app

COPY package.json package-lock.json ./
# --ignore-scripts skips the desktop Electron download and electron-builder native rebuild;
# @libsql/client uses the prebuilt linux-x64-gnu Node-API binary directly on Node 26.
RUN npm ci --ignore-scripts

COPY tsconfig.json tsconfig.node.json tsconfig.web.json ./
COPY vite.web.config.mts vite.server.config.mts ./
COPY src ./src
COPY resources ./resources
COPY scripts/docker-runtime-modules.mjs ./scripts/

# build:web = renderer only (no Electron main/preload); build:server bundles every JS
# dependency, so the runtime needs only the packages that ship a binary (/runtime).
RUN npm run build:web && npm run build:server \
  && node scripts/docker-runtime-modules.mjs /runtime

# ---------- Stage 2: lean runtime ----------
# Debian Forky (Testing) ships mkvtoolnix >= 103.0 and ffmpeg >= 9.0.2 required by SystemSidecarManager.
# Testing has no Debian security team support: the weekly rebuild is what picks up its fixes.
FROM debian:forky-slim@sha256:d337dc50fa1d5493005d8356c64244e64ec221f72204033e93a62845f2358b05 AS runtime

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
  && mkdir -p /data /config \
  && chown -R bakasub:bakasub /data /config \
  && chmod 700 /config

WORKDIR /app

COPY --from=build /runtime/node_modules ./node_modules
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
# /config holds the vault master key (master_key) and the web access settings (auth.json),
# both generated on first boot. Kept apart from /data so a copy of the database alone reveals
# no saved API key.
# Media roots (/media, /output) are configured via BAKASUB_MEDIA_DIRS (default: /media,/output).
VOLUME ["/data", "/config"]

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.BAKASUB_PORT || 8080) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

USER bakasub

CMD ["node", "out/server/index.mjs"]
