"""Pilote la WebView de l'APK (DevTools) sur l'émulateur : mode Khutbah + fichier audio réel à la place du micro.
Mesure : phrases reconnues, traductions, délai, mémoire, plantage."""
import json, sys, time, subprocess, urllib.request, websocket
PKG = sys.argv[1]; OUT = sys.argv[2]; LANG = sys.argv[3] if len(sys.argv) > 3 else 'fr'
log = open(OUT, 'w')
def P(*a):
    s = ' '.join(str(x) for x in a); print(s, flush=True); log.write(s + '\n'); log.flush()
def sh(c): return subprocess.run(c, shell=True, capture_output=True, text=True).stdout.strip()
def pid(): return sh(f'adb shell pidof {PKG}')
for _ in range(60):
    p = pid()
    if p: break
    time.sleep(2)
P('pid', p)
ws = None
for i in range(60):
    socks = [l.split('@')[-1] for l in sh('adb shell cat /proc/net/unix').splitlines() if 'devtools_remote' in l]
    if i % 10 == 0: P('pid', pid(), 'sockets', socks)
    if not socks: time.sleep(3); continue
    sh('adb forward --remove-all'); sh(f'adb forward tcp:9222 localabstract:{socks[-1]}')
    try:
        pages = json.load(urllib.request.urlopen('http://127.0.0.1:9222/json', timeout=5))
        pg = [x for x in pages if x.get('type') == 'page']
        if pg: ws = websocket.create_connection(pg[0]['webSocketDebuggerUrl'], timeout=60, suppress_origin=True); P('page', pg[0]['url']); break
    except Exception as e: pass
    time.sleep(3)
if not ws: P('ECHEC: pas de WebView débogable'); sys.exit(1)
n = [0]
def ev(expr, wait=True):
    n[0] += 1; ws.send(json.dumps({'id': n[0], 'method': 'Runtime.evaluate', 'params': {'expression': expr, 'awaitPromise': wait, 'returnByValue': True}}))
    while True:
        r = json.loads(ws.recv())
        if r.get('id') == n[0]:
            res = r.get('result', {}); 
            if 'exceptionDetails' in res: return 'EXC ' + json.dumps(res['exceptionDetails'])[:300]
            return res.get('result', {}).get('value')
for _ in range(60):
    if ev("!!window.__khTest && !!window.BasirahAsr") is True: break
    time.sleep(2)
P('llm', ev("window.BasirahLlm ? BasirahLlm.llmState() : 'absent'"))
P('asr', ev("window.BasirahAsr ? BasirahAsr.asrState() : 'absent'"))
P('lang avant', ev("document.getElementById('lang')?.value"))
P('choix', ev(f"(()=>{{const b=document.querySelector('#fr button[data-v^=\"{LANG}\"]')||document.querySelector('#fr button'); if(b) b.click(); return b?b.dataset.v||b.textContent:'aucun bouton'}})()"))
time.sleep(1.5)
P('lang après', ev("document.getElementById('lang')?.value"))
ev("(()=>{const t=[...document.querySelectorAll('#tabs button, nav button')].find(x=>/Khutbah|trad/i.test(x.textContent+(x.dataset.m||''))); t&&t.click(); return 1})()")
time.sleep(1)
t0 = time.time()
P('start', ev("window.__khTest('khutbah3min.wav').then(()=>'ok').catch(e=>'ERR '+e)"))
seen = {}; mem = []
dead = False
while time.time() - t0 < 260:
    time.sleep(5)
    if not pid(): P('PLANTAGE: processus disparu à', round(time.time() - t0), 's'); dead = True; break
    try:
        st = ev("JSON.stringify({s:__kh._stats(), u:__kh._units().map(u=>[u.id,u.kind,u.ar,u.tr||'',u.via||'',u.err||'']), llm: window.BasirahLlm?JSON.parse(BasirahLlm.llmState()):null, asr: BasirahAsr.asrState()})")
    except Exception as e: P('ws erreur', e); dead = not pid(); break
    d = json.loads(st); el = round(time.time() - t0)
    for u in d['u']:
        k = (u[0], u[3])
        if u[3] and k not in seen: seen[k] = el; P(f'[{el:3d}s] TR  {u[2][:60]} => {u[3][:120]} ({u[4]})')
        if u[5] and (u[0], 'e') not in seen: seen[(u[0], 'e')] = el; P(f'[{el:3d}s] ERR {u[5]}')
    m = sh(f"adb shell dumpsys meminfo {PKG} | grep -E 'TOTAL PSS|TOTAL:' | head -1"); mem.append(m)
    P(f'[{el:3d}s] stats {json.dumps(d["s"])} lastMs={d["llm"] and d["llm"].get("lastMs")} llm={d["llm"] and d["llm"].get("state")} asr={d["asr"][:60]} mem: {m[:80]}')
if not dead:
    d = json.loads(ev("JSON.stringify(__kh._units().map(u=>[u.kind,u.ar,u.tr||'',u.via||'']))"))
    P('\n=== CARTES FINALES ===')
    for u in d: P(u[0], '|', u[1], '|', u[2], '|', u[3])
