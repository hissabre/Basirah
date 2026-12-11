#!/usr/bin/env bash
# Garde-fous après construction : chaque application existe, a le bon identifiant, vise l'API exigée,
# contient le moteur Coran natif pour ses processeurs et des bibliothèques alignées 16 Ko (Android 15+).
set -uo pipefail
cd "$(dirname "$0")/.."
AAPT2=$(ls "${ANDROID_HOME:-/usr/local/lib/android/sdk}"/build-tools/*/aapt2 2>/dev/null | sort -V | tail -1); AAPT2=${AAPT2:-aapt2}
fail=0; err() { echo "::error::$*"; fail=1; }
check() { # fichier identifiant abis-attendus
  local f=$1 id=$2; shift 2
  [ -f "$f" ] || { err "$f absent"; return; }
  local b; b=$("$AAPT2" dump badging "$f" 2>/dev/null)
  echo "$b" | grep -q "package: name='$id'" || err "$f : identifiant attendu $id"
  echo "$b" | grep -q "targetSdkVersion:'36'" || err "$f : targetSdk 36 attendu"
  for abi in "$@"; do unzip -l "$f" "lib/$abi/libonnxruntime.so" >/dev/null 2>&1 || err "$f : moteur Coran natif absent pour $abi"; done
  unzip -l "$f" 'assets/www/app.html' >/dev/null 2>&1 || err "$f : interface absente"
  unzip -l "$f" 'assets/www/models/quran-asr-tiny/model.int8.onnx' >/dev/null 2>&1 || err "$f : modèle Coran absent"
  for so in $(unzip -Z1 "$f" | grep '^lib/arm64-v8a/.*\.so$'); do
    unzip -p "$f" "$so" > /tmp/x.so; readelf -lW /tmp/x.so | awk '/LOAD/{print $NF}' | grep -qv 0x4000 && err "$f : $so non aligné 16 Ko"
  done
  echo "OK $f ($(du -m "$f" | cut -f1) Mo)"
}
check public/basirah-glasses.apk app.basirah.glasses arm64-v8a
check public/basirah-inmo.apk app.basirah.glasses.inmo armeabi-v7a arm64-v8a
check public/basirah-phone.apk app.basirah.quran arm64-v8a
[ -f public/basirah-inmo-emu.apk ] && check public/basirah-inmo-emu.apk app.basirah.glasses.inmo x86_64
unzip -l public/basirah-phone.apk 'assets/www/models/fc-ar/*' >/dev/null 2>&1 || echo "::warning::APK téléphone : modèle Khutbah absent"
exit $fail
