"""Assemble a Haram khutbah test set: archive.org audio + official Arabic text + official English translation.

Sources
- audio: archive.org items "<Month D, YYYY> ~ Makkah Jumuah Khutbah" and similar (dated, Gregorian)
- Arabic text: islamhouse.com articles (clean .doc/.docx, Hijri date in the description)
             islamland.com PDFs (-ar.pdf, Hijri date in the header) as a fallback
- English: islamhouse en articles and islamland -en.pdf
Everything is matched on (Hijri date ±1 day, imam).
Output: data/manifest.json + data/<key>/{audio.mp3, ar.txt, en.txt}
"""
import concurrent.futures as cf, json, os, re, subprocess, sys, unicodedata, urllib.parse, urllib.request
from datetime import date, timedelta

from hijridate import Gregorian, Hijri

OUT = sys.argv[1] if len(sys.argv) > 1 else 'data'
os.makedirs(OUT, exist_ok=True)
K = 'paV29H2gm56kvLPy'
UA = {'User-Agent': 'Mozilla/5.0 (Basirah research)'}
LOG = open(os.path.join(OUT, 'collect.log'), 'w')
def log(*a):
    print(*a); print(*a, file=LOG); LOG.flush()

def get(u, t=60):
    return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=t).read()
def J(u): return json.loads(get(u))

IMAMS = {  # latin pattern -> arabic pattern
    'shuraim': 'الشريم', 'shuraym': 'الشريم', 'sudais': 'السديس', 'humaid': 'حميد', 'humayd': 'حميد',
    'talib': 'طالب', 'khayyat': 'خياط', 'ghazzawi': 'غزاوي', 'ghazawi': 'غزاوي', 'juhany': 'الجهني', 'juhani': 'الجهني',
    'muaiqly': 'المعيقلي', 'maiqly': 'المعيقلي', 'baleelah': 'بليلة', 'dosari': 'الدوسري', 'dossary': 'الدوسري',
}
def imam_lat(s):
    s = s.lower()
    for k, v in IMAMS.items():
        if k in s: return v
    return None
def imam_ar(s):
    for v in set(IMAMS.values()):
        if v in s: return v
    return None

def hijri_of(g: date): h = Gregorian(g.year, g.month, g.day).to_hijri(); return (h.year, h.month, h.day)
def hkey(h): return f'{h[0]:04d}-{h[1]:02d}-{h[2]:02d}'
def near(h1, h2):
    try:
        a = Hijri(*h1).to_gregorian(); b = Hijri(*h2).to_gregorian()
        return abs((date(a.year, a.month, a.day) - date(b.year, b.month, b.day)).days) <= 1
    except Exception: return False

# ---------- 1. archive.org audio ----------
MONTHS = {m: i + 1 for i, m in enumerate(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'])}
def parse_gdate(title):
    t = title.lower()
    m = re.search(r'(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(20\d\d)', t)
    if m: return date(int(m.group(3)), MONTHS[m.group(1)], int(m.group(2)))
    m = re.search(r'(\d{1,2})(?:st|nd|rd|th)\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{2,4})', t)
    if m:
        y = int(m.group(3)); y = y + 2000 if y < 100 else y
        mo = [k for k in MONTHS if k.startswith(m.group(2))][0]
        return date(y, MONTHS[mo], int(m.group(1)))
    return None

audio = []
seen = set()
for q in ['makkah jumuah khutbah', 'makkah friday khutbah', 'makkah jumu\'ah khutbah']:
    u = 'https://archive.org/advancedsearch.php?' + urllib.parse.urlencode({'q': q, 'fl[]': ['identifier', 'title'], 'rows': 500, 'output': 'json'}, doseq=True)
    for d in J(u)['response']['docs']:
        ident, title = d['identifier'], d.get('title') or ''
        if ident in seen or 'translation' in title.lower() or 'tranlsation' in title.lower(): continue
        seen.add(ident)
        g = parse_gdate(title)
        if not g: continue
        audio.append({'ident': ident, 'title': title, 'g': g})
log('archive items with dates:', len(audio))

def files_of(a):
    try:
        fs = J(f'https://archive.org/metadata/{a["ident"]}/files').get('result', [])
    except Exception: return a
    mp3 = [f for f in fs if f['name'].lower().endswith('.mp3') and '32kbps' not in f['name'].lower() and 'salaah' not in f['name'].lower().replace('salaahkhutbah', '')]
    if not mp3: mp3 = [f for f in fs if f['name'].lower().endswith('.mp3')]
    if mp3:
        f = max(mp3, key=lambda f: int(f.get('size') or 0))
        a['file'] = f['name']; a['size'] = int(f.get('size') or 0)
        try: a['len'] = float(f.get('length') or 0)
        except ValueError:
            p = str(f.get('length')).split(':'); a['len'] = sum(float(x) * 60 ** i for i, x in enumerate(reversed(p)))
    a['imam'] = imam_lat(a['title'] + ' ' + a.get('file', '') + ' ' + a['ident'])
    return a
with cf.ThreadPoolExecutor(16) as ex: audio = list(ex.map(files_of, audio))
audio = [a for a in audio if a.get('file') and a.get('len', 0) > 600]
for a in audio: a['h'] = hijri_of(a['g'])
log('archive khutbah mp3 > 10 min:', len(audio))

# ---------- 2. islamhouse Arabic + English ----------
def ih_list(lang):
    out = []
    first = J(f'https://api3.islamhouse.com/v3/{K}/main/articles/{lang}/{lang}/1/50/json')
    pages = int(first['links']['pages_number'])
    def page(p):
        try: return J(f'https://api3.islamhouse.com/v3/{K}/main/articles/{lang}/{lang}/{p}/50/json')['data']
        except Exception: return []
    with cf.ThreadPoolExecutor(8) as ex:
        for d in ex.map(page, range(1, pages + 1)): out += d
    return out

HDATE = re.compile(r'(\d{1,2})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(14\d\d)')
texts = []  # {lang, h, imam, url, title, src}
for it in ih_list('ar'):
    s = (it.get('title') or '') + ' ' + (it.get('description') or '')
    if 'المسجد الحرام' not in s: continue
    m = HDATE.search(s)
    if not m: continue
    att = [a.get('url') for a in it.get('attachments', []) if a.get('url', '').lower().endswith(('.doc', '.docx'))]
    if att: texts.append({'lang': 'ar', 'h': (int(m.group(3)), int(m.group(2)), int(m.group(1))), 'imam': imam_ar(s), 'url': att[0], 'title': it.get('title'), 'src': 'islamhouse'})
for it in ih_list('en'):
    s = (it.get('title') or '') + ' ' + (it.get('description') or '')
    if not re.search(r'grand mosque|haram|makkah|mecca', s, re.I): continue
    m = HDATE.search(s)
    if not m: continue
    att = [a.get('url') for a in it.get('attachments', []) if a.get('url', '').lower().endswith(('.doc', '.docx', '.pdf'))]
    if att: texts.append({'lang': 'en', 'h': (int(m.group(3)), int(m.group(2)), int(m.group(1))), 'imam': imam_lat(s), 'url': att[0], 'title': it.get('title'), 'src': 'islamhouse'})
log('islamhouse texts:', sum(t['lang'] == 'ar' for t in texts), 'ar,', sum(t['lang'] == 'en' for t in texts), 'en')

# ---------- 3. islamland PDFs (scan ids) ----------
def head(u):
    try:
        r = urllib.request.urlopen(urllib.request.Request(u, headers=UA, method='HEAD'), timeout=20); return r.status == 200
    except Exception: return False
EN_HDR = re.compile(r'\[\s*(\d{1,2})/(\d{1,2})/(14\d\d)\s*[–-]\s*([A-Z])\s*[–-]\s*([^\]]+)\]|\[\s*([A-Z])\s*[–-]\s*([^–\]]+?)\s*[–-]\s*(\d{1,2})/(\d{1,2})/(14\d\d)\s*\]')
def islamland(i):
    u = f'https://www.islamland.com/uploads/articles/{i}-en.pdf'
    if not head(u): return None
    try:
        b = get(u, 60); p = f'/tmp/il{i}.pdf'; open(p, 'wb').write(b)
        t = subprocess.run(['pdftotext', '-l', '1', p, '-'], capture_output=True, text=True).stdout; os.remove(p)
    except Exception: return None
    m = EN_HDR.search(t)
    if not m: return None
    if m.group(1): d, mo, y, mosque, im = m.group(1), m.group(2), m.group(3), m.group(4), m.group(5)
    else: mosque, im, d, mo, y = m.group(6), m.group(7), m.group(8), m.group(9), m.group(10)
    if mosque != 'A': return None  # A = al-Masjid al-Haram (M = Masjid Nabawi)
    return {'id': i, 'h': (int(y), int(mo), int(d)), 'imam': imam_lat(im.replace('Ṭ', 'T').replace('Ā', 'A').replace('ā', 'a')), 'raw': im.strip()}
rng = range(int(os.environ.get('IL_FROM', 44000)), int(os.environ.get('IL_TO', 62000)))
il = []
with cf.ThreadPoolExecutor(48) as ex:
    for r in ex.map(islamland, rng):
        if r: il.append(r)
log('islamland Haram khutbahs (en):', len(il))
for r in il:
    texts.append({'lang': 'en', 'h': r['h'], 'imam': r['imam'], 'url': f'https://www.islamland.com/uploads/articles/{r["id"]}-en.pdf', 'title': r['raw'], 'src': 'islamland'})
    if head(f'https://www.islamland.com/uploads/articles/{r["id"]}-ar.pdf'):
        texts.append({'lang': 'ar', 'h': r['h'], 'imam': r['imam'], 'url': f'https://www.islamland.com/uploads/articles/{r["id"]}-ar.pdf', 'title': r['raw'], 'src': 'islamland'})

# ---------- 4. match ----------
def pick(lang, a):
    c = [t for t in texts if t['lang'] == lang and near(t['h'], a['h']) and (not t['imam'] or not a['imam'] or t['imam'] == a['imam'])]
    c.sort(key=lambda t: (t['src'] != 'islamhouse', t['url'].lower().endswith('.pdf')))
    return c[0] if c else None

def to_text(url, path):
    b = get(url, 120); ext = url.lower().rsplit('.', 1)[-1]
    raw = path + '.' + ext; open(raw, 'wb').write(b)
    if ext == 'doc': t = subprocess.run(['antiword', '-m', 'UTF-8.txt', raw], capture_output=True, text=True).stdout
    elif ext == 'docx':
        import docx; t = '\n'.join(p.text for p in docx.Document(raw).paragraphs)
    else:
        import fitz; t = '\n'.join(pg.get_text('text') for pg in fitz.open(raw)); t = unicodedata.normalize('NFKC', t)
    os.remove(raw); return t

man = []
for a in sorted(audio, key=lambda a: a['g']):
    ar = pick('ar', a)
    if not ar: continue
    en = pick('en', a)
    key = f'{hkey(a["h"])}_{(a["imam"] or "x")}'
    d = os.path.join(OUT, key); os.makedirs(d, exist_ok=True)
    try:
        open(os.path.join(d, 'ar.txt'), 'w').write(to_text(ar['url'], os.path.join(d, 'ar')))
        if en: open(os.path.join(d, 'en.txt'), 'w').write(to_text(en['url'], os.path.join(d, 'en')))
    except Exception as e:
        log('text fail', key, e); continue
    man.append({'key': key, 'gregorian': a['g'].isoformat(), 'hijri': hkey(a['h']), 'imam': a['imam'], 'audio': f'https://archive.org/download/{a["ident"]}/{urllib.parse.quote(a["file"])}',
                'audio_len': a.get('len'), 'ar': ar['url'], 'ar_src': ar['src'], 'ar_title': ar['title'], 'en': en['url'] if en else None, 'en_src': en['src'] if en else None})
    log('MATCH', key, a['title'], '|', ar['title'], '|', 'en' if en else '-')
json.dump(man, open(os.path.join(OUT, 'manifest.json'), 'w'), ensure_ascii=False, indent=1)
log('matched:', len(man), 'with English:', sum(1 for m in man if m['en']))
