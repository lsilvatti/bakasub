#!/usr/bin/env sh
# Empacota o instalador Windows (NSIS) a partir do Linux usando wine dentro do Docker.
# Pré-requisito: `npm run build` já executado (out/) e binários win32 do libsql presentes.
set -eu

cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  echo "docker não encontrado no PATH" >&2
  exit 1
fi

if [ ! -f out/main/index.js ]; then
  echo "out/main/index.js não encontrado: rode 'npm run build' antes" >&2
  exit 1
fi

IMAGE=electronuserland/builder:wine
VOLUME=bakasub-ebcache

if ! docker volume inspect "$VOLUME" >/dev/null 2>&1; then
  docker volume create "$VOLUME" >/dev/null
  docker run --rm -u 0 -v "$VOLUME":/cache "$IMAGE" chmod 777 /cache
fi

exec docker run --rm \
  -u "$(id -u):$(id -g)" \
  -e HOME=/tmp/home -e ELECTRON_CACHE=/cache/electron -e ELECTRON_BUILDER_CACHE=/cache/builder \
  -v "$PWD":/project -v "$VOLUME":/cache -w /project "$IMAGE" \
  npx electron-builder --win --publish never "$@"
