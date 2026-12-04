"""Moteur Coran sur l'émulateur : récitation publique d'al-Fātiḥa (everyayah.com, Alafasy) jouée dans le moteur, natif comparé au WebAssembly."""
import json, sys, time, subprocess, urllib.request, base64, websocket
PKG, WAV, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
log = open(OUT, 'a')
def P(*a):
    s = ' '.join(str(x) for x in a); print(s, flush=True); log.write(s + '\n'); log.flush()
def sh(c): return subprocess.run(c, shell=True, capture_output=True, text=True).stdout.strip()
socks = [l.split('@')[-1] for l in sh('adb shell cat /proc/net/unix').splitlines() if 'devtools_remote' in l]
sh('adb forward --remove-all'); sh(f'adb forward tcp:9222 localabstract:{socks[-1]}')
pg = [x for x in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json')) if x.get('type') == 'page']
ws = websocket.create_connection(pg[0]['webSocketDebuggerUrl'], timeout=300, suppress_origin=True); n = [0]
def ev(expr):
    n[0] += 1; ws.send(json.dumps({'id': n[0], 'method': 'Runtime.evaluate', 'params': {'expression': expr, 'awaitPromise': True, 'returnByValue': True}}))
    while True:
        r = json.loads(ws.recv())
        if r.get('id') == n[0]:
            res = r.get('result', {}); return ('EXC ' + json.dumps(res['exceptionDetails'])[:400]) if 'exceptionDetails' in res else res.get('result', {}).get('value')
raw = open(WAV, 'rb').read(); pcm = raw[44:]
P('\n=== MOTEUR CORAN (al-Fātiḥa, Alafasy, %.0f s) ===' % (len(pcm) / 32000))
def one(label):
    P('--', label, '-- natif disponible :', ev("!!(window.BasirahQuran && BasirahQuran.qAvailable()) && localStorage.getItem('qWasm')!=='1'"))
    ev("(()=>{const t=[...document.querySelectorAll('#tabs button')].find(b=>b.dataset.m==='salah'); t&&t.click(); document.body.dataset.mode='salah'; return 1})()")
    r = ev("window.__qTest(%s).then(l=>JSON.stringify(l))" % json.dumps(base64.b64encode(pcm).decode()))
    for l in (json.loads(r) if isinstance(r, str) and r.startswith('[') else [r]): P('  ', l)
    P('stats', ev("JSON.stringify(window.__qEngine && window.__qEngine.stats())"))
    P('mem', sh(f"adb shell dumpsys meminfo {PKG} | grep -E 'TOTAL PSS|TOTAL:' | head -1")[:90])
one('NATIF')
ev("localStorage.setItem('qWasm','1'); setTimeout(()=>location.reload(),50); 1")
time.sleep(12)
for _ in range(40):
    try:
        if ev("!!window.__qTest") is True: break
    except Exception: pass
    time.sleep(2)
one('WEBASSEMBLY')
ev("localStorage.removeItem('qWasm'); 1")
