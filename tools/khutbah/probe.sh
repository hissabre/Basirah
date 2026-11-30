set +e
K=paV29H2gm56kvLPy
curl -s "https://api3.islamhouse.com/v3/$K/main/articles/ar/ar/1/3/json" > ih_art_p1.json
python3 - <<'PY' > ih_scan.txt
import json, urllib.request
K='paV29H2gm56kvLPy'
def J(u): return json.loads(urllib.request.urlopen(u, timeout=60).read())
first = J(f'https://api3.islamhouse.com/v3/{K}/main/articles/ar/ar/1/50/json')
print(json.dumps(first.get('links', first if isinstance(first, list) else {}), ensure_ascii=False)[:500])
data = first['data'] if isinstance(first, dict) and 'data' in first else first
hits = []
pages = int(first.get('links', {}).get('pages_number', 40)) if isinstance(first, dict) else 40
for pg in range(1, pages + 1):
    try: d = J(f'https://api3.islamhouse.com/v3/{K}/main/articles/ar/ar/{pg}/50/json')
    except Exception as e: print('ERR', pg, e); continue
    for it in (d['data'] if isinstance(d, dict) else d):
        s = json.dumps(it, ensure_ascii=False)
        if 'المسجد الحرام' in s or 'الحرم المكي' in s or 'الحرمين' in s:
            hits.append({'id': it.get('id'), 'title': it.get('title'), 'desc': (it.get('description') or '')[:160], 'att': [a.get('url') for a in it.get('attachments', [])]})
print(len(hits))
for h in hits: print(json.dumps(h, ensure_ascii=False))
PY
