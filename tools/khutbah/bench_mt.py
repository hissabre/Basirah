"""Arabic -> English/French translation benchmark on Haram khutbahs.
usage: bench_mt.py <model> <data_dir> <out.json> [n_docs] [source]
source = 'text' : official Arabic text (islamland, repaired) -> compare with the official English translation
source = path to an ASR result json from bench_e2e (hyp per key) : end-to-end
Scores: chrF++ and BLEU (sacrebleu) on the whole khutbah body against the official English; speed in words/s.
Also writes French for the first passages (no official French reference: shown side by side for reading)."""
import json, os, re, subprocess, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from arfix import Fixer
import sacrebleu

MODEL, DATA, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
NDOC = int(sys.argv[4]) if len(sys.argv) > 4 else 4
SOURCE = sys.argv[5] if len(sys.argv) > 5 else 'text'
man = list({m['key']: m for m in json.load(open(os.path.join(DATA, 'manifest.json')))}.values())
fixer = Fixer([open(os.path.join(DATA, m['key'], 'ar.txt')).read() for m in man if m['ar_src'] == 'islamhouse'])

def body_ar(t):
    i = t.find('الخطبة الأولى')
    t = t[i:] if i >= 0 else t
    t = re.sub(r'[ً-ْٰـ]', '', t)               # diacritics (split badly in these PDFs)
    t = re.sub(r'\(\s*\d+\s*\)|\[[^\]]{0,40}\]|\d+', ' ', t)
    t = re.sub(r'Friday\.alharamain\.sa|-\s*\d+\s*-', ' ', t)
    return re.sub(r'\s+', ' ', t).strip()
def body_en(t):
    i = t.find('Part One'); i = i if i >= 0 else t.find('Part  One')
    t = t[i:] if i >= 0 else t
    t = re.sub(r'\[[^\]]*\]|\(\s*\d+\s*\)|Friday\.alharamain\.sa', ' ', t)
    return re.sub(r'\s+', ' ', t).strip()
def chunks(ar, max_words=45):
    sents = [s.strip() for s in re.split(r'(?<=[\.\!\؟\?؛:])\s+|\n+', ar) if s.strip()]
    out, cur = [], []
    for s in sents:
        w = s.split()
        if cur and len(cur) + len(w) > max_words: out.append(' '.join(cur)); cur = []
        cur += w
        while len(cur) > max_words * 1.6: out.append(' '.join(cur[:max_words])); cur = cur[max_words:]
    if cur: out.append(' '.join(cur))
    return out

docs, _seen = [], set()
for m in man:
    if m.get('en') and m['ar_src'] == 'islamland' and m['en'] not in _seen: _seen.add(m['en']); docs.append(m)
by = {}
for m in docs: by.setdefault(m['imam'] or 'x', []).append(m)
sel = []
while len(sel) < NDOC and any(by.values()):
    for k in sorted(by):
        if by[k] and len(sel) < NDOC: sel.append(by[k].pop(len(by[k]) // 3))
e2e = json.load(open(SOURCE)) if SOURCE != 'text' else None
QURAN = os.environ.get('QURAN') == '1'
if QURAN:
    from quran_spot import Quran
    Q = Quran()

def pipeline_units(item, max_words=40):
    """ASR transcript -> ordered units: ('mt', arabic_chunk) or ('q', label, ar) using Whisper segments as sentence hints."""
    words, bounds = [], set()
    for seg in item['segments']:
        words += seg[2].split(); bounds.add(len(words))
    spans = Q.find(words) if QURAN else []
    units, i = [], 0
    def flush(a, b):
        cur = []
        for j in range(a, b):
            cur.append(words[j])
            if (j + 1 in bounds and len(cur) >= 12) or len(cur) >= max_words: units.append(('mt', ' '.join(cur))); cur = []
        if cur: units.append(('mt', ' '.join(cur)))
    for (a, b, i0, i1, r) in spans:
        if a > i: flush(i, a)
        units.append(('q', (i0, i1), ' '.join(words[a:b]))); i = b
    flush(i, len(words))
    # bribes de 1-2 mots collées à un verset (« يا », dernier mot du verset) : rattachées au verset
    out = []
    for k, u in enumerate(units):
        if u[0] == 'mt' and len(u[1].split()) <= 2 and ((k + 1 < len(units) and units[k + 1][0] == 'q') or (out and out[-1][0] == 'q')):
            continue
        out.append(u)
    return out

# ---------------- model wrappers: f(list[str], tgt) -> list[str] ----------------
def make(model):
    if model.startswith('opus-'):
        from transformers import MarianMTModel, MarianTokenizer
        import torch; torch.set_num_threads(os.cpu_count())
        ms = {}
        def tr(xs, tgt):
            rid = {'en': 'Helsinki-NLP/opus-mt-ar-en', 'fr': 'Helsinki-NLP/opus-mt-ar-fr'}[tgt]
            if rid not in ms: ms[rid] = (MarianTokenizer.from_pretrained(rid), MarianMTModel.from_pretrained(rid).eval())
            tok, m = ms[rid]; out = []
            for i in range(0, len(xs), 8):
                b = tok(xs[i:i + 8], return_tensors='pt', padding=True, truncation=True, max_length=400)
                with torch.no_grad(): g = m.generate(**b, num_beams=4, max_new_tokens=300)
                out += tok.batch_decode(g, skip_special_tokens=True)
            return out
        return tr
    if model.startswith('nllb-'):
        from transformers import AutoTokenizer, AutoModelForSeq2SeqLM
        import torch; torch.set_num_threads(os.cpu_count())
        rid = {'nllb-600m': 'facebook/nllb-200-distilled-600M', 'nllb-1.3b': 'facebook/nllb-200-distilled-1.3B'}[model]
        tok = AutoTokenizer.from_pretrained(rid, src_lang='arb_Arab'); m = AutoModelForSeq2SeqLM.from_pretrained(rid).eval()
        def tr(xs, tgt):
            code = {'en': 'eng_Latn', 'fr': 'fra_Latn'}[tgt]; out = []
            for i in range(0, len(xs), 8):
                b = tok(xs[i:i + 8], return_tensors='pt', padding=True, truncation=True, max_length=400)
                with torch.no_grad(): g = m.generate(**b, forced_bos_token_id=tok.convert_tokens_to_ids(code), num_beams=4, max_new_tokens=300)
                out += tok.batch_decode(g, skip_special_tokens=True)
            return out
        return tr
    if model.startswith('llm-'):
        gguf = {
            'llm-qwen2.5-3b': 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf',
            'llm-qwen2.5-7b': 'https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf',
            'llm-qwen3-4b': 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
            'llm-gemma3-4b': 'https://huggingface.co/ggml-org/gemma-3-4b-it-GGUF/resolve/main/gemma-3-4b-it-Q4_K_M.gguf',
            'llm-gemma3-12b': 'https://huggingface.co/ggml-org/gemma-3-12b-it-GGUF/resolve/main/gemma-3-12b-it-Q4_K_M.gguf',
            'llm-gemma3n-e4b': 'https://huggingface.co/unsloth/gemma-3n-E4B-it-GGUF/resolve/main/gemma-3n-E4B-it-Q4_K_M.gguf',
            'llm-gemma3n-e2b': 'https://huggingface.co/unsloth/gemma-3n-E2B-it-GGUF/resolve/main/gemma-3n-E2B-it-Q4_K_M.gguf',
            'llm-gemma4-e2b': 'https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF/resolve/main/gemma-4-E2B-it-Q4_K_M.gguf',
            'llm-gemma4-e4b': 'https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_K_M.gguf',
        }[model]
        path = '/tmp/model.gguf'
        if not os.path.exists(path): urllib.request.urlretrieve(gguf, path)
        globals()['MODEL_MB'] = os.path.getsize(path) / 1e6
        srv = subprocess.Popen(['llama-server', '-m', path, '-c', '4096', '-t', str(os.cpu_count()), '--port', '8089', '-np', '1'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(240):
            try:
                if json.loads(urllib.request.urlopen('http://127.0.0.1:8089/health', timeout=2).read()).get('status') == 'ok': break
            except Exception: pass
            time.sleep(1)
        LANG = {'en': 'English', 'fr': 'French'}
        def ask(msgs):
            req = urllib.request.Request('http://127.0.0.1:8089/v1/chat/completions', data=json.dumps({'messages': msgs, 'temperature': 0, 'max_tokens': 400}).encode(), headers={'Content-Type': 'application/json'})
            return json.loads(urllib.request.urlopen(req, timeout=600).read())['choices'][0]['message']['content'].strip()
        def tr(xs, tgt):
            out, prev = [], ''
            sysm = (f'You translate Friday sermons (khutbahs) delivered at al-Masjid al-Haram from Arabic into {LANG[tgt]}, for pilgrims. '
                    'Translate faithfully and completely, in clear natural language, keeping the meaning of every sentence. '
                    'Use the usual Islamic terms (Allah, the Prophet ﷺ, Qur\'an, Sunnah, taqwa may be glossed). '
                    'The Arabic may contain small transcription errors: translate the intended meaning. Output only the translation.')
            for x in xs:
                u = f'Translate this passage (one piece of a longer sermon, translate only this piece):\n{x}'
                msgs = [{'role': 'system', 'content': sysm}, {'role': 'user', 'content': u}]
                if model.startswith('llm-qwen3') or model.startswith('llm-qwen2'): pass
                out.append(re.sub(r'<think>.*?</think>', '', ask(msgs), flags=re.S).strip()); prev = x
            return out
        return tr
    raise SystemExit('unknown model ' + model)

t0 = time.time(); tr = make(MODEL); load_s = time.time() - t0
rows = []
for d in sel:
    ref = body_en(open(os.path.join(DATA, d['key'], 'en.txt')).read())
    if e2e:
        if d['key'] not in e2e: continue
        src = e2e[d['key']]['text']
    else: src = fixer.fix(body_ar(open(os.path.join(DATA, d['key'], 'ar.txt')).read()))
    if e2e and QURAN:
        units = pipeline_units(e2e[d['key']])
        xs = [u[1] for u in units if u[0] == 'mt']
        t0 = time.time(); mt = iter(tr(xs, 'en')); dt = time.time() - t0
        hyp = [next(mt) if u[0] == 'mt' else f"[Qur'an {Q.label(*u[1])}] {Q.translation(*u[1], 'en')}" for u in units]
        xs = [u[1] if u[0] == 'mt' else u[2] for u in units]
    else:
        xs = chunks(src)
        t0 = time.time(); hyp = tr(xs, 'en'); dt = time.time() - t0
    full = ' '.join(hyp)
    chrf = sacrebleu.corpus_chrf([full], [[ref]], word_order=2).score
    bleu = sacrebleu.corpus_bleu([full], [[ref]]).score
    if e2e and QURAN:
        u8 = units[:10]; frm = iter(tr([u[1] for u in u8 if u[0] == 'mt'], 'fr'))
        fr = [next(frm) if u[0] == 'mt' else f"[Coran {Q.label(*u[1])}] {Q.translation(*u[1], 'fr')}" for u in u8]
    else: fr = tr(xs[:6], 'fr')
    rows.append({'key': d['key'], 'imam': d['imam'], 'chunks': len(xs), 'src_words': len(src.split()), 'secs': dt, 'words_per_s': len(src.split()) / dt,
                 'chrf': chrf, 'bleu': bleu, 'sample': [{'ar': a, 'en': e} for a, e in zip(xs[:40], hyp[:40])], 'fr': [{'ar': a, 'fr': f} for a, f in zip(xs, fr)], 'hyp_full': full,
                 'ref_start': ref[:1500]})
    print(f"{d['key']}: chrF++ {chrf:.1f} BLEU {bleu:.1f} {len(src.split()) / dt:.1f} w/s", flush=True)
import statistics as st
summary = {'model': MODEL, 'source': 'text' if not e2e else ('asr+quran' if QURAN else 'asr'), 'docs': len(rows), 'chrf': st.mean(r['chrf'] for r in rows), 'bleu': st.mean(r['bleu'] for r in rows),
           'words_per_s': st.mean(r['words_per_s'] for r in rows), 'load_s': load_s, 'cpu': os.cpu_count(), 'model_mb': globals().get('MODEL_MB')}
print(json.dumps(summary))
json.dump({'summary': summary, 'rows': rows}, open(OUT, 'w'), ensure_ascii=False, indent=1)

