"""Whole-khutbah transcription with Whisper-turbo for the end-to-end test.
usage: transcribe_full.py <data_dir> <out.json> <n_docs>  -> {key: {"text":..., "segments":[[t0,t1,text]], "audio_s":..., "proc_s":...}}"""
import json, os, subprocess, sys, time, urllib.request
import numpy as np
from faster_whisper import WhisperModel
DATA, OUT, N = sys.argv[1], sys.argv[2], int(sys.argv[3])
man = list({m['key']: m for m in json.load(open(os.path.join(DATA, 'manifest.json')))}.values())
docs, seen = [], set()
for m in man:
    if m.get('en') and m['ar_src'] == 'islamland' and m['en'] not in seen: seen.add(m['en']); docs.append(m)
by = {}
for m in docs: by.setdefault(m['imam'] or 'x', []).append(m)
sel = []
while len(sel) < N and any(by.values()):
    for k in sorted(by):
        if by[k] and len(sel) < N: sel.append(by[k].pop(len(by[k]) // 3))
model = WhisperModel('large-v3-turbo', device='cpu', compute_type='int8', cpu_threads=os.cpu_count())
res = {}
for m in sel:
    p = f'/tmp/{m["key"]}.mp3'; urllib.request.urlretrieve(m['audio'], p)
    x = np.frombuffer(subprocess.run(['ffmpeg', '-v', 'quiet', '-i', p, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True).stdout, np.float32).copy()
    t0 = time.time(); segs, _ = model.transcribe(x, language='ar', beam_size=5, vad_filter=True, condition_on_previous_text=False)
    segs = [[s.start, s.end, s.text.strip()] for s in segs]; dt = time.time() - t0
    res[m['key']] = {'text': ' '.join(s[2] for s in segs), 'segments': segs, 'audio_s': len(x) / 16000, 'proc_s': dt, 'imam': m['imam']}
    print(m['key'], len(x) / 16000, dt, flush=True)
json.dump(res, open(OUT, 'w'), ensure_ascii=False, indent=1)
