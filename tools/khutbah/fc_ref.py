"""Reference for the in-app FastConformer front-end: a 3-minute excerpt of a Haram khutbah (16 kHz wav),
NeMo's normalised features for its first 20 s, and NeMo's CTC transcript of 20 s chunks."""
import json, subprocess, urllib.request
import numpy as np, soundfile as sf, torch
import nemo.collections.asr as nemo_asr
URL = 'https://archive.org/download/February72014MakkahJumuahKhutbah/SheikhShuraim_JumuahKhutbah_2-7-14.mp3'
urllib.request.urlretrieve(URL, 'k.mp3')
subprocess.run(['ffmpeg', '-v', 'quiet', '-y', '-ss', '150', '-t', '180', '-i', 'k.mp3', '-ac', '1', '-ar', '16000', 'ref/khutbah3min.wav'], check=True)
x, sr = sf.read('ref/khutbah3min.wav', dtype='float32')
m = nemo_asr.models.ASRModel.from_pretrained('nvidia/stt_ar_fastconformer_hybrid_large_pcd_v1.0').eval()
m.change_decoding_strategy(decoder_type='ctc')
m.preprocessor.featurizer.dither = 0.0
seg = torch.tensor(x[:20 * 16000])[None]
with torch.no_grad():
    f, fl = m.preprocessor(input_signal=seg, length=torch.tensor([seg.shape[1]]))
    lp, _ = m.ctc_decoder(encoder_output=m.encoder(audio_signal=f, length=fl)[0]) if False else (None, None)
np.save('ref/feat20.npy', f[0].numpy().astype(np.float32))
json.dump({'shape': list(f[0].shape), 'len': int(fl[0]), 'first': f[0, :5, :8].tolist()}, open('ref/feat20.json', 'w'))
paths = []
for i in range(0, len(x) // 16000, 20):
    p = f'/tmp/c{i}.wav'; sf.write(p, x[i * 16000:(i + 20) * 16000], 16000); paths.append(p)
res = m.transcribe(paths, batch_size=4)
if isinstance(res, tuple): res = res[0]
json.dump([r.text if hasattr(r, 'text') else str(r) for r in res], open('ref/transcripts20s.json', 'w'), ensure_ascii=False, indent=1)
cfg = m.cfg.preprocessor
print({k: cfg[k] for k in cfg}); print(m.preprocessor.featurizer)
fz = m.preprocessor.featurizer
json.dump({k: str(getattr(fz, k, None)) for k in ['preemph', 'n_fft', 'win_length', 'hop_length', 'normalize', 'log_zero_guard_type', 'log_zero_guard_value', 'mag_power', 'exact_pad', 'stft_pad_amount', 'pad_value', 'mel_norm', 'log']}, open('ref/featurizer.json', 'w'), indent=1)
np.save('ref/window.npy', fz.window.numpy()); np.save('ref/fb.npy', fz.fb[0].numpy())
