#!/usr/bin/env bash
# Application téléphone : AAB pour Google Play + APK universelle de test (même contenu, installable à la main).
set -euo pipefail
cd "$(dirname "$0")/.."
AAPT2=$(ls "${ANDROID_HOME:-/usr/local/lib/android/sdk}"/build-tools/*/aapt2 2>/dev/null | sort -V | tail -1); AAPT2=${AAPT2:-aapt2}
AAB=android/app/build/outputs/bundle/phoneRelease/app-phone-release.aab
BT=/tmp/bundletool.jar
[ -f $BT ] || curl -fsSL --retry 3 -o $BT https://github.com/google/bundletool/releases/download/1.18.1/bundletool-all-1.18.1.jar
if [ -n "${UPLOAD_KEYSTORE:-}" ]; then KS=(--ks="$UPLOAD_KEYSTORE" --ks-pass=pass:"$UPLOAD_KEYSTORE_PASSWORD" --ks-key-alias="${UPLOAD_KEY_ALIAS:-upload}" --key-pass=pass:"$UPLOAD_KEYSTORE_PASSWORD")
else KS=(--ks=android/beta.keystore --ks-pass=pass:basirahbeta --ks-key-alias=basirah --key-pass=pass:basirahbeta); fi
rm -f /tmp/u.apks /tmp/d.apks
java -jar $BT build-apks --bundle=$AAB --output=/tmp/u.apks --mode=universal "${KS[@]}"
unzip -p /tmp/u.apks universal.apk > public/basirah-phone.apk
cp $AAB public/basirah-quran.aab
# Taille téléchargée depuis Google Play, par appareil (limite : 200 Mo pour le module principal)
java -jar $BT build-apks --bundle=$AAB --output=/tmp/d.apks "${KS[@]}"
echo "TAILLES (téléchargement Google Play, octets) :"; java -jar $BT get-size total --apks=/tmp/d.apks --dimensions=ABI || true
"$AAPT2" dump badging public/basirah-phone.apk 2>/dev/null | grep -E "^package|sdkVersion|targetSdk|application-label:|uses-permission" || true
ls -la public/basirah-phone.apk public/basirah-quran.aab
