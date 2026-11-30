set +e
sudo apt-get -qq install -y poppler-utils antiword >/dev/null 2>&1
for id in 52512 53376 52137 56243 47992; do for l in ar en fr; do
  code=$(curl -s -A 'Mozilla/5.0' -o $id-$l.pdf -w '%{http_code}' https://www.islamland.com/uploads/articles/$id-$l.pdf); echo "$id-$l $code $(stat -c%s $id-$l.pdf)"
  [ "$code" = 200 ] && pdftotext -layout $id-$l.pdf - | head -40 > $id-$l.txt && pdftotext $id-$l.pdf - | sed -n '20,45p' > $id-$l.raw.txt
done; done > probe.txt
curl -s -A 'Mozilla/5.0' "https://d1.islamhouse.com/data/ar/ih_articles/chain/Khotabol_Haramain_eshrefain/" | head -c 3000 > ih_dir.txt
curl -s -A 'Mozilla/5.0' -o ih.doc "https://d1.islamhouse.com/data/ar/ih_articles/chain/Khotabol_Haramain_eshrefain/ar_Positive_reality_in_Muslim_societies.doc"; antiword -m UTF-8.txt ih.doc 2>&1 | head -60 > ih_doc.txt
rm -f *.pdf ih.doc
