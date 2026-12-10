#!/usr/bin/env sh
# Checagens + bump de versão + commit + tag + push.
# Uso:
#   npm run release:<patch|minor|major> [-- --dry-run]
#   npm run release:rc [-- [patch|minor|major|x.y.z-rc.n]] [--dry-run]
#   npm run release -- <x.y.z|prerelease ...> [--dry-run]
# O push da tag `v*` dispara .github/workflows/release.yml (draft release; pre-release se houver `-`).
set -eu

cd "$(dirname "$0")/.."

RC_MODE=0
if [ "${1:-}" = "rc" ]; then
  RC_MODE=1
  shift
fi

DRY_RUN=0
count=$#
i=0
while [ "$i" -lt "$count" ]; do
  arg="$1"
  shift
  if [ "$arg" = "--dry-run" ]; then
    DRY_RUN=1
  else
    set -- "$@" "$arg"
  fi
  i=$((i + 1))
done

if [ "$RC_MODE" -eq 1 ]; then
  if [ $# -eq 0 ]; then
    set -- prerelease --preid=rc
  else
    case "$1" in
      patch|minor|major)
        level="$1"
        shift
        set -- "pre$level" --preid=rc "$@"
        ;;
      prepatch|preminor|premajor|prerelease)
        has_preid=0
        for a in "$@"; do
          case "$a" in --preid|--preid=*) has_preid=1 ;; esac
        done
        if [ "$has_preid" -eq 0 ]; then
          set -- "$@" --preid=rc
        fi
        ;;
      -*)
        set -- prerelease "$@"
        ;;
      *)
        case "$1" in
          *-*) ;;
          *)
            echo "release:rc exige versão de pré-release (ex.: 1.4.0-rc.0) ou patch|minor|major" >&2
            exit 1
            ;;
        esac
        ;;
    esac
  fi
elif [ $# -eq 0 ]; then
  echo "uso: npm run release -- <patch|minor|major|x.y.z> [--dry-run]" >&2
  echo "     npm run release:rc [-- [patch|minor|major|x.y.z-rc.n]] [--dry-run]" >&2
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

git fetch --quiet --tags origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  echo "main local difere de origin/main: sincronize antes" >&2
  exit 1
fi

CURRENT_VERSION=$(node -p "require('./package.json').version")
NPM_BIN=$(command -v npm)
NEXT_VERSION=$(
  node -e '
    const { realpathSync } = require("node:fs");
    const { dirname, join } = require("node:path");
    const [current, npmBin, ...args] = process.argv.slice(1);
    let semver;
    try {
      semver = require(join(dirname(realpathSync(npmBin)), "..", "node_modules", "semver"));
    } catch {
      process.exit(0);
    }
    let preid;
    let target;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.startsWith("--preid=")) preid = a.slice("--preid=".length);
      else if (a === "--preid" && i + 1 < args.length) preid = args[++i];
      else if (!a.startsWith("-") && !target) target = a;
    }
    if (!target) process.exit(0);
    const bumps = ["major", "minor", "patch", "premajor", "preminor", "prepatch", "prerelease"];
    const next = bumps.includes(target) ? semver.inc(current, target, preid) : semver.valid(target);
    if (!next) {
      console.error("versão inválida:", target);
      process.exit(2);
    }
    if (next === current) {
      console.error("nova versão igual à atual:", current);
      process.exit(2);
    }
    process.stdout.write(next);
  ' "$CURRENT_VERSION" "$NPM_BIN" "$@"
)

if [ -n "$NEXT_VERSION" ]; then
  if git rev-parse -q --verify "refs/tags/v$NEXT_VERSION" >/dev/null 2>&1; then
    echo "tag v$NEXT_VERSION já existe (tags nunca são reutilizadas)" >&2
    exit 1
  fi
  echo "Release: v$CURRENT_VERSION -> v$NEXT_VERSION"
fi

# Mesmas checagens do CI antes de criar a tag: uma tag com CI vermelho queima a versão (tags nunca são reutilizadas).
npm run check
npx electron-vite build

if [ "$DRY_RUN" -eq 1 ]; then
  echo "dry-run concluído: nenhuma versão alterada, nenhum commit/tag criado."
  exit 0
fi

# Atualiza package.json + package-lock.json, cria o commit e a tag anotada vX.Y.Z.
npm version "$@" -m "chore(release): v%s"

VERSION=$(node -p "require('./package.json').version")
# --atomic: ou o commit e a tag sobem juntos, ou nenhum sobe.
if ! git push --atomic origin main "v$VERSION"; then
  echo "" >&2
  echo "push falhou. Para desfazer o commit e a tag locais:" >&2
  echo "  git tag -d \"v$VERSION\" && git reset --hard HEAD~1" >&2
  exit 1
fi

case "$VERSION" in
  *-*) echo "Pré-release v$VERSION enviada (o CI criará um rascunho marcado como pre-release)." ;;
  *) echo "Release v$VERSION enviada (o CI criará um rascunho para revisão e publicação)." ;;
esac
