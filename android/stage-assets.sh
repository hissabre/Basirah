#!/usr/bin/env bash
# Place les fichiers de l'application dans le projet Android (lancé par GitHub Actions, après « npm run build:app »).
#  - commun : pages, ONNX Runtime Web, modèle Coran                → app/src/main/assets/www
#  - modèle Khutbah (132 Mo) : lunettes / INMO dans leurs éléments  → app/src/{glasses,inmo}/assets/www/models
#                              téléphone : pack Google Play          → models/src/main/assets/www/models
set -euo pipefail
cd "$(dirname "$0")/.."
A=android/app/src
mkdir -p $A/main/assets/www/models android/models/src/main/assets/www/models
cp public/glasses.html public/app.html $A/main/assets/www/
cp -r public/vendor $A/main/assets/www/
for d in public/models/*/; do n=$(basename "$d"); [ "$n" = fc-ar ] || cp -r "$d" $A/main/assets/www/models/; done
if [ -d public/models/fc-ar ]; then
  for f in glasses inmo; do mkdir -p $A/$f/assets/www/models; cp -r public/models/fc-ar $A/$f/assets/www/models/; done
  cp -r public/models/fc-ar android/models/src/main/assets/www/models/
else
  touch android/models/src/main/assets/www/models/.empty
fi
du -sh $A/main/assets/www $A/*/assets/www/models/fc-ar android/models/src/main/assets 2>/dev/null || true
