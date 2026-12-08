"""Ouvre la page de l'appli INMO dans l'émulateur (DevTools) et regarde ce que fait la touche OK : erreurs, état."""
import json, sys, time, subprocess, urllib.request, websocket
PKG = sys.argv[1]; OUT = open(sys.argv[2], 'a')
def P(*a):
    s = ' '.join(str(x) for x in a); print(s, flush=True); OUT.write(s + '\n'); OUT.flush()
def sh(c): return subprocess.run(c, shell=True, capture_output=True, text=True).stdout.strip()
ws = None
for i in range(40):
    socks = [l.split('@')[-1] for l in sh('adb shell cat /proc/net/unix').splitlines() if 'devtools_remote' in l]
    if not socks: time.sleep(3); continue
    sh('adb forward --remove-all'); sh(f'adb forward tcp:9222 localabstract:{socks[-1]}')
    try:
        pg = [x for x in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json', timeout=5)) if x.get('type') == 'page']
        if pg: ws = websocket.create_connection(pg[0]['webSocketDebuggerUrl'], timeout=30, suppress_origin=True); break
    except Exception: pass
    time.sleep(3)
if not ws: P('DevTools : pas de page'); sys.exit(0)
n = [0]; events = []
def call(method, params=None):
    n[0] += 1; ws.send(json.dumps({'id': n[0], 'method': method, 'params': params or {}}))
    while True:
        r = json.loads(ws.recv())
        if r.get('id') == n[0]: return r
        events.append(r)
def ev(expr, wait=True):
    r = call('Runtime.evaluate', {'expression': expr, 'awaitPromise': wait, 'returnByValue': True}).get('result', {})
    if 'exceptionDetails' in r: return 'EXC ' + json.dumps(r['exceptionDetails'])[:600]
    return r.get('result', {}).get('value')
def drain(sec):
    ws.settimeout(0.5); t = time.time()
    while time.time() - t < sec:
        try: events.append(json.loads(ws.recv()))
        except Exception: pass
    ws.settimeout(30)
    out = []
    for e in events:
        m = e.get('method', '')
        if m == 'Runtime.exceptionThrown': out.append('EXCEPTION ' + json.dumps(e['params']['exceptionDetails'])[:700])
        elif m == 'Log.entryAdded': out.append('log.' + e['params']['entry'].get('level','') + ' ' + e['params']['entry'].get('text','')[:300] + ' ' + e['params']['entry'].get('url','')[-60:])
        elif m == 'Runtime.consoleAPICalled' and e['params']['type'] in ('error', 'warning', 'log'): out.append('console.' + e['params']['type'] + ' ' + ' '.join(str(a.get('value', a.get('description', '')))[:300] for a in e['params']['args']))
    events.clear(); return out
call('Runtime.enable'); call('Log.enable'); drain(1)
P('=== Rechargement de la page, tous les messages du démarrage (25 s) ===')
call('Page.reload', {'ignoreCache': True})
for l in drain(25): P(' ', l)
for e in []: pass
P('moteur :', ev("JSON.stringify({nat: typeof BasirahQuran!=='undefined' ? BasirahQuran.qAvailable() : 'absent', eng: !!window.__qEngine, build: window.BASIRAH_BUILD, wasm: typeof WebAssembly, worker: typeof Worker, sab: typeof SharedArrayBuffer, aw: typeof AudioWorkletNode})"))
P('ressources en échec :', ev("JSON.stringify(performance.getEntriesByType('resource').filter(function(r){return !r.transferSize && !r.decodedBodySize}).map(function(r){return r.name.slice(-60)}).slice(0,15))"))
STATE = "[document.getElementById('st')&&document.getElementById('st').textContent, document.querySelector('.gh-st')&&document.querySelector('.gh-st').textContent, (document.getElementById('wb')||{}).className].join(' | ')"
P('=== Débogage de la touche OK dans l\'émulateur ===')
P('avant :', ev(STATE))
P('basirahKeyRaw(66) ->', ev("window.basirahKeyRaw(66,'KEYCODE_ENTER','ok')"))
for l in drain(6): P(' ', l)
P('après 6 s :', ev(STATE))
P('basirahKey(ok) ->', ev("window.basirahKey('ok')"))
for l in drain(6): P(' ', l)
P('après 6 s :', ev(STATE))
P('getUserMedia direct ->', ev("navigator.mediaDevices.getUserMedia({audio:true}).then(function(s){return 'micro ok '+s.getAudioTracks().length}).catch(function(e){return 'refus '+e.name+' '+e.message})"))
for l in drain(3): P(' ', l)
