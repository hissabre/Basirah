set +e
pip install -q pymupdf
curl -s -A 'Mozilla/5.0' -o a.pdf https://www.islamland.com/uploads/articles/52512-ar.pdf
python3 - <<'PY' > mupdf.txt
import fitz, unicodedata
d = fitz.open('a.pdf')
for p in d.pages(0, 2):
    t = p.get_text('text')
    print('=== RAW'); print(t[:1500])
    print('=== NFKC'); print(unicodedata.normalize('NFKC', t)[:1500])
PY
for u in "https://api3.islamhouse.com/v3/paV29H2gm56kvLPy/main/get-item/2792/ar/json" "https://api3.islamhouse.com/v3/paV29H2gm56kvLPy/main/sitecontent/ar/ar/json"; do echo "## $u"; curl -s -A 'Mozilla/5.0' "$u" | head -c 1500; echo; done > ihapi.txt
curl -s -A 'Mozilla/5.0' "https://islamhouse.com/ar/articles/" | grep -o 'href="[^"]*' | head -30 >> ihapi.txt
rm -f a.pdf
