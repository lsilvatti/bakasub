#!/usr/bin/env sh
# Checagens + bump de versão + commit + tag + push.
# Uso: npm run release:<patch|minor|major> ou npm run release -- <x.y.z|prerelease ...>
# O push da tag `v*` dispara .github/workflows/release.yml (draft release).
set -eu

if [ $# -eq 0 ]; then
  echo "uso: npm run release -- <patch|minor|major|x.y.z>" >&2
  exit 1
fi

BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" != "main" ]; then
  echo "release só a partir de main (atual: $BRANCH)" >&2
  exit 1
fi

if [ -n "$(git status --porcelain)" ]; then
  echo "working tree suja: faça commit ou stash antes" >&2
  exit 1
fi

git fetch --quiet origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  echo "main local difere de origin/main: sincronize antes" >&2
  exit 1
fi

# Mesmas checagens do CI antes de criar a tag: uma tag com CI vermelho queima a versão (tags nunca são reutilizadas).
npm run lint
npm run typecheck
npm test
npm run db:check

# Atualiza package.json + package-lock.json, cria o commit e a tag anotada vX.Y.Z.
npm version "$@" -m "chore(release): v%s"

VERSION=$(node -p "require('./package.json').version")
# --atomic: ou o commit e a tag sobem juntos, ou nenhum sobe.
git push --atomic origin main "v$VERSION"
