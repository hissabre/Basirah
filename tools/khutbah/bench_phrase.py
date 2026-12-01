"""Traduction phrase par phrase (à chaque pause), comme des lunettes de traduction : chaque segment reconnu est traduit
dès qu'il se termine, avec les 2 segments précédents en contexte. Les versets repérés gardent leur traduction publiée.
usage: bench_phrase.py <model> <data_dir> <e2e-asr.json> <out.json> [n_docs]
Mesures : chrF++ du texte obtenu contre la traduction officielle, latence par phrase, vitesse."""
import json, os, re, subprocess, sys, time, urllib.request, statistics as st
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sacrebleu
from quran_spot import Quran
MODEL, DATA, ASR, OUT = sys.argv[1:5]; NDOC = int(sys.argv[5]) if len(sys.argv) > 5 else 2
G = {
 'gemma3-1b': 'https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF/resolve/main/gemma-3-1b-it-Q4_K_M.gguf',
 'qwen3-1.7b': 'https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf',
 'qwen3-0.6b': 'https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf',
 'qwen2.5-1.5b': 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
 'lfm2-1.2b': 'https://huggingface.co/LiquidAI/LFM2-1.2B-GGUF/resolve/main/LFM2-1.2B-Q4_K_M.gguf',
 'lfm2-700m': 'https://huggingface.co/LiquidAI/LFM2-700M-GGUF/resolve/main/LFM2-700M-Q4_K_M.gguf',
 'lfm2-2.6b': 'https://huggingface.co/LiquidAI/LFM2-2.6B-GGUF/resolve/main/LFM2-2.6B-Q4_K_M.gguf',
 'gemma3n-e2b': 'https://huggingface.co/unsloth/gemma-3n-E2B-it-GGUF/resolve/main/gemma-3n-E2B-it-Q4_K_M.gguf',
}
path = '/tmp/m.gguf'; urllib.request.urlretrieve(G[MODEL], path); size_mb = os.path.getsize(path) / 1e6
srv = subprocess.Popen(['llama-server', '-m', path, '-c', '2048', '-t', str(os.cpu_count()), '--port', '8089', '-np', '1'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(240):
    try:
        if json.loads(urllib.request.urlopen('http://127.0.0.1:8089/health', timeout=2).read()).get('status') == 'ok': break
    except Exception: pass
    time.sleep(1)
def ask(msgs, mx=120):
    r = urllib.request.Request('http://127.0.0.1:8089/v1/chat/completions', data=json.dumps({'messages': msgs, 'temperature': 0, 'max_tokens': mx}).encode(), headers={'Content-Type': 'application/json'})
    d = json.loads(urllib.request.urlopen(r, timeout=300).read()); return d['choices'][0]['message']['content'], d.get('usage', {})
NT = ' /no_think' if MODEL.startswith('qwen3') else ''
SYS = ('You are a live interpreter for a Friday sermon (khutbah) at al-Masjid al-Haram, translating Arabic speech into {L} for pilgrims, '
       'one short spoken fragment at a time, as soon as the imam pauses. Translate ONLY the new fragment, faithfully, even if it is an incomplete sentence. '
       'Never repeat or re-translate the context. Use the usual Islamic terms (Allah, the Prophet ﷺ). The Arabic comes from speech recognition and may contain errors. '
       'Reply with the {L} translation of the new fragment only.' + NT)
def clean(t): return re.sub(r'<think>.*?</think>', '', t, flags=re.S).strip().strip('"').strip()
Q = Quran(); asr = json.load(open(ASR)); man = {m['key']: m for m in json.load(open(os.path.join(DATA, 'manifest.json')))}
def body_en(t):
    i = t.find('Part One'); t = t[i:] if i >= 0 else t
    return re.sub(r'\s+', ' ', re.sub(r'\[[^\]]*\]|\(\s*\d+\s*\)|Friday\.alharamain\.sa', ' ', t)).strip()
rows = []
for key in list(asr)[:NDOC]:
    segs = [s for s in asr[key]['segments'] if s[2].strip()]
    words, owner = [], []
    for i, s in enumerate(segs):
        w = s[2].split(); words += w; owner += [i] * len(w)
    covered = [0] * len(segs); qref = {}
    for (w0, w1, i0, i1, r) in Q.find(words):
        for k in range(w0, w1): covered[owner[k]] += 1
        for k in range(w0, w1): qref.setdefault(owner[k], (i0, i1))
    out, lat, toks, ctx, used_q = [], [], 0, [], set()
    if os.environ.get('MODE') == 'revise':
        SYSR = ('You are a live interpreter for a Friday sermon (khutbah) at al-Masjid al-Haram, translating Arabic speech into {L} for pilgrims. '
                'You receive the sentence the imam is currently saying, possibly still incomplete. Translate it faithfully and completely. '
                'Never repeat or re-translate the context. Use the usual Islamic terms (Allah, the Prophet ﷺ). The Arabic comes from speech recognition and may contain errors. '
                'Reply with the {L} translation only.' + NT)
        sent, cur_t = [], ''
        def flush():
            global cur_t
            if sent: out.append(cur_t); ctx.append((' '.join(sent), cur_t))
        for i, s in enumerate(segs):
            n = len(s[2].split())
            if covered[i] >= 0.6 * n and i in qref:
                if sent: flush(); sent.clear()
                q = qref[i]
                if q in used_q: continue
                used_q.add(q); t = Q.translation(*q, 'en'); out.append(t); ctx.append((s[2], t)); continue
            sent.append(s[2])
            c = ''.join(f'{a}\n→ {b}\n' for a, b in ctx[-1:])
            u = (f'Previous sentence (context only):\n{c}\n' if c else '') + 'Current sentence:\n' + ' '.join(sent)
            t0 = time.time(); t, us = ask([{'role': 'system', 'content': SYSR.format(L='English')}, {'role': 'user', 'content': u}], 160); lat.append(time.time() - t0)
            cur_t = clean(t); toks += us.get('completion_tokens', 0)
            if len(' '.join(sent).split()) >= 14 or (i + 1 < len(segs) and segs[i + 1][0] - s[1] > 0.9): flush(); sent.clear()
        if sent: flush()
        segs_out = None
    else:
     for i, s in enumerate(segs):
         n = len(s[2].split())
         if covered[i] >= 0.6 * n and i in qref:
             q = qref[i]
             if q in used_q: continue                      # verset déjà affiché (suite du même verset)
             used_q.add(q); t = Q.translation(*q, 'en'); out.append(t); ctx.append((s[2], t)); continue
         c = ''.join(f'{a}\n→ {b}\n' for a, b in ctx[-2:])
         u = (f'Context (already translated, do not repeat):\n{c}\n' if c else '') + f'New fragment to translate:\n{s[2]}'
         t0 = time.time(); t, us = ask([{'role': 'system', 'content': SYS.format(L='English')}, {'role': 'user', 'content': u}]); lat.append(time.time() - t0)
         t = clean(t); toks += us.get('completion_tokens', 0); out.append(t); ctx.append((s[2], t))
    ref = body_en(open(os.path.join(DATA, key, 'en.txt')).read())
    full = ' '.join(out)
    rows.append({'key': key, 'chrf': sacrebleu.corpus_chrf([full], [[ref]], word_order=2).score, 'phrases': len(lat), 'lat_mean': st.mean(lat), 'lat_p90': sorted(lat)[int(0.9 * len(lat))],
                 'sample': ([{'ar': a, 'en': b} for a, b in ctx[5:30]] if os.environ.get('MODE') == 'revise' else [{'ar': s[2], 'en': o} for s, o in zip(segs[10:40], out[10:40])])})
    print(key, round(rows[-1]['chrf'], 1), 'lat', round(rows[-1]['lat_mean'], 2), flush=True)
# un échantillon en français (5 phrases)
fr = []
for s in asr[list(asr)[0]]['segments'][14:19]:
    t, _ = ask([{'role': 'system', 'content': SYS.format(L='French')}, {'role': 'user', 'content': f'New fragment to translate:\n{s[2]}'}]); fr.append({'ar': s[2], 'fr': clean(t)})
summary = {'mode': os.environ.get('MODE', 'phrase'), 'model': MODEL, 'size_mb': size_mb, 'chrf': st.mean(r['chrf'] for r in rows), 'lat_mean': st.mean(r['lat_mean'] for r in rows), 'lat_p90': st.mean(r['lat_p90'] for r in rows), 'cpu': os.cpu_count()}
print(json.dumps(summary)); json.dump({'summary': summary, 'rows': rows, 'fr': fr}, open(OUT, 'w'), ensure_ascii=False, indent=1)
