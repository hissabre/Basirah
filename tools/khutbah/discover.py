import json, urllib.request, urllib.parse
def get(u):
    try: return urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'}), timeout=60).read()
    except Exception as e: return str(e).encode()
items = {}
for q in ['khutbah shuraim', 'khutbah talib', 'khutbah sudais', 'khutbah humaid', 'khutbah haram', 'خطبة المسجد الحرام', 'خطب الحرم', 'khutab haram', 'جمعة الحرم المكي']:
    u = 'https://archive.org/advancedsearch.php?' + urllib.parse.urlencode({'q': q, 'fl[]': ['identifier', 'title'], 'rows': 100, 'output': 'json'}, doseq=True)
    try:
        for d in json.loads(get(u))['response']['docs']: items[d['identifier']] = d.get('title')
    except Exception as e: print('ERR', q, e)
out = open('ia_files.txt', 'w')
for i, (k, t) in enumerate(sorted(items.items())):
    if any(x in k.lower() for x in ['irshadmedia', 'rabie']): continue
    out.write(f'## {k} | {t}\n')
    try:
        fs = json.loads(get(f'https://archive.org/metadata/{k}/files')).get('result', [])
        for f in fs:
            n = f['name']
            if n.lower().endswith(('.mp3', '.ogg', '.m4a', '.wav', '.pdf', '.txt', '.doc', '.docx')): out.write(f"   {n} {f.get('size')} {f.get('length')}\n")
    except Exception as e: out.write(f'   ERR {e}\n')
out.close()
m = open('mendeley.txt', 'w')
try:
    for f in json.loads(get('https://data.mendeley.com/public-api/datasets/fnz5bt24st/files?folder_id=root&version=1')):
        m.write(f"{f['filename']} {f.get('size')} {(f.get('content_details') or {}).get('download_url')}\n")
except Exception as e: m.write(str(e))
w = open('web.txt', 'w')
for u in ['https://www.alukah.net/sharia/0/5121/', 'https://www.islamland.com/uploads/articles/56243-en.pdf', 'https://islamhouse.com/']:
    try: r = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'}), timeout=30); w.write(f'{u} {r.status}\n')
    except Exception as e: w.write(f'{u} {e}\n')
