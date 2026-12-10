#!/usr/bin/env bash
# Regenerates the raster icons from resources/icon.svg (the only source of truth).
#   resources/icon.png  512 px, window icon on Linux (Electron cannot read SVG)
#   build/icon.png      1024 px, electron-builder (Linux AppImage, macOS)
#   build/icon.ico      16–256 px, electron-builder (Windows)
# Needs rsvg-convert (librsvg) and ImageMagick (`magick` or `convert`).
set -euo pipefail
cd "$(dirname "$0")/.."

src=resources/icon.svg
if [ ! -f "$src" ]; then
  echo "missing source icon: $src" >&2
  exit 1
fi

command -v rsvg-convert >/dev/null 2>&1 || {
  echo "rsvg-convert not found (install librsvg)" >&2
  exit 1
}
if command -v magick >/dev/null 2>&1; then
  im=magick
elif command -v convert >/dev/null 2>&1; then
  im=convert
else
  echo "ImageMagick not found (install magick/convert)" >&2
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p build

rsvg-convert -w 512 -h 512 "$src" -o resources/icon.png
rsvg-convert -w 1024 -h 1024 "$src" -o build/icon.png

sizes=(16 24 32 48 64 128 256)
pngs=()
for s in "${sizes[@]}"; do
  out="$tmp/$s.png"
  rsvg-convert -w "$s" -h "$s" "$src" -o "$out"
  pngs+=("$out")
done
"$im" "${pngs[@]}" build/icon.ico
echo "icons regenerated from $src"
