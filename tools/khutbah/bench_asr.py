"""Speech-to-text benchmark on Haram khutbahs.
usage: bench_asr.py <model> <data_dir> <out.json> [window_start_s window_len_s max_items]
Each khutbah: the audio window is cut, segmented with Silero VAD, transcribed, then scored against the
official Arabic text (best-matching span, diacritics and hamza forms normalised)."""
import json, os, subprocess, sys, time, urllib.request
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from textnorm import wer_vs_ref, cer_vs_span

MODEL, DATA, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
W0 = float(sys.argv[4]) if len(sys.argv) > 4 else 60.0
WL = float(sys.argv[5]) if len(sys.argv) > 5 else 300.0
MAXN = int(sys.argv[6]) if len(sys.argv) > 6 else 8
SR = 16000
man_all = [m for m in list({m['key']: m for m in json.load(open(os.path.join(DATA, 'manifest.json')))}.values()) if m['ar_src'] == 'islamhouse']
# diversité : un khutbah par imam à tour de rôle
by = {}
for m in man_all: by.setdefault(m['imam'] or 'x', []).append(m)
man = []
while len(man) < MAXN and any(by.values()):
    for k in sorted(by):
        if by[k] and len(man) < MAXN: man.append(by[k].pop(len(by[k]) // 2))

def load_audio(item):
    p = os.path.join(DATA, item['key'], 'audio.mp3')
    if not os.path.exists(p):
        for _ in range(3):
            try:
                urllib.request.urlretrieve(item['audio'], p); break
            except Exception as e: print('dl retry', e)
    wav = subprocess.run(['ffmpeg', '-v', 'quiet', '-ss', str(W0), '-t', str(WL), '-i', p, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout
    return np.frombuffer(wav, np.float32).copy()

def vad_chunks(x, max_s=25.0):
    from faster_whisper.vad import get_speech_timestamps, VadOptions
    ts = get_speech_timestamps(x, VadOptions(min_silence_duration_ms=400, max_speech_duration_s=max_s, speech_pad_ms=200))
    return [x[t['start']:t['end']] for t in ts]

# ---------------- model wrappers ----------------
def make(model):
    if model.startswith('whisper-'):
        from faster_whisper import WhisperModel
        name = {'whisper-small': 'small', 'whisper-medium': 'medium', 'whisper-turbo': 'large-v3-turbo', 'whisper-large-v3': 'large-v3'}[model]
        m = WhisperModel(name, device='cpu', compute_type='int8', cpu_threads=os.cpu_count())
        def run(x):
            segs, _ = m.transcribe(x, language='ar', beam_size=5, vad_filter=True, condition_on_previous_text=False)
            return ' '.join(s.text for s in segs)
        return run
    if model.startswith('moonshine-'):
        import torch
        from transformers import AutoProcessor, MoonshineForConditionalGeneration
        rid = {'moonshine-tiny-ar': 'UsefulSensors/moonshine-tiny-ar', 'moonshine-base-ar': 'UsefulSensors/moonshine-base-ar'}[model]
        proc = AutoProcessor.from_pretrained(rid); m = MoonshineForConditionalGeneration.from_pretrained(rid).eval()
        torch.set_num_threads(os.cpu_count())
        def run(x):
            out = []
            for c in vad_chunks(x, 20.0):
                inp = proc(c, sampling_rate=SR, return_tensors='pt')
                with torch.no_grad(): ids = m.generate(**inp, max_new_tokens=int(len(c) / SR * 13) + 10)
                out.append(proc.batch_decode(ids, skip_special_tokens=True)[0])
            return ' '.join(out)
        return run
    if model == 'nemo-fastconformer-ar':
        import nemo.collections.asr as nemo_asr, soundfile as sf, tempfile
        m = nemo_asr.models.ASRModel.from_pretrained('nvidia/stt_ar_fastconformer_hybrid_large_pcd_v1.0').eval()
        def run(x):
            paths = []
            d = tempfile.mkdtemp()
            for i, c in enumerate(vad_chunks(x, 20.0)):
                p = os.path.join(d, f'{i}.wav'); sf.write(p, c, SR); paths.append(p)
            res = m.transcribe(paths, batch_size=4)
            if isinstance(res, tuple): res = res[0]
            return ' '.join(r.text if hasattr(r, 'text') else str(r) for r in res)
        return run
    raise SystemExit('unknown model ' + model)

t_load = time.time(); run = make(MODEL); t_load = time.time() - t_load
rows = []
for it in man:
    ref = open(os.path.join(DATA, it['key'], 'ar.txt')).read()
    x = load_audio(it)
    if len(x) < SR * 30: print('skip short', it['key']); continue
    t0 = time.time(); hyp = run(x); dt = time.time() - t0
    sc = wer_vs_ref(hyp, ref)
    sc['cer'] = cer_vs_span(hyp, sc['ref_span'])
    rows.append({'key': it['key'], 'imam': it['imam'], 'audio_s': len(x) / SR, 'proc_s': dt, 'rtf': dt / (len(x) / SR), 'wer': sc['wer'], 'cer': sc['cer'],
                 'errors': sc['errors'], 'ref_words': sc['ref_words'], 'hyp_words': sc['hyp_words'], 'hyp': hyp, 'ref_span': sc['ref_span']})
    print(f"{it['key']}: WER {sc['wer']:.3f} CER {sc['cer']:.3f} RTF {dt / (len(x) / SR):.2f}", flush=True)
tot_e = sum(r['errors'] for r in rows); tot_w = sum(r['ref_words'] for r in rows)
summary = {'model': MODEL, 'load_s': t_load, 'items': len(rows), 'wer': tot_e / max(tot_w, 1),
           'cer': float(np.mean([r['cer'] for r in rows])) if rows else None, 'rtf': float(np.mean([r['rtf'] for r in rows])) if rows else None,
           'cpu': os.cpu_count(), 'window': [W0, WL]}
print(json.dumps(summary))
json.dump({'summary': summary, 'rows': rows}, open(OUT, 'w'), ensure_ascii=False, indent=1)
