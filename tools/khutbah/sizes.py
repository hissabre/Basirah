"""Record the download size of every language model used in the benchmark (sizes.json)."""
import json, os, re, urllib.request
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'bench_mt.py')).read()
U = dict(re.findall(r"'(llm-[a-z0-9.\-]+)': '(https[^']+)'", src))
out = {}
for k, u in U.items():
    try:
        r = urllib.request.urlopen(urllib.request.Request(u, method='HEAD'), timeout=60); out[k] = int(r.headers.get('Content-Length') or 0) / 1e6
    except Exception as e: out[k] = str(e)
json.dump(out, open('sizes.json', 'w'), indent=1); print(out)
