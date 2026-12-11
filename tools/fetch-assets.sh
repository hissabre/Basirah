#!/usr/bin/env bash
# Modèles et ONNX Runtime Web embarqués avec les applications (Android, iPhone, web) : 100 % hors ligne à l'usage.
# Partagé par les workflows GitHub (pages.yml, ios.yml). Lancé après « npm run build:app ».
set -uo pipefail
cd "$(dirname "$0")/.."
# Modèle Coran (MIT, Abdou/quran-asr-tiny)
mkdir -p public/models/quran-asr-tiny
for f in model.int8.onnx tokens.txt; do curl -fsSL --retry 3 -o public/models/quran-asr-tiny/$f https://huggingface.co/Abdou/quran-asr-tiny/resolve/main/$f || echo "::warning::modèle Coran : $f non téléchargé"; done
# Modèle Khutbah (NVIDIA FastConformer arabe, CC-BY-4.0, int8, 132 Mo en 3 parties) : branche fc-model
mkdir -p public/models/fc-ar && cp app/models/fc-ar/config.json public/models/fc-ar/
if git clone -q -b fc-model --depth 1 "https://github.com/${GITHUB_REPOSITORY:-hissabre/Basirah}" /tmp/fc 2>/dev/null; then
  cp /tmp/fc/model.int8.onnx.part* public/models/fc-ar/
  python3 -c "import os,json;d='public/models/fc-ar';p=sorted(f for f in os.listdir(d) if '.onnx.part' in f);json.dump({'parts':p,'size':sum(os.path.getsize(d+'/'+f) for f in p)},open(d+'/model.parts.json','w'))"
else echo "::warning::modèle Khutbah non récupéré"; fi
# ONNX Runtime Web (même origine : fonctionne hors ligne)
mkdir -p public/vendor/ort
for f in ort.wasm.min.js ort-wasm-simd-threaded.wasm ort-wasm-simd-threaded.mjs; do curl -fsSL --retry 3 -o public/vendor/ort/$f https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/$f || echo "::warning::ONNX Runtime Web : $f non téléchargé"; done
du -sh public/models/* public/vendor/ort 2>/dev/null
