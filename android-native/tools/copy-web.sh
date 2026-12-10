#!/bin/sh
# Copie l'application web de Lutrin (racine du dépôt) dans les ressources de l'application Android.
set -e
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="$ROOT/android-native/app/src/main/assets/www"
rm -rf "$DEST"
mkdir -p "$DEST"
cp "$ROOT/index.html" "$ROOT/app.js" "$ROOT/native.js" "$ROOT/style.css" "$ROOT/manifest.webmanifest" "$DEST/"
cp -r "$ROOT/lib" "$ROOT/icons" "$DEST/"
# Version des fichiers embarqués = celle du service worker (sert aux mises à jour automatiques)
grep -m1 "const VERSION" "$ROOT/sw.js" | sed -E "s/.*'(lutrin-v[0-9]+)'.*/\1/" > "$DEST/version.txt"
echo "Application web copiée : $(cat "$DEST/version.txt"), $(du -sh "$DEST" | cut -f1)"
