# Entrée commune (vraie parole si dispo, sinon bruit) + sortie de référence onnxruntime Python + liste des opérations du modèle
import sys, numpy as np, onnx, onnxruntime as ort, collections
m = sys.argv[1]
ops = collections.Counter(n.op_type for n in onnx.load(m).graph.node); print('ops', dict(ops))
rng = np.random.default_rng(1); T = 600
x = (rng.standard_normal((T, 80)) * 2 - 8).astype(np.float32)
x.tofile('x.bin')
s = ort.InferenceSession(m, providers=['CPUExecutionProvider'])
ins = {i.name: i for i in s.get_inputs()}; feeds = {}
for n, i in ins.items():
    if 'len' in n.lower(): feeds[n] = np.array([T], dtype=np.int64 if 'int64' in i.type else np.int32)
    else: feeds[n] = x[None]
outs = s.run(None, feeds); names = [o.name for o in s.get_outputs()]
lp = outs[[i for i, n in enumerate(names) if 'len' not in n.lower()][0]][0]
if any('len' in n.lower() for n in names): lp = lp[:int(outs[[i for i, n in enumerate(names) if 'len' in n.lower()][0]].reshape(-1)[0])]
z = np.log(np.exp(lp - lp.max(1, keepdims=True)).sum(1)) + lp.max(1)
if abs(z[0]) > 0.01: lp = lp - z[:, None]
lp.astype(np.float32).tofile('ref.bin'); print('python n', lp.shape)
