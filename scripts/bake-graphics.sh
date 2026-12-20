#!/usr/bin/env bash
set -euo pipefail

# Rasterize vector SVG icon & Play Store sources to exact target PNG resolutions.
# Uses resvg from nixpkgs (or PATH if already installed).
if command -v resvg >/dev/null 2>&1; then
  RESVG=(resvg)
else
  RESVG=(nix run nixpkgs#resvg --)
fi

"${RESVG[@]}" -w 1024 -h 1024 apps/mobile/assets/icon.svg apps/mobile/assets/icon.png
"${RESVG[@]}" -w 1024 -h 1024 apps/mobile/assets/adaptive-icon.svg apps/mobile/assets/adaptive-icon.png
"${RESVG[@]}" -w 1024 -h 1024 apps/mobile/assets/adaptive-icon-background.svg apps/mobile/assets/adaptive-icon-background.png
"${RESVG[@]}" -w 1024 -h 1024 apps/mobile/assets/monochrome-icon.svg apps/mobile/assets/monochrome-icon.png
"${RESVG[@]}" -w 1024 -h 1024 apps/mobile/assets/splash-icon.svg apps/mobile/assets/splash-icon.png

"${RESVG[@]}" -w 512 -h 512 apps/mobile/assets/icon.svg store/play-icon-512.png
"${RESVG[@]}" -w 1024 -h 500 store/feature-graphic.svg store/feature-graphic.png

"${RESVG[@]}" -w 1200 -h 630 apps/web/assets/og-image.svg apps/web/public/og-image.png
"${RESVG[@]}" -w 180 -h 180 apps/mobile/assets/icon.svg apps/web/public/apple-touch-icon.png
cp apps/mobile/assets/icon.svg apps/web/public/favicon.svg
