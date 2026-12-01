import json, numpy as np, sys
c = json.load(open(sys.argv[1])); d = sys.argv[2]
open(d + '/vocab.txt', 'w').write('\n'.join(c['vocab']) + '\n')
open(d + '/fb.txt', 'w').write('\n'.join(' '.join(repr(float(v)) for v in r) for r in c['fb']) + '\n')
open(d + '/window.txt', 'w').write(' '.join(repr(float(v)) for v in c['window']))
f = np.load(sys.argv[3]).astype('<f4'); f.tofile(d + '/feat20.bin'); print(f.shape[1])
