/**
 * PONT : l'interface Basirah (basirah-ui.html : logo, animation, modes, mushaf, traductions, réglages, thèmes) garde tout,
 * seule la reconnaissance change : moteur Basirah hors ligne (quran-asr-tiny + localisation par lettres).
 * Le texte du Coran utilisé par le moteur est celui déjà chargé par l'interface (V), donc les positions correspondent.
 * Le mode Khutbah (traduction de la parole libre) et le choix « Navigateur, en ligne » gardent l'ancien chemin (en ligne).
 */
import { QuranDB } from '../../src/quran/db.ts';
import { Session, type Mode } from '../../src/session/session.ts';
import { AudioCapture } from '../../src/audio/capture.ts';
import { QuranCtcEngine, spawnClassicWorker } from '../../src/engine/quran-ctc.ts';
import { hasNativeQuran, nativeQuranWorker } from '../../src/engine/quran-native.ts';
import { QURAN_CTC_WORKER_SRC } from '../../src/engine/quran-ctc-worker-src.ts';
import { rasmLetters } from '../../src/quran/letters.ts';
import { startOnboarding, onboardingSeen } from './onboarding.ts';
import { installAbout } from './about.ts';
import { createKhutbah, KHUTBAH_CSS, llmState } from './khutbah.ts';
import { initGlasses, homeHtml, openMenu, menuKey, menuOpen, close as closeMenu, hudSize, INMO, keyRaw, installGestures, learning, applyRemote, reportShown, closeReport, reportText } from './glasses.ts';
import { hasLink, linkState, linkUp, onLinkState, onMsg, send as linkSend, startLink, stopLink, devices, stateText, type Msg } from './link.ts';
const VERSION = '1.0 bêta';

// Globales de l'interface (scripts classiques de la page)
declare let V: ({ n: number; a: number; ar: string; w: string[]; name: string; bsm?: string } & Record<string, unknown>)[];
declare const PH: { id: string; nm: string; k?: string; ar: string; v?: string[]; fr?: string; en?: string; ctx?: number }[];
declare function renderPh(b: { p: unknown; j: number; L: number }): void;
declare let W: { k: number; j: number }[];
declare let last: number;
declare function render(e: number): void;

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const st = (t: string) => { const e = $('st'); if (e) e.textContent = t; };
const params = new URLSearchParams(location.search);
const GLASSES = params.get('glasses') === '1';
const base = document.baseURI;
const MODE: Record<string, Mode> = { salah: 'prayer', study: 'reading', hifz: 'hifz', trad: 'translation' };

let q: QuranDB | null = null, session: Session | null = null, engine: QuranCtcEngine | null = null;
let loadP: Promise<void> | null = null, on = false, ourLast = -1, firstOf = new Map<string, number>();
// Niveau du micro (pour voir si le son arrive vraiment)
let micPeak = 0, micChunks = 0, quietSince = 0, lastChunkAt = 0, everHeard = false;
// Gain automatique : un micro trop faible (émulateur, écouteurs) est amené à un niveau normal avant la reconnaissance.
let agcRef = 0.05, gain = 1;
function agc(p: Float32Array, m: number): Float32Array {
  agcRef = m > agcRef ? 0.6 * agcRef + 0.4 * m : Math.max(0.004, agcRef * 0.995); // suit les pics de voix (~2 s de mémoire)
  const target = Math.min(30, Math.max(1, 0.35 / agcRef)); gain += (target - gain) * 0.2;
  if (gain < 1.05) return p;
  const o = new Float32Array(p.length); for (let i = 0; i < p.length; i++) { const v = p[i] * gain; o[i] = v > 0.98 ? 0.98 : v < -0.98 ? -0.98 : v; }
  return o;
}
const cap = new AudioCapture({ onChunk: (p, t) => { let m = 0; for (let i = 0; i < p.length; i += 2) { const a = Math.abs(p[i]); if (a > m) m = a; } micPeak = Math.max(m, micPeak * 0.7); micChunks++; lastChunkAt = performance.now(); if (m > 0.002) everHeard = true; const q = agc(p, m); if (on) { if (kh.active) kh.push(q); else if (phoneProc && procPhone()) sendAudio(q); else engine?.pushAudio(q, t); } }, onStatus: (s, w) => { if (s === 'interrupted' && on) st('Micro interrompu : ' + w); } });

// Mode Khutbah hors ligne (parole libre : khutbah, cours, rappels)
const kh = createKhutbah({ V: () => V as never, lang: () => lang(), base, st: (x: string) => st(x) });
(window as unknown as { __kh: unknown }).__kh = kh;
(window as unknown as { __khTest: unknown }).__khTest = async (f: string) => { await waitQuran(); await kh.start(f); };
async function startKh() {
  micChunks = 0; micPeak = 0; quietSince = 0; everHeard = false; agcRef = 0.05; gain = 1;
  const wb = $('wb');
  try {
    mark('Khutbah : démarrage'); await waitQuran(); await kh.start(); mark('Khutbah : moteur démarré'); if (!kh.native()) await cap.start(); on = true; wb.classList.add('rec'); wb.setAttribute('aria-label', 'Arrêter');
    try { await (navigator as unknown as { wakeLock?: { request(t: string): Promise<unknown> } }).wakeLock?.request('screen'); } catch { /* */ }
  } catch (e) { on = false; kh.stop(); wb.classList.remove('rec'); st('Micro refusé ou moteur Khutbah indisponible : ' + ((e as Error).message || e)); }
}
function waitQuran(): Promise<void> {
  return new Promise((res, rej) => { const t0 = Date.now(); const t = setInterval(() => {
    try { if (V.length === 6236 && W.length) { clearInterval(t); res(); return; } } catch { /* pas encore */ }
    if (Date.now() - t0 > 25000) { clearInterval(t); const why = (document.getElementById('ds')?.textContent || '').trim(); const m = 'Texte du Coran non chargé' + (why ? ' (' + why + ')' : ''); try { KX()?.hist?.(m); } catch { /* */ } rej(new Error(m)); }
  }, 150); });
}
function eOf(s: number, a: number, j: number): number {
  if (!firstOf.size) W.forEach((w, i) => { const v = V[w.k], k = v.n + ':' + v.a; if (!firstOf.has(k)) firstOf.set(k, i); });
  const e0 = firstOf.get(s + ':' + a); if (e0 === undefined) return -1;
  return e0 + Math.max(0, Math.min(j, V[W[e0].k].w.length - 1));
}
function load(): Promise<void> {
  if (loadP) return loadP;
  return loadP = (async () => {
    await waitQuran();
    q = new QuranDB({ riwaya: 'hafs', source: 'Tanzil (texte de l\'interface)', verses: V.map(v => [v.n, v.a, v.ar] as [number, number, string]) });
    session = new Session({ quran: q });
    engine = new QuranCtcEngine({ spawn: () => hasNativeQuran() ? nativeQuranWorker(() => spawnClassicWorker(QURAN_CTC_WORKER_SRC)) : spawnClassicWorker(QURAN_CTC_WORKER_SRC), // application Android : modèle en natif, plusieurs cœurs
      models: ['model.int8.onnx', 'model.int8.parts.json'].map(f => new URL('models/quran-asr-tiny/' + f, base).href).concat(['https://huggingface.co/Abdou/quran-asr-tiny/resolve/main/model.int8.onnx']),
      tokens: [new URL('models/quran-asr-tiny/tokens.txt', base).href, 'https://huggingface.co/Abdou/quran-asr-tiny/resolve/main/tokens.txt'],
      ort: [new URL('vendor/ort/', base).href, 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/'] });
    session.attachEngine(engine, 'ctc'); (window as unknown as { __qEngine: unknown }).__qEngine = engine; // diagnostic et tests
    engine.on('state', (s, w) => { if (s === 'loading-model') st('Moteur Basirah : ' + w); if (s === 'error') st('Erreur moteur : ' + w); });
    session.onUpdate(v => {
      if (!on && !remoteOn) return;
      if (firstPass) { firstPass = false; mark('Première reconnaissance faite'); }
      if ((document.body.dataset.mode || 'salah') === 'salah' && v.heard && checkPhrase(v.heard, v.position, v.status === 'tracking')) return;
      const p = v.position;
      // En Prière, arriver « de nulle part » sur 16:98–99 = l'istiʿādha (أعوذ بالله من الشيطان الرجيم), pas la sourate An-Naḥl
      if (p && p.surah === 16 && (p.ayah === 98 || p.ayah === 99) && (document.body.dataset.mode || 'salah') === 'salah' && (last < 0 || V[W[last].k].n !== 16)) {
        const ia = PH.find(x => x.id === 'istiadha'); if (ia && !(phShown && phShown.id === 'istiadha')) { phShown = { id: 'istiadha', at: performance.now(), p: ia }; showPhrase(ia); }
        session!.forgetHeard(); return;
      }
      if (p) {
        const e = eOf(p.surah, p.ayah, p.word);
        if (e >= 0 && e !== last && steady(e, p.surah, p.ayah)) { phActive = false; ourLast = e; lastVerseKey = p.surah + ':' + p.ayah; if (lastVerseKey === '1:7') fatihaEndAt = performance.now(); render(e); }
        st('');
      } else st(v.live ? 'Recherche de la position…' : 'À l’écoute… récitez');
    });
    await engine.load();
    st('Préparation du Coran…'); await new Promise(r => setTimeout(r, 30)); const t0 = performance.now(); if (engine.vocab) session.prepareCtc(engine.vocab); console.log('index Coran', Math.round(performance.now() - t0), 'ms');
    syncMode(); st('Moteur Basirah prêt (hors ligne).');
  })();
}
// Anti-scintillement : un retour en arrière de quelques mots doit se confirmer deux fois ; en Prière, 16:98 (texte de
// l'istiʿādha) et 27:30 (basmala) ne s'affichent qu'après 1,5 s, le temps que la formule de prière soit reconnue.
let firstPass = false;
let backCand = -1, holdKey = '', holdAt = 0, lastVerseKey = '', fatihaEndAt = 0;
function steady(e: number, s: number, a: number): boolean {

  if (last >= 0 && e < last && last - e < 40) { if (backCand === e) { backCand = -1; return true; } backCand = e; return false; }
  backCand = -1;
  if ((document.body.dataset.mode || 'salah') === 'salah' && ((s === 16 && a === 98) || (s === 27 && a === 30)) && (last < 0 || V[W[last].k].n !== s)) {
    const k = s + ':' + a, now = performance.now(); if (holdKey !== k) { holdKey = k; holdAt = now; } if (now - holdAt < 1500) return false;
  } else holdKey = '';
  return true;
}
/** Test automatique (émulateur) : joue un enregistrement (PCM 16 kHz, base64 int16) dans le moteur Coran, en temps réel, sans micro. */
(window as unknown as { __qTest: unknown }).__qTest = async (b64: string) => {
  await load(); syncMode(); session?.reset(); on = true;
  const b = atob(b64), n = b.length >> 1, pcm = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = b.charCodeAt(2 * i) | (b.charCodeAt(2 * i + 1) << 8); if (v > 32767) v -= 65536; pcm[i] = v / 32768; }
  const log: string[] = []; (window as unknown as { __qLog: string[] }).__qLog = log; const t0 = performance.now(); let shown = '';
  for (let i = 0, t = 0; i < n; i += 1600, t += 0.1) {
    engine?.pushAudio(pcm.subarray(i, Math.min(n, i + 1600)), t);
    const v = last >= 0 ? V[W[last].k] : null, k = v ? v.n + ':' + v.a : ''; if (k !== shown) { shown = k; log.push(((performance.now() - t0) / 1000).toFixed(1) + 's audio ' + t.toFixed(1) + 's → ' + k); }
    await new Promise(r => setTimeout(r, Math.max(0, t0 + (t + 0.1) * 1000 - performance.now())));
  }
  on = false; return log;
};
function syncMode() { if (session) session.setMode(MODE[document.body.dataset.mode || 'salah'] ?? 'prayer'); }

function micMeter() {
  let e = document.getElementById('mlv'); if (!e) { e = document.createElement('div'); e.id = 'mlv'; document.body.appendChild(e); }
  if (!on) { e.hidden = true; return; } e.hidden = false;
  const now = performance.now(), bars = '▁▂▃▄▅▆▇█', db = 20 * Math.log10(Math.max(1e-6, micPeak)), lv = Math.max(0, Math.min(7, Math.round((db + 60) / 7)));
  let msg = '';
  if (!micChunks || now - lastChunkAt > 2500) msg = 'Micro : aucune donnée reçue';
  else if (micPeak < 0.0005) { if (!quietSince) quietSince = now; if (now - quietSince > 4000) msg = everHeard ? 'Micro : silence' : 'Micro : seulement du silence — le son de l’ordinateur n’arrive pas (voir Aide)'; }
  else quietSince = 0;
  e.textContent = '🎤 ' + bars.slice(0, lv + 1).padEnd(8, '·') + (gain > 1.5 ? `  gain ×${Math.round(gain)}` : '') + (msg ? '  ' + msg : '');
  e.className = msg ? 'bad' : '';
}
setInterval(micMeter, 250);
async function start() {
  micChunks = 0; micPeak = 0; quietSince = 0; everHeard = false; agcRef = 0.05; gain = 1;
  const wb = $('wb');
  try {
    mark('Écouter : chargement du moteur (' + (hasNativeQuran() ? 'natif' : 'WebAssembly') + ')');
    await load(); syncMode(); mark('Moteur chargé');
    // reprend à la position affichée si l'utilisateur en a choisi une (Lecture, Hifz, mushaf, reprise)
    if (last >= 0 && session) { const w = W[last], v = V[w.k]; session.reset(); session.goto(v.n, v.a, w.j); ourLast = last; } else session?.reset();
    mark('Ouverture du micro'); await cap.start(); on = true; firstPass = true; mark('Micro ouvert, écoute en cours'); setTimeout(() => { if (on) mark('Capture micro : ' + (cap.mode === 'script' ? 'ScriptProcessor (repli)' : cap.mode === 'worklet' ? 'AudioWorklet' : 'aucun bloc reçu') + ' · blocs ' + micChunks); }, 3000); wb.classList.add('rec'); wb.setAttribute('aria-label', 'Arrêter');
    st('À l’écoute… récitez');
    if (procPhone()) linkSend({ t: 'proc-start', mode: document.body.dataset.mode || 'salah' }); // la reconnaissance passera au téléphone dès qu'il confirme
    try { await (navigator as unknown as { wakeLock?: { request(t: string): Promise<unknown> } }).wakeLock?.request('screen'); } catch { /* */ }
  } catch (e) { on = false; wb.classList.remove('rec'); st('Micro refusé ou moteur indisponible : ' + ((e as Error).message || e)); }
}
async function stop() { on = false; try { KX()?.markClear?.(); } catch { /* */ } if (phoneProc) { linkSend({ t: 'proc-stop' }); phoneProc = false; } if (kh.active) kh.stop(); try { await cap.stop(); } catch { /* */ } const wb = $('wb'); wb.classList.remove('rec'); wb.setAttribute('aria-label', 'Écouter'); st(''); }

function install() {
  const hudCss = document.createElement('style');
  hudCss.textContent = 'body.sg #bn,body.sg #wb,body.sg #ts{display:none!important}' + (GLASSES ? 'html:has(body.sg),body.sg{background:#000!important}' : '')
    + 'body.sg #st{background:none!important;border:0!important;box-shadow:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important;height:auto!important;min-height:0!important;padding:0 4vw!important;top:3vh!important;bottom:auto!important;left:0!important;right:0!important;width:auto!important;max-width:none!important;text-align:center!important;transform:none!important}'
    + 'body.sg #hud .idle{font-size:0!important}body.sg #hud .idle::after{content:var(--idle);display:block;font-size:3vh;line-height:1.6;white-space:pre-line}'
    + 'body.sg{cursor:pointer}'
    + '#mlv{position:fixed;left:0;right:0;bottom:2vh;text-align:center;font:600 2.6vh system-ui;color:#7dffa8;opacity:.85;pointer-events:none;z-index:99}#mlv.bad{color:#ffb36b}body:not(.sg) #mlv{bottom:96px}';
  document.head.appendChild(hudCss);
  const wb = $('wb'); if (!wb) { setTimeout(install, 200); return; }
  const orig = wb.onclick as ((this: GlobalEventHandlers, ev: MouseEvent) => unknown) | null;
  const eng = $('eng') as HTMLSelectElement | null;
  if (eng) {
    eng.innerHTML = '<option value="basirah">Basirah, hors ligne (recommandé)</option><option value="browser">Navigateur, en ligne</option>';
    let v = 'basirah'; try { v = localStorage.getItem('eng2') || 'basirah'; } catch { /* */ } eng.value = v === 'browser' ? 'browser' : 'basirah';
    eng.addEventListener('change', () => { try { localStorage.setItem('eng2', eng.value); localStorage.setItem('eng', eng.value === 'browser' ? 'browser' : 'auto'); } catch { /* */ } });
    try { localStorage.setItem('eng', eng.value === 'browser' ? 'browser' : 'auto'); } catch { /* */ }
    for (const id of ['wm', 'wg', 'dg', 'dgo']) { const x = $(id); if (x) { x.style.display = 'none'; const pk = x.nextElementSibling as HTMLElement | null; if (pk?.classList.contains('pk')) pk.style.display = 'none'; } }
    document.querySelectorAll('#dr2 h4').forEach(h => { if (/Whisper/.test(h.textContent || '')) (h as HTMLElement).style.display = 'none'; });
    const css = document.createElement('style'); css.textContent = '#wm,#wm+.pk,#wg,#wg+.pk,#dg,#dgo{display:none!important}'; document.head.appendChild(css);
  }
  const setEg = () => { (window as unknown as { __eg: string }).__eg = 'Basirah hors ligne'; const e = $('engs'); if (e) e.textContent = '🔒 Moteur Basirah : reconnaissance sur l’appareil, hors ligne. Aucun son n’est envoyé.'; (window as unknown as { __paint?: () => void }).__paint?.(); };
  wb.onclick = (ev: MouseEvent) => {
    const mode = document.body.dataset.mode || 'salah', online = eng?.value === 'browser';
    if (on) { void stop(); return; }
    if (mode === 'trad' && !online && !wb.classList.contains('rec')) { setEg(); void startKh(); return; } // Khutbah hors ligne
    if (online || (wb.classList.contains('rec'))) return orig?.call(wb, ev); // parole libre (Khutbah) ou moteur en ligne choisi
    setEg(); void start();
  };
  // changement de mode
  new MutationObserver(() => { syncMode(); if ((document.body.dataset.mode || 'salah') !== 'trad') { if (kh.active) void stop(); kh.leave(); } }).observe(document.body, { attributes: true, attributeFilter: ['data-mode'] });
  // l'utilisateur choisit une position (flèches, mushaf, reprise) : le moteur repart de là
  setInterval(() => { try { if (on && session && last >= 0 && last !== ourLast) { const w = W[last], v = V[w.k]; ourLast = last; session.goto(v.n, v.a, w.j); } } catch { /* */ } }, 400);
  setEg(); void load();
  if (GLASSES) {
    setTimeout(() => (window as unknown as { __hud?: (on: number) => void }).__hud?.(1), 4500);
    // lunettes : pas d'écran de choix de langue (invisible dans le HUD) — français par défaut, modifiable dans les réglages
    const t = setInterval(() => { const fr = document.getElementById('fr'); if (!fr) return; clearInterval(t);
      const bs = [...fr.querySelectorAll<HTMLButtonElement>('button')]; (bs.find(b => /^fr/.test(b.dataset.v || '')) ?? bs[0])?.click(); }, 300);
    setTimeout(() => clearInterval(t), 20000);
  }
}

// ── Commandes communes (lunettes, émulateur Android XR, téléphone) ──
const MODES_ORDER = ['salah', 'study', 'hifz', 'trad'];
const MODE_NAME: Record<string, string> = { salah: 'Prière', study: 'Lecture', hifz: 'Hifz', trad: 'Khutbah' };
function toggleListen() { $('wb')?.click(); }
function verse(d: number) { $(d > 0 ? 'nx3' : 'pv2')?.click(); }
function nextMode(d = 1) {
  const cur = document.body.dataset.mode || 'salah', m = MODES_ORDER[(MODES_ORDER.indexOf(cur) + d + MODES_ORDER.length) % MODES_ORDER.length];
  (document.querySelector(`#tabs button[data-m="${m}"]`) as HTMLElement | null)?.click(); st('Mode : ' + MODE_NAME[m]); flash('Mode : ' + MODE_NAME[m]);
}
let flashT = 0;
function flash(t: string) { const e = $('st'); if (!e) return; e.textContent = t; clearTimeout(flashT); flashT = window.setTimeout(() => { if (e.textContent === t) e.textContent = ''; }, 1800); }
// Aide affichée dans l'affichage tête haute quand rien n'est encore reconnu
function idleHelp() {
  const listening = !!$('wb')?.classList.contains('rec'), mode = document.body.dataset.mode || 'salah';
  if (GLASSES) {
    const idle = document.querySelector('#hud .idle') as HTMLElement | null; if (!idle) return;
    const html = homeHtml(mode, listening); idle.classList.add('gh');
    if (idle.dataset.h !== html || !idle.querySelector('.gh-mode')) { idle.dataset.h = html; idle.innerHTML = html; }
    return;
  }
  const t = (listening ? 'À l’écoute… récitez, le verset s’affichera ici.\n' : 'Prêt (hors ligne).\n')
    + 'Cliquer · Entrée · Volume + : ' + (listening ? 'arrêter' : 'écouter') + '\n← → : verset · ↑ ↓ ou Volume − : mode (' + MODE_NAME[mode] + ')\nRetour (◁ ou Échap) : menu et réglages';
  document.body.style.setProperty('--idle', '"' + t.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\A ') + '"');
}
setInterval(idleHelp, 500);
// Clic / toucher dans l'affichage tête haute = écouter / arrêter
document.addEventListener('click', e => {
  if (!e.isTrusted || (!document.body.classList.contains('sg') && !menuOpen() && !learning()) || document.getElementById('splash')) return; // clics réels seulement (pas ceux que l'app déclenche elle-même)
  if (INMO && (e as PointerEvent).pointerType === 'touch') { e.stopPropagation(); e.preventDefault(); return; } // déjà traité comme geste
  e.stopPropagation(); e.preventDefault(); if (menuOpen()) menuKey('ok'); else toggleListen();
}, true);

// ── Anneau / pavé tactile / télécommande (lunettes, application Android) ──
function focusables(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('button, [tabindex="0"], input, select')].filter(e => e.offsetParent !== null && !(e as HTMLButtonElement).disabled && getComputedStyle(e).visibility !== 'hidden');
}
function moveFocus(d: number) {
  const f = focusables(); if (!f.length) return; const i = f.indexOf(document.activeElement as HTMLElement);
  const n = f[(i + d + f.length) % f.length]; n.focus(); n.scrollIntoView?.({ block: 'nearest' });
}
/** Message laissé par un arrêt de l'application (lu une fois au démarrage). La personne qui porte les lunettes peut
 *  l'envoyer (WhatsApp, e-mail… par la feuille de partage), et il part tout seul vers le téléphone Basirah s'il est connecté. */
type KX = { lastCrash?(): string; share?(t: string): boolean; mark?(s: string): void; markClear?(): void; hist?(t: string): void };
const KX = () => (window as unknown as { BasirahKeys?: KX }).BasirahKeys;
export const mark = (s: string) => { try { KX()?.mark?.(s); } catch { /* */ } };
let crashPending = '';
function fullReport(extra = ''): string { return `Basirah ${BUILD} · ${GLASSES ? (INMO ? 'lunettes INMO Air 2' : 'lunettes') : 'téléphone'}\n${extra ? extra.trim() + '\n\n' : ''}${reportText()}`; }
/** Envoyer le rapport : feuille de partage d'Android, sinon partage du navigateur, sinon copie. Renvoie un message d'état. */
export async function shareReport(text: string): Promise<string> {
  try { if (KX()?.share?.(text)) return 'Choisissez l’application pour l’envoyer (WhatsApp, e-mail…)'; } catch { /* */ }
  try { const n = navigator as unknown as { share?: (d: { title: string; text: string }) => Promise<void> }; if (n.share) { await n.share({ title: 'Basirah : rapport d’incident', text }); return 'Envoyé'; } } catch { /* */ }
  try { await navigator.clipboard.writeText(text); return 'Copié : collez-le dans un message'; } catch { /* */ }
  return linkUp() ? 'Envoyé au téléphone Basirah' : 'Aucune application pour l’envoyer ici : photographiez l’écran, ou connectez le téléphone Basirah';
}
function crashNote() {
  let t = ''; try { t = KX()?.lastCrash?.() ?? ''; } catch { /* */ }
  if (!t.trim()) return;
  const rep = fullReport('Incident précédent :\n' + t);
  if (GLASSES) { crashPending = rep; if (linkUp()) { linkSend({ t: 'report', text: rep, crash: true }); crashPending = ''; } }
  const d = document.createElement('div'); d.id = 'crashNote';
  d.innerHTML = `<b>L’application s’est arrêtée la dernière fois</b><pre></pre><div class="cn-b"><button id="cnSend">Envoyer le rapport</button><button id="cnClose">Fermer</button></div><span id="cnMsg">${GLASSES ? 'OK (toucher la branche) : envoyer · Retour : fermer. ' : ''}Vous pouvez aussi photographier cet écran.</span>`;
  (d.querySelector('pre') as HTMLElement).textContent = t.trim().slice(0, 1500);
  const css = document.createElement('style'); css.textContent = '#crashNote{position:fixed;inset:4vh 4vw;z-index:2000;background:#000;color:#ffd27a;border:2px solid #ffd27a;border-radius:14px;padding:3vh 3vw;font:min(2.6vh,15px)/1.35 system-ui,sans-serif;display:flex;flex-direction:column;gap:1.4vh;overflow:hidden}#crashNote b{font-size:1.4em}#crashNote pre{white-space:pre-wrap;word-break:break-word;flex:1;overflow:hidden;margin:0;font:inherit;font-family:monospace;font-size:.85em;color:#fff}#crashNote .cn-b{display:flex;gap:2vw}#crashNote button{font:inherit;font-weight:600;padding:1.2vh 3vw;border-radius:10px;border:2px solid #ffd27a;background:#ffd27a;color:#000}#crashNote #cnClose{background:#000;color:#ffd27a}';
  document.head.appendChild(css); document.body.appendChild(d);
  const send = async () => { if (linkUp()) linkSend({ t: 'report', text: rep, crash: true }); ($('cnMsg') as HTMLElement).textContent = await shareReport(rep); };
  (window as unknown as { __cnSend?: () => void }).__cnSend = () => { void send(); };
  $('cnSend')!.addEventListener('click', e => { e.stopPropagation(); void send(); });
  $('cnClose')!.addEventListener('click', e => { e.stopPropagation(); d.remove(); });
}
// erreurs de l'interface : gardées dans l'historique du rapport
addEventListener('error', e => { try { KX()?.hist?.('Erreur interface : ' + (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + (e.lineno || '')); } catch { /* */ } });
addEventListener('unhandledrejection', e => { try { KX()?.hist?.('Erreur interface (promesse) : ' + String((e.reason as Error)?.message || e.reason).slice(0, 300)); } catch { /* */ } });
setTimeout(crashNote, 4500);
function key(k: string) {
  if ($('crashNote')) { if (k === 'ok') (window as unknown as { __cnSend?: () => void }).__cnSend?.(); else $('crashNote')!.remove(); return; }
  if (reportShown()) { if (k === 'ok') void shareReport(fullReport()).then(m => { const el = document.querySelector('#grep .gs-k'); if (el) el.textContent = m; }); else closeReport(); return; }
  const b = document.body, hud = b.classList.contains('sg');
  if ($('splash')) { (window as unknown as { __splashClose?: () => void }).__splashClose?.(); return; }
  if (menuOpen()) { menuKey(k); return; }
  if (k === 'listen') { toggleListen(); return; }
  if (k === 'mode') { nextMode(1); return; }
  if (hud) {
    if (k === 'ok') toggleListen();
    else if (k === 'left') verse(-1); else if (k === 'right') verse(1);
    else if (k === 'up') nextMode(-1); else if (k === 'down') nextMode(1);
    else if (k === 'back') { if (GLASSES) openMenu(VERSION); else (window as unknown as { __hud?: (on: number) => void }).__hud?.(0); }
    return;
  }
  if (k === 'up' || k === 'left') moveFocus(-1);
  else if (k === 'down' || k === 'right') moveFocus(1);
  else if (k === 'ok') (document.activeElement as HTMLElement | null)?.click();
}
(window as unknown as { basirahKey: (k: string) => void }).basirahKey = k => { if (!k.startsWith('touche')) key(k); };
// INMO Air 2 : toutes les touches arrivent brutes (code + nom), puis passent par la table apprise (Réglages → Boutons)
const rawKey = (code: string | number, name: string, def: string) => keyRaw(code, name, def, a => key(a), () => (window as unknown as { basirahBack: () => boolean }).basirahBack());
(window as unknown as { basirahKeyRaw: typeof rawKey }).basirahKeyRaw = rawKey;
if (INMO) installGestures((c, n, d) => { if (rawKey(c, n, d) === 'exit') { /* rien : l'application reste ouverte */ } });
(window as unknown as { basirahBack: () => boolean }).basirahBack = () => {
  const b = document.body;
  if (document.getElementById('pks')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return true; }
  const dr = $('dr2'); if (dr?.classList.contains('o')) { $('dx2')?.click(); return true; }
  // lunettes : Retour bascule entre l'affichage tête haute et l'interface complète (réglages) ; on quitte par le bouton Accueil du système
  if (GLASSES) {
    if (menuOpen()) { closeMenu(); return true; }
    if (b.classList.contains('sg')) { openMenu(VERSION); return true; } // réglages des lunettes
    document.documentElement.classList.remove('gladv'); (window as unknown as { __hud?: (on: number) => void }).__hud?.(1); return true; // menu complet → retour aux lunettes
  }
  return false;
};
// Clavier (navigateur, émulateur) : mêmes commandes
addEventListener('keydown', e => {
  const m: Record<string, string> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', ' ': 'ok' };
  if (menuOpen()) { if (m[e.key]) { e.preventDefault(); menuKey(m[e.key]); } else if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); closeMenu(); } return; }
  if (document.body.classList.contains('sg')) {
    if (m[e.key]) { e.preventDefault(); key(m[e.key]); }
    else if (e.key === 'Escape') { e.preventDefault(); (window as unknown as { basirahBack: () => boolean }).basirahBack(); }
  } else if (GLASSES && e.key === 'Escape' && !document.getElementById('pks')) { (window as unknown as { basirahBack: () => boolean }).basirahBack(); }
});
install();
if (!GLASSES) try { (window as unknown as { BasirahKeys?: { ready?(): void } }).BasirahKeys?.ready?.(); } catch { /* */ }
if (GLASSES) {
  initGlasses();
  try { (window as unknown as { BasirahKeys?: { ready?(): void } }).BasirahKeys?.ready?.(); } catch { /* */ }
  (window as unknown as { __hudRefresh: () => void }).__hudRefresh = () => {
    const h = $('hud'); if (h) h.dataset.key = '';
    try { if (last >= 0) (window as unknown as { render: (e: number) => void }).render(last); } catch { /* */ }
  };
}


// ═══ Formules de prière (takbīr, tasmīʿ, taḥmīd, rukūʿ, sujūd, tashahhud, ṣalawāt, taslīm, qunūt, āmīn…) ═══
// Repérées dans les LETTRES entendues par le moteur (même modèle), comparées aux formules de l'interface (PH).
interface PhL { p: (typeof PH)[number]; L: string[][] } // lettres (rasm) de chaque variante de la formule
let PHL: PhL[] | null = null, phShown: { id: string; at: number; p?: (typeof PH)[number]; heard?: string; gone?: boolean } | null = null, phTimer = 0, phActive = false;
function addPrayerExtras() {
  const t = PH.find(p => p.id === 'tasmi'); if (t) t.nm = 'Tasmīʿ (en se relevant)';
  const am = PH.find(p => p.ctx); if (am) am.v = ['امين', 'ءامين', 'اامين', 'ءاامين'];
  const ia = PH.find(p => p.id === 'istiadha'); if (ia) ia.v = ['أعوذ بالله من الشيطان الرجيم', 'أعوذ بالله السميع العليم من الشيطان الرجيم'];
  if (!PH.some(p => p.id === 'basmala')) PH.push({ id: 'basmala', nm: 'Basmala', ar: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ', fr: 'Au nom d’Allah, le Tout Miséricordieux, le Très Miséricordieux.', en: 'In the name of Allah, the Entirely Merciful, the Especially Merciful.' });
  if (!PH.some(p => p.id === 'qunut')) PH.push(
    { id: 'qunut', nm: 'Qunūt', ar: 'اللَّهُمَّ اهْدِنِي فِيمَنْ هَدَيْتَ وَعَافِنِي فِيمَنْ عَافَيْتَ وَتَوَلَّنِي فِيمَنْ تَوَلَّيْتَ وَبَارِكْ لِي فِيمَا أَعْطَيْتَ وَقِنِي شَرَّ مَا قَضَيْتَ فَإِنَّكَ تَقْضِي وَلَا يُقْضَى عَلَيْكَ وَإِنَّهُ لَا يَذِلُّ مَنْ وَالَيْتَ تَبَارَكْتَ رَبَّنَا وَتَعَالَيْتَ',
      fr: 'Ô Allah, guide-moi parmi ceux que Tu as guidés, préserve-moi parmi ceux que Tu as préservés, prends-moi sous Ta protection parmi ceux que Tu protèges, bénis ce que Tu m’as donné et préserve-moi du mal de ce que Tu as décrété ; c’est Toi qui décrètes et nul ne décrète contre Toi. N’est pas humilié celui que Tu protèges. Béni sois-Tu, notre Seigneur, et exalté.',
      en: 'O Allah, guide me among those You have guided, grant me well-being among those You have granted it, take me into Your care among those You care for, bless what You have given me and protect me from the evil of what You have decreed; You decree and none decrees against You. Whoever You befriend is never humiliated. Blessed and exalted are You, our Lord.' },
    { id: 'qunut2', nm: 'Qunūt (Fajr, rite malikite)', ar: 'اللَّهُمَّ إِنَّا نَسْتَعِينُكَ وَنَسْتَغْفِرُكَ وَنُؤْمِنُ بِكَ وَنَتَوَكَّلُ عَلَيْكَ وَنُثْنِي عَلَيْكَ الْخَيْرَ كُلَّهُ نَشْكُرُكَ وَلَا نَكْفُرُكَ وَنَخْلَعُ وَنَتْرُكُ مَنْ يَفْجُرُكَ اللَّهُمَّ إِيَّاكَ نَعْبُدُ وَلَكَ نُصَلِّي وَنَسْجُدُ وَإِلَيْكَ نَسْعَى وَنَحْفِدُ نَرْجُو رَحْمَتَكَ وَنَخْشَى عَذَابَكَ إِنَّ عَذَابَكَ الْجِدَّ بِالْكُفَّارِ مُلْحَقٌ',
      fr: 'Ô Allah, nous implorons Ton aide et Ton pardon, nous croyons en Toi, nous plaçons notre confiance en Toi et nous Te louons de tout bien ; nous Te remercions et ne Te renions pas ; nous délaissons quiconque Te désobéit. Ô Allah, c’est Toi que nous adorons, pour Toi que nous prions et nous prosternons, vers Toi que nous accourons ; nous espérons Ta miséricorde et craignons Ton châtiment ; Ton châtiment atteindra certes les mécréants.',
      en: 'O Allah, we seek Your help and Your forgiveness, we believe in You, rely on You and praise You with all good; we thank You and are not ungrateful to You; we abandon whoever disobeys You. O Allah, You alone we worship, to You we pray and prostrate, towards You we hasten; we hope for Your mercy and fear Your punishment; surely Your punishment will overtake the disbelievers.' },
    { id: 'tahmid2', nm: 'Taḥmīd (forme longue)', ar: 'رَبَّنَا وَلَكَ الْحَمْدُ حَمْدًا كَثِيرًا طَيِّبًا مُبَارَكًا فِيهِ',
      fr: 'Notre Seigneur, à Toi la louange, une louange abondante, pure et bénie.', en: 'Our Lord, to You belongs praise — abundant, pure and blessed praise.' });
}
function phLetters(): PhL[] {
  if (PHL) return PHL; addPrayerExtras();
  const tok = new Set(engine?.vocab?.tokens ?? []), has = (c: string) => tok.has(c);
  return PHL = PH.map(p => ({ p, L: (p.v ?? [p.ar]).map(t => t.split(/\s+/).flatMap(w => rasmLetters(w, has))) }));
}
/** Coût de la meilleure correspondance : formule entière contre la fin de ce qui a été entendu (courtes), ou fin entendue contre un morceau de la formule (longues). */
function phCost(H: string[], P: string[]): { c: number; n: number } {
  const long = P.length > 28, A = long ? H.slice(-24) : P, B = long ? P : H.slice(-(P.length + 8));
  // A aligné entièrement ; B : début libre ; fin : libre (longues) ou dans les 3 dernières lettres (courtes)
  let prev = new Array(B.length + 1).fill(0), cur = new Array(B.length + 1);
  const g = (c: string) => c === 'ا' ? 0.4 : 1; // l'orthographe uthmanie omet souvent l'alif (الشيطن / الشيطان)
  cur[0] = 0; for (let i = 1; i <= A.length; i++) { cur[0] = prev[0] + g(A[i - 1]); for (let j = 1; j <= B.length; j++) cur[j] = Math.min(prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1), prev[j] + g(A[i - 1]), cur[j - 1] + g(B[j - 1])); [prev, cur] = [cur, prev]; }
  let best = Infinity; const from = long ? 0 : Math.max(0, B.length - 3); for (let j = from; j <= B.length; j++) best = Math.min(best, prev[j]);
  return { c: best, n: A.length };
}
function checkPhrase(heard: string, pos: { surah: number; ayah: number } | null, tracking = false): boolean {
  const H = [...heard]; if (H.length < 4) return false;
  let best: { p: PhL['p']; r: number; n: number } | null = null;
  for (const x of phLetters()) {
    const afterFatiha = (lastVerseKey === '1:7' && performance.now() - fatihaEndAt < 8000) || (pos && pos.surah === 1 && pos.ayah === 7);
    if (x.p.ctx && !afterFatiha) continue; // āmīn : seulement après la Fātiḥa
    for (const P of x.L) {
      if (P.length < 4 || H.length < Math.min(P.length, 12)) continue;
      // longues formules (qunūt, tashahhud…) : seulement quand aucun verset n'est suivi, sur 24 lettres, peu d'erreurs
      if (P.length > 28 && (tracking || H.length < 24)) continue;
      const { c, n } = phCost(H, P), r = c / n, tol = x.p.ctx ? 0 : P.length < 7 ? 0 : P.length < 12 ? 0.15 : P.length > 28 ? 0.13 : 0.22;
      if (r <= tol && (!best || r < best.r || (r === best.r && n > best.n))) best = { p: x.p, r, n };
    }
  }
  if (!best) { if (phShown) phShown.gone = true; return false; }
  const now = performance.now();
  // même formule, rien de nouveau entendu (pause) : on ne la relance pas (sinon elle cacherait le verset suivant)
  if (phShown && phShown.id === best.p.id && !phShown.gone) return true; // la même formule n'est relancée qu'après avoir été suivie d'autre chose
  phShown = { id: best.p.id, at: now, p: best.p, heard }; showPhrase(best.p);
  if (best.p.id !== 'basmala') try { session?.forgetHeard(); } catch { /* */ } // (la basmala fait partie de la sourate qui suit : on garde le contexte) la formule n'est pas du Coran : le suivi repart de zéro (évite 16:98 après l'istiʿādha)
  return true;
}
function showPhrase(p: (typeof PH)[number]) {
  phActive = true; { const md = document.body.dataset.mode || 'salah'; if (document.body.classList.contains('sg')) hudPhrase(p); else if (md === 'salah' || md === 'study') phonePhrase(p); else { try { renderPh({ p, j: 999, L: 1 }); } catch { /* */ } } }
  phActive = true; clearTimeout(phTimer); // reste affichée jusqu'au prochain verset reconnu ou à la prochaine formule
}

// ═══ Affichage tête haute (lunettes) : verset précédent / en cours / suivant, traduction d'abord ═══
const LSg = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const LSs = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* */ } };
const escH = (t: string) => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
function lang(): string { return (document.getElementById('lang') as HTMLSelectElement | null)?.value || ''; }
function trOf(k: number) { const l = lang(); return l ? String(V[k]?.[l] ?? '') : ''; }
function arOf(k: number, j: number) { const v = V[k]; return v.w.map((x, i) => `<span class="${i < j ? 'bw-d' : i === j ? 'bw-d bw-c' : ''}">${escH(x)}</span>`).join(' '); }
let hudFrac = 0;
/** Un verset sur les lunettes, comme les cartes du téléphone : référence, traduction, puis arabe. */
function hudBlock(kk: number, cls: string, trFirst: boolean, ar: string) {
  const v = V[kk], tr = trOf(kk);
  const trH = tr ? `<div class="bh-tr">${escH(tr)}</div>` : '', arH = `<div class="bh-ar">${ar}</div>`;
  return `<div class="bh-v ${cls}"><div class="bh-ref">${escH(v.name)} · ${v.n}:${v.a}</div>${trFirst ? trH + arH : arH + trH}</div>`;
}
function hudVerse(e: number) {
  const hud = document.getElementById('hud'); if (!hud) return;
  const w = W[e], k = w.k, v = V[k], trFirst = LSg('hudOrder', 'tr') === 'tr' && !!lang(), nb = LSg('hudNb', '1') === '1';
  hudFrac = v.w.length > 1 ? w.j / (v.w.length - 1) : 0;
  const key = [k, trFirst, nb, lang()].join('|');
  if (hud.dataset.key === key && hud.querySelector('.bh-c')) { // même verset : seuls les mots changent
    hud.querySelectorAll('.bh-c .bh-ar span').forEach((sp, i) => { sp.className = i < w.j ? 'bw-d' : i === w.j ? 'bw-d bw-c' : ''; });
    hudScroll(hud); return;
  }
  const pv = k > 0 && V[k - 1].n === v.n ? k - 1 : -1, nx = k + 1 < V.length && V[k + 1].n === v.n ? k + 1 : -1;
  hud.innerHTML = `<div class="bh ${trFirst ? 'bh-o-tr' : 'bh-o-ar'}">${nb && pv >= 0 ? hudBlock(pv, 'bh-nb bh-pv', trFirst, escH(V[pv].ar)) : ''}${hudBlock(k, 'bh-c', trFirst, arOf(k, w.j))}${nb && nx >= 0 ? hudBlock(nx, 'bh-nb bh-nx', trFirst, escH(V[nx].ar)) : ''}</div>`;
  hud.dataset.key = key;
  if (document.body.classList.contains('sg')) fit(hud);
}
/** Verset long : texte un peu réduit, puis le verset en cours défile (traduction et arabe ensemble) au rythme de la récitation. */
/** Place à l'écran, dans cet ordre (le verset en cours n'est jamais coupé pour garder ses voisins) :
 *  1. verset court : précédent et suivant affichés (on rattrape un verset court manqué au début de la récitation) ;
 *  2. sinon, voisins sur une seule ligne ;
 *  3. verset long : voisins retirés, verset entier ;
 *  4. un peu plus petit ;
 *  5. verset très long : seul à l'écran, il défile au rythme de la récitation, avec une barre de progression. */
function fit(hud: HTMLElement) {
  const bh = hud.querySelector('.bh') as HTMLElement | null; if (!bh) return;
  const room = innerHeight * 0.84, over = () => bh.scrollHeight > room;
  const hz = hudSize(); bh.style.setProperty('--fit', String(hz));
  const nbs = [...bh.querySelectorAll('.bh-nb')] as HTMLElement[];
  if (!over()) return;
  nbs.forEach(x => x.classList.add('bh-tight')); if (!over()) return;
  nbs.forEach(x => x.classList.add('bh-hide')); bh.classList.add('bh-solo'); if (!over()) return;
  let f = hz; while (over() && f > 0.85 * hz) { f -= 0.05; bh.style.setProperty('--fit', f.toFixed(2)); }
  if (!over()) return;
  const c = bh.querySelector('.bh-c') as HTMLElement | null; if (!c) return;
  const tr = c.querySelector('.bh-tr') as HTMLElement | null, ar = c.querySelector('.bh-ar') as HTMLElement | null;
  const trH = tr?.offsetHeight ?? 0, arH = ar?.offsetHeight ?? 0;
  c.classList.add('bh-long'); c.style.height = Math.floor(room) + 'px';
  if (!c.querySelector('.bh-pg')) c.insertAdjacentHTML('beforeend', '<div class="bh-pg"><i></i></div>');
  // place partagée selon la longueur de chaque texte : celui qui tient entier le reste, l'autre défile
  const avail = (tr?.clientHeight ?? 0) + (ar?.clientHeight ?? 0);
  let a = arH, t = trH;
  if (arH <= avail * 0.5) t = avail - arH; else if (trH <= avail * 0.5) a = avail - trH; else { t = avail * trH / (trH + arH); a = avail - t; }
  for (const [el, h] of [[tr, t], [ar, a]] as [HTMLElement | null, number][]) {
    if (!el) continue; const lh = parseFloat(getComputedStyle(el).lineHeight) || 1;
    el.style.flex = `0 0 ${Math.max(1, Math.floor(h / lh)) * lh}px`; el.style.padding = '0';
  }
  hudScroll(hud, true);
}
function hudScroll(hud: HTMLElement, instant = false) {
  const c = hud.querySelector('.bh-c.bh-long') as HTMLElement | null; if (!c) return;
  const pg = c.querySelector('.bh-pg i') as HTMLElement | null; if (pg) pg.style.width = Math.round(Math.max(0, Math.min(1, hudFrac)) * 100) + '%';
  const tr = c.querySelector('.bh-tr') as HTMLElement | null, ar = c.querySelector('.bh-ar') as HTMLElement | null, wd = c.querySelector('.bh-ar span.bw-c') as HTMLElement | null, beh: ScrollBehavior = instant ? 'auto' : 'smooth';
  const snap = (el: HTMLElement, y: number) => { const lh = parseFloat(getComputedStyle(el).lineHeight) || 1; return Math.max(0, Math.min(el.scrollHeight - el.clientHeight, Math.round(y / lh) * lh)); }; // une ligne entière à la fois
  if (tr) tr.scrollTo({ top: snap(tr, tr.scrollHeight * Math.max(0, Math.min(1, hudFrac)) - tr.clientHeight * 0.35), behavior: beh }); // le passage en cours reste au tiers haut : le début du verset est visible au début de la récitation
  if (ar && wd) ar.scrollTo({ top: snap(ar, wd.offsetTop - ar.offsetTop - ar.clientHeight * 0.3), behavior: beh });
}
function hudPhrase(p: (typeof PH)[number]) {
  const hud = document.getElementById('hud'); if (!hud) return;
  const l = lang().slice(0, 2), tr = l ? String((p as Record<string, unknown>)[l] ?? p.en ?? '') : '', trFirst = LSg('hudOrder', 'tr') === 'tr' && !!tr;
  const arH = `<div class="bh-ar"><span class="bw-d">${escH(p.ar)}</span></div>`, trH = tr ? `<div class="bh-tr">${escH(tr)}</div>` : '';
  hud.dataset.key = '';
  hud.innerHTML = `<div class="bh ph ${trFirst ? 'bh-o-tr' : 'bh-o-ar'}"><div class="bh-v bh-c bh-phc"><div class="bh-ref">${escH(p.nm)}${p.k ? '' : ' · formule de prière'}</div>${trFirst ? trH + arH : arH + trH}</div></div>`;
  if (document.body.classList.contains('sg')) queueMicrotask(() => fit(hud));
}
/* ---------- Téléphone : cartes et défilement ---------- */
let bpUserAt = 0, bpKey = '';
function bpBox(): HTMLElement {
  let b = document.getElementById('bpv');
  if (!b) {
    b = document.createElement('div'); b.id = 'bpv'; document.body.appendChild(b);
    const u = () => { bpUserAt = Date.now(); };
    b.addEventListener('touchstart', u, { passive: true }); b.addEventListener('wheel', u, { passive: true }); b.addEventListener('pointerdown', u);
  }
  return b;
}
function bpCard(kk: number, cls: string, trFirst: boolean, ar: string) {
  const v = V[kk], tr = trOf(kk);
  const trH = tr ? `<div class="bp-tr">${escH(tr)}</div>` : '', arH = `<div class="bp-ar">${ar}</div>`;
  return `<div class="bp-card ${cls}" data-k="${kk}"><div class="bp-ref">${escH(v.name)} · ${v.n}:${v.a}</div>${trFirst ? trH + arH : arH + trH}</div>`;
}
function bpScroll(box: HTMLElement, frac: number, instant = false) {
  const cur = box.querySelector('.bp-card.bp-cur') as HTMLElement | null; if (!cur) return;
  const room = box.clientHeight - 30, beh: ScrollBehavior = instant ? 'auto' : 'smooth';
  if (!cur.classList.contains('bp-long') && cur.offsetHeight > room) { cur.classList.add('bp-long'); cur.style.height = room + 'px'; }
  if (cur.classList.contains('bp-long')) { // verset long : la carte reste à l'écran, traduction et arabe avancent ensemble
    const tr = cur.querySelector('.bp-tr') as HTMLElement | null, ar = cur.querySelector('.bp-ar') as HTMLElement | null;
    const wd = cur.querySelector('.bp-ar span.bw-c') as HTMLElement | null;
    if (Date.now() - bpUserAt >= 4000) {
      if (tr) tr.scrollTo({ top: Math.max(0, (tr.scrollHeight - tr.clientHeight) * Math.max(0, Math.min(1, frac))), behavior: beh });
      if (ar && wd) ar.scrollTo({ top: Math.max(0, wd.offsetTop - ar.clientHeight * 0.3), behavior: beh });
      box.scrollTo({ top: Math.max(0, cur.offsetTop - 12), behavior: beh });
    }
    return;
  }
  if (Date.now() - bpUserAt < 4000) return; // l'utilisateur fait défiler lui-même : on attend
  const pv = cur.previousElementSibling as HTMLElement | null;
  let top = cur.offsetTop - 12;
  if (pv && pv.classList.contains('bp-nb')) top -= cur.offsetHeight + pv.offsetHeight + 24 <= room ? pv.offsetHeight + 12 : 34;
  box.scrollTo({ top: Math.max(0, top), behavior: beh });
}
function phoneVerse(e: number) {
  const box = bpBox(), w = W[e], k = w.k, v = V[k], trFirst = LSg('hudOrder', 'tr') === 'tr' && !!lang(), nb = LSg('hudNb', '1') === '1';
  const key = [k, trFirst, nb, lang()].join('|'), frac = v.w.length > 1 ? w.j / (v.w.length - 1) : 0;
  bpSet(true);
  if (key === bpKey && box.querySelector('.bp-card.bp-cur')) { // même verset : on ne met à jour que les mots
    box.querySelectorAll('.bp-card.bp-cur .bp-ar span').forEach((sp, i) => { sp.className = i < w.j ? 'bw-d' : i === w.j ? 'bw-d bw-c' : ''; });
    bpScroll(box, frac); return;
  }
  const oldCur = box.querySelector('.bp-card.bp-cur') as HTMLElement | null, oldK = oldCur ? +oldCur.dataset.k! : -9, oldY = oldCur ? oldCur.offsetTop - box.scrollTop : 0;
  const pv = k > 0 && V[k - 1].n === v.n ? k - 1 : -1, nx = k + 1 < V.length && V[k + 1].n === v.n ? k + 1 : -1;
  box.innerHTML = `<div class="bp ${trFirst ? 'bp-o-tr' : 'bp-o-ar'}">${nb && pv >= 0 ? bpCard(pv, 'bp-nb bp-pv', trFirst, escH(V[pv].ar)) : ''}${bpCard(k, 'bp-cur', trFirst, arOf(k, w.j))}${nb && nx >= 0 ? bpCard(nx, 'bp-nb bp-nx', trFirst, escH(V[nx].ar)) : ''}</div>`;
  bpKey = key;
  const same = box.querySelector(`.bp-card[data-k="${oldK}"]`) as HTMLElement | null; // l'ancien verset reste à sa place, puis tout glisse
  if (same) box.scrollTop = Math.max(0, same.offsetTop - oldY);
  requestAnimationFrame(() => bpScroll(box, frac, !same));
}
function phonePhrase(p: (typeof PH)[number]) {
  const box = bpBox(), l = lang().slice(0, 2), tr = l ? String((p as Record<string, unknown>)[l] ?? p.en ?? '') : '', trFirst = LSg('hudOrder', 'tr') === 'tr' && !!tr;
  const trH = tr ? `<div class="bp-tr">${escH(tr)}</div>` : '', arH = `<div class="bp-ar"><span>${escH(p.ar)}</span></div>`;
  bpSet(true); bpKey = '';
  box.innerHTML = `<div class="bp ${trFirst ? 'bp-o-tr' : 'bp-o-ar'}"><div class="bp-card bp-cur bp-ph"><div class="bp-ref">${escH(p.nm)}${p.k ? '' : ' · formule de prière'}</div>${trFirst ? trH + arH : arH + trH}</div></div>`;
  box.scrollTo({ top: 0, behavior: 'auto' });
}
function bpSet(on: boolean) { if (document.body.classList.contains('bpOn') !== on) document.body.classList.toggle('bpOn', on); }
function bpSync() { const md = document.body.dataset.mode || 'salah'; if (document.body.classList.contains('sg') || !(md === 'salah' || md === 'study')) bpSet(false); else if (document.getElementById('bpv')?.childElementCount) bpSet(true); }
if (document.body) new MutationObserver(bpSync).observe(document.body, { attributes: true, attributeFilter: ['class', 'data-mode'] });

function installHud() {
  const g = window as unknown as { render: (e: number) => void };
  const prev = g.render; g.render = function (e: number) {
    prev(e);
    const ph = phActive && phShown ? phShown.p : null; // une formule reste affichée jusqu'au prochain verset reconnu
    const sgOn = document.body.classList.contains('sg'), md = document.body.dataset.mode || 'salah', phoneNew = !sgOn && (md === 'salah' || md === 'study');
    if (ph) { if (sgOn) hudPhrase(ph); else if (phoneNew) phonePhrase(ph); else { try { renderPh({ p: ph, j: 999, L: 1 }); } catch { /* */ } } return; }
    if (sgOn) hudVerse(e); else if (phoneNew && e >= 0 && W[e]) phoneVerse(e); // téléphone : même présentation (Prière, Lecture) ; Hifz garde son affichage (mots masqués)
  };
  const css = document.createElement('style');
  css.textContent = `
body.sg #hud{position:fixed!important;left:0!important;right:0!important;top:0!important;bottom:0!important;transform:none!important;width:auto!important;padding:7vh 3vw 8vh!important;display:flex;align-items:center;justify-content:center}
body.sg .bh{width:100%;max-width:150vh;margin:0 auto;display:flex;flex-direction:column;justify-content:center;gap:2vh;text-align:center;color:var(--sgc,#7dffa8);min-width:0}
body.sg .bh-v{position:relative;display:flex;flex-direction:column;gap:1.4vh;min-width:0}
body.sg .bh-ref{display:flex;align-items:center;gap:1.6vh;font:700 calc(min(2.6vh,1.7vw)*var(--hz,1)) system-ui,sans-serif;letter-spacing:.16em;text-transform:uppercase;opacity:.85}
body.sg .bh-ref::before,body.sg .bh-ref::after{content:"";flex:1;height:1px;background:currentColor;opacity:.35}
body.sg .bh-c{padding:2vh 3vh 2.4vh}
body.sg .bh-c::before{content:"";position:absolute;inset:0;border:.25vh solid currentColor;border-radius:2.4vh;opacity:.4;pointer-events:none}
body.sg .bh-nb{gap:.8vh;padding:0 3vh}
body.sg .bh-nb .bh-ref{font-size:calc(min(2.1vh,1.4vw)*var(--hz,1))}
body.sg .bh-nb .bh-tr{font-size:calc(min(4vh,2.6vw)*var(--hz,1));line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
body.sg .bh-nb .bh-ar{font-size:calc(min(4.6vh,2.9vw)*var(--hz,1));line-height:1.6;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
body.sg .bh-hide{display:none}body.sg .bh-pg{position:absolute;left:3vh;right:3vh;bottom:1vh;height:.5vh;border-radius:1vh;overflow:hidden}body.sg .bh-pg::before{content:"";position:absolute;inset:0;background:currentColor;opacity:.25}body.sg .bh-pg i{position:absolute;left:0;top:0;bottom:0;background:currentColor;transition:width .4s}body.sg .bh-c.bh-long{padding-bottom:3.4vh}body.sg .bh-nb.bh-tight .bh-tr{-webkit-line-clamp:1}
body.sg .bh-tr{line-height:1.25;font-weight:500}
body.sg .bh-ar{font-family:var(--qf,"Amiri Quran","Amiri",serif);direction:rtl;line-height:1.75}
body.sg .bh-o-tr .bh-c .bh-tr{font-size:calc(min(7.4vh,4.4vw)*var(--fit,1))}
body.sg .bh-o-tr .bh-c .bh-ar{font-size:calc(min(6.4vh,4vw)*var(--fit,1));opacity:.92}
body.sg .bh-o-ar .bh-c .bh-ar{font-size:calc(min(10vh,6vw)*var(--fit,1))}
body.sg .bh-o-ar .bh-c .bh-tr{font-size:calc(min(5vh,3.2vw)*var(--fit,1));opacity:.88;font-weight:400}
body.sg .bh-c .bh-ar span{opacity:.55}body.sg .bh-c .bh-ar span.bw-d{opacity:1}body.sg .bh-c .bh-ar span.bw-c{text-shadow:0 0 .7vh currentColor}
body.sg .bh-c.bh-long{overflow:hidden}
body.sg .bh-c.bh-long .bh-tr,body.sg .bh-c.bh-long .bh-ar{overflow:hidden;min-height:0}body.sg .bh-c.bh-long{justify-content:center}
body.sg .bh-o-tr .bh-c.bh-long .bh-tr{flex:0 0 40%}body.sg .bh-o-tr .bh-c.bh-long .bh-ar{flex:1 1 0}
body.sg .bh-o-ar .bh-c.bh-long .bh-ar{flex:0 0 58%}body.sg .bh-o-ar .bh-c.bh-long .bh-tr{flex:1 1 0}
body.sg #st{top:auto!important;bottom:5vh!important;font-size:2vh!important}
/* Fond uni (comme la présentation) */
body:not(.sg){background:var(--bg)!important}body:not(.sg)::before{display:none!important}
/* Téléphone (Prière, Lecture) : cartes précédent · actuel · suivant, défilement doux */
body.bpOn #hud{visibility:hidden!important}
#bpv{display:none}body.bpOn #mlv{display:none!important}
body.bpOn #bpv{display:block;position:fixed;z-index:2;left:0;right:0;top:104px;bottom:calc(var(--navh,84px) + 56px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;
 padding:10px max(16px,env(safe-area-inset-right,0px)) 30vh max(16px,env(safe-area-inset-left,0px));
 -webkit-mask-image:linear-gradient(transparent,#000 14px,#000 calc(100% - 26px),transparent);mask-image:linear-gradient(transparent,#000 14px,#000 calc(100% - 26px),transparent)}
#bpv::-webkit-scrollbar{display:none}
.bp{display:flex;flex-direction:column;gap:12px;max-width:640px;margin:0 auto;text-align:center}
.bp-card{border-radius:18px;background:var(--card,#141b19);border:1px solid var(--line,#24302c);padding:14px 16px 16px;display:flex;flex-direction:column;gap:10px;transition:opacity .35s,transform .35s}
.bp-card.bp-cur{border-color:color-mix(in srgb,var(--acc,#3fb58a) 45%,var(--line,#24302c));box-shadow:0 0 0 1px color-mix(in srgb,var(--acc,#3fb58a) 12%,transparent),0 10px 30px rgba(0,0,0,.35)}
.bp-card.bp-nb{opacity:.72;padding:10px 14px 12px;gap:6px;font-size:.84em}
.bp-ref{display:flex;align-items:center;gap:10px;font:700 11px system-ui,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--gold,#e6c36a)}
.bp-ref::before,.bp-ref::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--gold,#e6c36a) 45%,transparent))}
.bp-ref::after{transform:scaleX(-1)}
.bp-card.bp-ph .bp-ref{color:var(--acc,#3fb58a)}
.bp-tr{color:var(--fg);font-size:clamp(18px,5.3vw,24px);line-height:1.4;font-weight:500}
.bp-ar{font-family:var(--qf,"Amiri Quran","Amiri",serif);direction:rtl;color:var(--fg);font-size:clamp(22px,6.4vw,30px);line-height:1.95}
.bp-o-ar .bp-ar{font-size:clamp(28px,8vw,38px)}.bp-o-ar .bp-tr{font-size:clamp(15px,4.3vw,19px);opacity:.85;font-weight:400}
.bp-card.bp-cur .bp-ar span{opacity:.55;transition:opacity .2s,color .2s}.bp-card.bp-cur .bp-ar span.bw-d{opacity:1;color:var(--gold,#e6c36a)}
.bp-card.bp-ph .bp-ar span{opacity:1;color:var(--gold,#e6c36a)}
.bp-card.bp-nb .bp-tr{font-size:clamp(15px,4.3vw,19px);font-weight:400;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.bp-card.bp-nb .bp-ar{font-size:clamp(19px,5.4vw,25px);line-height:1.8;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.bp-card.bp-nb .bp-ref{font-size:10px}
.bp-card.bp-long{overflow:hidden}
.bp-card.bp-long .bp-tr,.bp-card.bp-long .bp-ar{position:relative;overflow-y:auto;scrollbar-width:none;-webkit-mask-image:linear-gradient(transparent,#000 12px,#000 calc(100% - 18px),transparent);mask-image:linear-gradient(transparent,#000 12px,#000 calc(100% - 18px),transparent);padding:6px 0}
.bp-card.bp-long .bp-tr::-webkit-scrollbar,.bp-card.bp-long .bp-ar::-webkit-scrollbar{display:none}
.bp-card.bp-long.bp-o-tr-c .bp-tr,.bp-o-tr .bp-card.bp-long .bp-tr{flex:0 0 38%}.bp-o-tr .bp-card.bp-long .bp-ar{flex:1 1 0;min-height:0}
.bp-o-ar .bp-card.bp-long .bp-ar{flex:0 0 58%}.bp-o-ar .bp-card.bp-long .bp-tr{flex:1 1 0;min-height:0}
body.sg #mlv{bottom:1.6vh}`;
  document.head.appendChild(css);
  // Réglages (panneau) : ordre traduction/arabe et versets voisins
  const dr = document.getElementById('dr2');
  if (dr && !document.getElementById('hudOpt')) {
    const box = document.createElement('div'); box.id = 'hudOpt';
    box.innerHTML = `<h4>Affichage du verset (téléphone et lunettes)</h4>
      <label>Ordre <select id="hudOrder"><option value="tr">Traduction d'abord (grande), arabe en dessous</option><option value="ar">Arabe d'abord (grand), traduction en dessous</option></select></label>
      <label>Versets voisins <select id="hudNb"><option value="1">Afficher le précédent et le suivant (estompés)</option><option value="0">Masquer</option></select></label>`;
    const h = dr.querySelector('h4'); if (h && h.parentNode) h.parentNode.insertBefore(box, h); else dr.appendChild(box);
    for (const id of ['hudOrder', 'hudNb']) { const sel = document.getElementById(id) as HTMLSelectElement; sel.value = LSg(id, id === 'hudOrder' ? 'tr' : '1'); sel.onchange = () => { LSs(id, sel.value); if (last >= 0) render(last); }; }
  }
  if (dr && !document.getElementById('khOpt')) installKhOpt(dr);
  if (dr && !GLASSES && hasLink() && !document.getElementById('lkOpt')) installLinkOpt(dr);
}
installHud();

// ═══ Liaison lunettes ⇄ téléphone ═══
// Lunettes : attendent le téléphone, lui envoient le verset affiché, reçoivent réglages, commandes et traductions de khutbah.
if (GLASSES && hasLink()) {
  let lastSt = '';
  const sendStatus = (force: boolean) => {
    if (!linkUp()) return;
    const w = last >= 0 ? W[last] : null, v = w ? V[w.k] : null;
    const o: Msg = { t: 'st', mode: document.body.dataset.mode || 'salah', listening: !!$('wb')?.classList.contains('rec'), ref: v ? v.n + ':' + v.a : '', name: v ? v.name : '', tr: w ? trOf(w.k).slice(0, 400) : '' };
    const j = JSON.stringify(o); if (force || j !== lastSt) { lastSt = j; linkSend(o); }
  };
  onLinkState(st => {
    if (st.state === 'connected') { linkSend({ t: 'hello', role: 'glasses', build: BUILD, upd: !!KH()?.updActive?.() }); sendStatus(true); if (crashPending) { linkSend({ t: 'report', text: crashPending, crash: true }); crashPending = ''; } if (on && procPhone()) linkSend({ t: 'proc-start', mode: document.body.dataset.mode || 'salah' }); }
    else phoneProc = false; // liaison perdue : les lunettes reprennent la reconnaissance elles-mêmes, sans interruption
  });
  onMsg('set', m => applyRemote(m));
  // mise à jour de l'interface reçue du téléphone
  onMsg('upd-begin', m => { const r = KH()?.updBegin?.(String(m.build)) ?? 'err'; updMsg('Réception de la mise à jour…'); linkSend({ t: 'upd-ack', i: -1, r }); });
  onMsg('upd', m => { const r = KH()?.updChunk?.(String(m.d)) ?? 'err'; if ((m.i as number) % 4 === 3 || r !== 'ok') linkSend({ t: 'upd-ack', i: m.i, r }); if ((m.i as number) % 10 === 0) updMsg(`Réception de la mise à jour : ${Math.round(100 * (m.i as number) / (m.n as number))} %`); });
  onMsg('upd-end', m => {
    const r = KH()?.updEnd?.(String(m.sha), Number(m.size)) ?? 'err'; linkSend({ t: 'upd-done', r });
    if (r === 'ok') { updMsg('Mise à jour installée · redémarrage…'); setTimeout(() => location.reload(), 1500); } else updMsg('Mise à jour refusée : ' + r);
  });
  // reconnaissance faite par le téléphone : il renvoie quoi afficher
  onMsg('proc-ok', () => { phoneProc = true; st('Reconnaissance sur le téléphone'); });
  onMsg('show', m => { if (!phoneProc) return; const e = Number(m.e); if (e >= 0 && e < W.length) { ourLast = e; render(e); } });
  onMsg('ph', m => { if (!phoneProc) return; const p = PH.find(x => x.id === m.id); if (p) showPhrase(p); });
  onMsg('cmd', m => key(String(m.a)));
  onMsg('report', () => linkSend({ t: 'report', text: fullReport() }));
  setInterval(() => sendStatus(false), 700);
  setTimeout(() => startLink(''), 1500);
}
// Téléphone : choisit ses lunettes, leur envoie ses réglages, les pilote, et traduit pour elles (voir khutbah.ts).
let glassesSt: Msg | null = null, glassesReport = '', glassesCrash = false, glassesBuild = '', updProg = '';
const BUILD = (window as unknown as { BASIRAH_BUILD?: string }).BASIRAH_BUILD ?? '0';
const buildNum = (b: string) => parseInt(String(b).split('-')[0], 10) || 0;
type KHost = { updBegin?(b: string): string; updChunk?(d: string): string; updEnd?(sha: string, size: number): string; updActive?(): boolean; bootOk?(): void; updRevert?(): void };
const KH = () => (window as unknown as { BasirahKeys?: KHost }).BasirahKeys;
setTimeout(() => KH()?.bootOk?.(), 8000); // l'interface a démarré : une mise à jour reçue est confirmée (sinon retour à la version intégrée)
function updMsg(t: string) { st(t); }
// ── Reconnaissance sur le téléphone (lunettes : réglage « Traitement ») ──
let phoneProc = false, audBuf: number[] = [], audSeq = 0;
const procPhone = () => GLASSES && LSg('proc', 'local') === 'phone' && linkUp();
function sendAudio(q: Float32Array) {
  for (let i = 0; i < q.length; i++) audBuf.push(Math.max(-32768, Math.min(32767, Math.round(q[i] * 32767))));
  if (audBuf.length < 1600) return; // 0,1 s par message
  const b = new Uint8Array(audBuf.length * 2); for (let i = 0; i < audBuf.length; i++) { b[2 * i] = audBuf[i] & 255; b[2 * i + 1] = (audBuf[i] >> 8) & 255; }
  audBuf = []; let bin = ''; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[]);
  linkSend({ t: 'aud', s: audSeq++, d: btoa(bin) });
}
// téléphone : fait tourner son moteur sur le son des lunettes et leur renvoie le verset ou la formule à afficher
let remoteOn = false, remoteT = 0, sentLast = -2, sentPh = '';
if (!GLASSES && hasLink()) {
  onMsg('proc-start', async m => {
    try { await load(); const md = String(m.mode ?? 'salah'); (document.querySelector(`#tabs button[data-m="${md}"]`) as HTMLElement | null)?.click(); syncMode(); session?.reset(); remoteOn = true; remoteT = 0; sentLast = -2; sentPh = ''; linkSend({ t: 'proc-ok' }); }
    catch (e) { linkSend({ t: 'proc-err', err: String((e as Error)?.message || e) }); }
  });
  onMsg('proc-stop', () => { remoteOn = false; });
  onMsg('aud', m => {
    if (!remoteOn || !engine) return;
    const bin = atob(String(m.d)), n = bin.length >> 1, pcm = new Float32Array(n);
    for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v > 32767) v -= 65536; pcm[i] = v / 32768; }
    engine.pushAudio(pcm, remoteT); remoteT += n / 16000;
  });
  setInterval(() => {
    if (!remoteOn) return;
    if (phShown && !phShown.gone && phShown.id !== sentPh) { sentPh = phShown.id; linkSend({ t: 'ph', id: phShown.id }); }
    if (last !== sentLast && last >= 0) { sentLast = last; sentPh = ''; linkSend({ t: 'show', e: last }); }
  }, 60);
  onMsg('hello', m => { glassesBuild = String(m.build ?? ''); });
}
(window as unknown as { __sendUpdate: unknown }).__sendUpdate = () => sendUpdate();
async function sendUpdate() {
  updProg = 'Préparation…';
  try {
    const txt = await (await fetch(location.href.split('?')[0], { cache: 'no-store' })).text();
    const bytes = new TextEncoder().encode(txt), sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
    const CH = 36000, n = Math.ceil(bytes.length / CH); let acked = -1;
    const ackWait = (i: number) => new Promise<void>((res, rej) => { const t0 = Date.now(); const tick = () => { if (acked >= i) res(); else if (Date.now() - t0 > 30000) rej(new Error('les lunettes ne répondent pas')); else setTimeout(tick, 50); }; tick(); });
    onMsg('upd-ack', m => { if (m.r !== 'ok') updProg = '⚠ ' + String(m.r); acked = Math.max(acked, Number(m.i)); });
    linkSend({ t: 'upd-begin', build: BUILD, n }); await ackWait(-1);
    for (let i = 0; i < n; i++) {
      const sl = bytes.subarray(i * CH, (i + 1) * CH); let bin = ''; for (let k = 0; k < sl.length; k += 0x8000) bin += String.fromCharCode.apply(null, sl.subarray(k, k + 0x8000) as unknown as number[]);
      if (!linkSend({ t: 'upd', i, n, d: btoa(bin) })) throw new Error('liaison coupée');
      if (i % 4 === 3) await ackWait(i - 4); // au plus 8 morceaux en route
      if (i % 5 === 0) { updProg = `Envoi : ${Math.round(100 * i / n)} %`; document.getElementById('lkOpt')?.dispatchEvent(new Event('redraw')); }
    }
    const done = new Promise<string>(res => onMsg('upd-done', m => res(String(m.r))));
    linkSend({ t: 'upd-end', sha, size: bytes.length });
    const r = await Promise.race([done, new Promise<string>(res => setTimeout(() => res('pas de réponse'), 60000))]);
    updProg = r === 'ok' ? '✓ Lunettes mises à jour (elles redémarrent)' : '⚠ ' + r;
  } catch (e) { updProg = '⚠ ' + String((e as Error)?.message || e); }
  document.getElementById('lkOpt')?.dispatchEvent(new Event('redraw'));
}
function installLinkOpt(dr: HTMLElement) {
  const box = document.createElement('div'); box.id = 'lkOpt'; const kb = document.getElementById('khOpt');
  if (kb && kb.parentNode) kb.parentNode.insertBefore(box, kb.nextSibling); else dr.appendChild(box);
  let picking = false;
  const settings = (): Msg => ({ t: 'set', lang: lang(), order: LSg('hudOrder', 'tr'), nb: LSg('hudNb', '1') });
  const esc2 = (x: string) => x.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!));
  const draw = () => {
    const st = linkState(), up = st?.state === 'connected', addr = LSg('linkAddr', '');
    let body = `<p class="sm">${esc2(stateText(st))}${!up && addr ? ' · lunettes choisies : ' + esc2(LSg('linkName', addr)) : ''}</p>`;
    if (up) {
      const g = glassesSt;
      body += g ? `<p class="sm">Lunettes : ${esc2(MODE_NAME[String(g.mode)] ?? String(g.mode))} · ${g.listening ? 'à l’écoute' : 'en pause'}${g.ref ? ' · <b>' + esc2(String(g.name)) + ' ' + esc2(String(g.ref)) + '</b>' : ''}</p>${g.tr ? `<p class="sm" style="opacity:.8">${esc2(String(g.tr))}</p>` : ''}` : '';
      const newer = glassesBuild && buildNum(BUILD) > buildNum(glassesBuild);
      body += `<p class="sm">Version des lunettes : ${esc2(glassesBuild || '?')} · téléphone : ${esc2(BUILD)}${updProg ? ' · ' + esc2(updProg) : ''}</p>${newer ? '<button class="pk" id="lkUpd">Mettre à jour les lunettes (sans internet)</button> ' : ''}`;
      body += `<button class="pk" data-a="listen">Écouter / arrêter</button> <button class="pk" data-a="down">Mode suivant</button> <button class="pk" id="lkSet">Envoyer mes réglages</button> <button class="pk" id="lkRep">Rapport des lunettes</button> <button class="pk" id="lkOff">Déconnecter</button>`;
      if (glassesReport) body += `${glassesCrash ? '<p style="color:#c0392b;font-weight:600">⚠ Les lunettes se sont arrêtées : voici leur rapport.</p>' : ''}<pre class="sm" style="white-space:pre-wrap;font-size:11px;max-height:220px;overflow:auto">${esc2(glassesReport)}</pre><button class="pk" id="lkShare">Envoyer ce rapport (WhatsApp, e-mail…)</button> <span class="sm" id="lkShMsg"></span>`;
    } else if (picking) {
      const ds = devices();
      body += ds.length ? '<p class="sm">Choisissez vos lunettes (appairez-les d’abord dans les réglages Bluetooth du téléphone) :</p>' + ds.map(d => `<button class="pk" data-addr="${esc2(d.addr)}" data-name="${esc2(d.name)}">${esc2(d.name)}</button>`).join(' ')
        : '<p class="sm">Aucun appareil appairé. Appairez d’abord les lunettes dans les réglages Bluetooth du téléphone.</p>';
    } else {
      body += `<p class="sm">Les lunettes écoutent avec leur propre micro. Connecté, le téléphone traduit les khutbahs pour elles (avec son traducteur hors ligne), leur envoie vos réglages et sert de télécommande.</p><button class="pk" id="lkPick">Choisir mes lunettes</button>${addr ? ' <button class="pk" id="lkGo">Reconnecter</button>' : ''}`;
    }
    box.innerHTML = '<h4>Lunettes Basirah</h4>' + body;
    box.querySelectorAll<HTMLElement>('[data-a]').forEach(b => b.addEventListener('click', () => linkSend({ t: 'cmd', a: b.dataset.a! })));
    box.querySelectorAll<HTMLElement>('[data-addr]').forEach(b => b.addEventListener('click', () => { LSs('linkAddr', b.dataset.addr!); LSs('linkName', b.dataset.name!); picking = false; startLink(b.dataset.addr!); draw(); }));
    box.querySelector('#lkPick')?.addEventListener('click', () => { picking = true; draw(); });
    box.querySelector('#lkGo')?.addEventListener('click', () => { startLink(LSg('linkAddr', '')); draw(); });
    box.querySelector('#lkSet')?.addEventListener('click', () => linkSend(settings()));
    box.querySelector('#lkRep')?.addEventListener('click', () => linkSend({ t: 'report' }));
    box.querySelector('#lkOff')?.addEventListener('click', () => { stopLink(); draw(); });
    box.querySelector('#lkShare')?.addEventListener('click', async () => { const m = await shareReport(glassesReport); const el = box.querySelector('#lkShMsg'); if (el) el.textContent = m; });
    box.querySelector('#lkUpd')?.addEventListener('click', () => { void sendUpdate(); draw(); });
  };
  box.addEventListener('redraw', () => draw());
  onMsg('hello', () => setTimeout(draw, 50));
  onLinkState(st => { if (st.state === 'connected') linkSend(settings()); draw(); });
  onMsg('st', m => { glassesSt = m; draw(); });
  onMsg('report', m => { glassesReport = String(m.text ?? ''); glassesCrash = !!m.crash; draw(); if (m.crash) box.scrollIntoView?.({ block: 'center' }); });
  ($('lang') as HTMLSelectElement | null)?.addEventListener('change', () => { if (linkUp()) linkSend(settings()); });
  draw();
  const addr = LSg('linkAddr', ''); if (addr) startLink(addr); // reconnexion automatique aux lunettes choisies
}
{ const c = document.createElement('style'); c.textContent = KHUTBAH_CSS; document.head.appendChild(c); }
/** Réglages : traducteur hors ligne pour le mode Khutbah (application Android uniquement). */
function installKhOpt(dr: HTMLElement) {
  const box = document.createElement('div'); box.id = 'khOpt'; const hb = document.getElementById('hudOpt');
  if (hb && hb.parentNode) hb.parentNode.insertBefore(box, hb.nextSibling); else dr.appendChild(box);
  const N = (window as unknown as { BasirahLlm?: { llmDownloadModel?: (k: string) => void; llmCancel?: () => void; llmDelete?: () => void } }).BasirahLlm;
  const draw = () => {
    const s = llmState() as ({ state: string; pct?: number; size?: number; err?: string; model?: string } | null);
    const fast = 'Rapide (0,7 Go)', prec = 'Précis (1,6 Go, plus lent)';
    let body = '';
    if (!s) body = '<p class="sm">Dans le navigateur, la traduction utilise le traducteur intégré de Chrome (sur l’appareil) s’il est disponible, sinon un service en ligne. Le traducteur hors ligne est disponible dans l’application Android.</p>';
    else if (s.state === 'disabled') body = `<p class="sm">⚠ ${(s.err ?? '').replace(/[<>&]/g, '')}.</p><button id="khEn" class="pk">Réactiver le traducteur</button> <button id="khDel" class="pk">Supprimer</button>`;
    else if (s.state === 'downloading') body = `<p class="sm">Téléchargement du traducteur ${s.model === 'precise' ? 'précis' : 'rapide'} : ${s.pct ?? 0} %. Restez en Wi-Fi.</p><button id="khCan" class="pk">Annuler</button>`;
    else {
      const cur = s.state === 'ready' ? (s.model === 'precise' ? prec : fast) : '';
      body = (cur ? `<p class="sm">✓ Traducteur hors ligne installé : <b>${cur}</b>. Les khutbahs sont traduites sans internet. Les versets du Coran et les formules habituelles gardent toujours leur traduction vérifiée.</p>`
                  : `<p class="sm">Pour traduire les khutbahs <b>sans internet</b>, installez un traducteur (une seule fois, en Wi-Fi). Les versets du Coran et les formules habituelles sont traduits même sans lui.</p>`)
        + (s.err ? `<p class="sm">⚠ ${s.err.replace(/[<>&]/g, '')}</p>` : '')
        + (s.model !== 'fast' || s.state !== 'ready' ? `<button id="khF" class="pk">${s.state === 'ready' ? 'Passer au traducteur ' : 'Installer le traducteur '}${fast}</button> ` : '')
        + (s.model !== 'precise' || s.state !== 'ready' ? `<button id="khP" class="pk">${s.state === 'ready' ? 'Passer au traducteur ' : 'Installer le traducteur '}${prec}</button> ` : '')
        + (s.state === 'ready' ? '<button id="khDel" class="pk">Supprimer</button>' : '');
    }
    box.innerHTML = '<h4>Khutbah : traduction hors ligne</h4>' + body;
    (box.querySelector('#khF') as HTMLElement | null)?.addEventListener('click', () => { N?.llmDownloadModel?.('fast'); setTimeout(draw, 500); });
    (box.querySelector('#khP') as HTMLElement | null)?.addEventListener('click', () => { N?.llmDownloadModel?.('precise'); setTimeout(draw, 500); });
    (box.querySelector('#khEn') as HTMLElement | null)?.addEventListener('click', () => { (N as { llmEnable?: () => void } | undefined)?.llmEnable?.(); setTimeout(draw, 300); });
    (box.querySelector('#khCan') as HTMLElement | null)?.addEventListener('click', () => { N?.llmCancel?.(); setTimeout(draw, 500); });
    (box.querySelector('#khDel') as HTMLElement | null)?.addEventListener('click', () => { N?.llmDelete?.(); setTimeout(draw, 500); });
  };
  draw(); setInterval(() => { const st2 = llmState(); const k = (st2?.state ?? '') + (st2 as { model?: string } | null)?.model; if (st2?.state === 'downloading' || box.dataset.s !== k) { box.dataset.s = k; draw(); } }, 1500);
}
// Présentation au premier lancement (téléphone ; pas sur les lunettes), juste après l'animation du logo
if (!GLASSES) {
  // après l'animation du logo ET le choix de la langue de traduction (sinon deux écrans d'accueil se superposent)
  const t = setInterval(() => { if (document.getElementById('splash') || document.getElementById('fr')) return; clearInterval(t); if (!onboardingSeen()) startOnboarding(); }, 300);
  setTimeout(() => clearInterval(t), 120000);
  const box = document.getElementById('hudOpt');
  if (box) { const b = document.createElement('button'); b.type = 'button'; b.className = 'pk'; b.style.cssText = 'margin:10px 0;width:100%;min-height:44px'; b.textContent = 'Revoir la présentation'; b.onclick = () => { $('dx2')?.click(); startOnboarding(); }; box.prepend(b); }
  const drA = document.getElementById('dr2');
  if (drA) installAbout(drA, { build: BUILD, report: () => { void shareReport(fullReport('Signalé depuis Réglages › À propos.')); } });
}
(window as unknown as { __phTest: (h: string, s?: number, a?: number) => string | null }).__phTest = (h, s, a) => { phShown = null; let r: string | null = null; const o = showPhrase; try { (globalThis as any).__noShow = 1; } catch {} const ok = checkPhrase(h, s ? { surah: s, ayah: a ?? 1 } : null); r = ok ? (phShown as any)?.id ?? null : null; return r; };
(window as unknown as { __renderAt: (s: number, a: number, f: number) => void }).__renderAt = (s, a, f) => { const k = V.findIndex(v => v.n === s && v.a === a); if (k < 0) return; const j = Math.round(f * (V[k].w.length - 1)); const e = W.findIndex(w => w.k === k && w.j === j); if (e >= 0) (window as unknown as { render: (e: number) => void }).render(e); };
