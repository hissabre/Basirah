// ═══ Lunettes : écran d'accueil et réglages pilotés à l'anneau / pavé tactile (haut, bas, gauche, droite, OK, Retour) ═══
import { linkState, stateText, startLink, hasLink } from './link.ts';
const LSg = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const LSs = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* */ } };
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const W = window as unknown as { __hud?: (on: number) => void; __sgm?: (m: string) => void; __hudRefresh?: () => void };

export const MODE_NAME: Record<string, string> = { salah: 'Prière', study: 'Lecture', hifz: 'Hifz', trad: 'Khutbah' };
const MODE_AR: Record<string, string> = { salah: 'صلاة', study: 'قراءة', hifz: 'حفظ', trad: 'خطبة' };
const MODE_HELP: Record<string, string> = {
  salah: 'Suivez la récitation de l’imam, verset par verset.',
  study: 'Lisez en récitant : le texte suit votre voix.',
  hifz: 'Récitez de mémoire : le verset se dévoile au fil des mots.',
  trad: 'Sermon et cours en arabe : texte et versets cités.',
};
export const SIZES: [string, string][] = [['0.85', 'Petite'], ['1', 'Normale'], ['1.15', 'Grande'], ['1.3', 'Très grande']];
export const hudSize = () => parseFloat(LSg('hudSize', '1')) || 1;
const applySize = () => document.body.style.setProperty('--hz', String(hudSize()));

/** Écran d'accueil (rien de reconnu pour l'instant). */
export function homeHtml(mode: string, listening: boolean) {
  return `<div class="gh-top"><span class="gh-ar">بصيرة</span><span class="gh-lat">BASIRAH</span></div>
<div class="gh-mode"><span class="gh-mar">${MODE_AR[mode] ?? ''}</span><span class="gh-mfr">${esc(MODE_NAME[mode] ?? mode)}</span></div>
<div class="gh-st">${listening ? '<i class="gh-dot"></i>À l’écoute… récitez, le verset s’affichera ici' : 'Prêt · hors ligne'}</div>
<div class="gh-help">${esc(MODE_HELP[mode] ?? '')}</div>
<div class="gh-keys"><span><b>OK</b> ${listening ? 'arrêter' : 'écouter'}</span><span><b>◀ ▶</b> verset</span><span><b>▲ ▼</b> mode</span><span><b>Retour</b> réglages</span></div>`;
}

type Row = { id: string; label: string; values?: () => [string, string][]; get?: () => string; set?: (v: string) => void; info?: () => string; act?: () => void };
let open = false, sel = 0;
let rows: Row[] = [];
export const menuOpen = () => open;

function langOpts(): [string, string][] {
  const s = document.getElementById('lang') as HTMLSelectElement | null;
  return s ? [...s.options].map(o => [o.value, o.value ? (o.textContent || o.value) : 'Sans traduction'] as [string, string]) : [['', 'Sans traduction']];
}
function setLang(v: string) {
  const s = document.getElementById('lang') as HTMLSelectElement | null; if (!s) return;
  s.value = v; LSs('lang', v); LSs('lang_set', '1'); s.dispatchEvent(new Event('change')); (s.onchange as (() => void) | null)?.();
  W.__hudRefresh?.();
}
function setMode(m: string) { (document.querySelector(`#tabs button[data-m="${m}"]`) as HTMLElement | null)?.click(); }

function build(version: string) {
  rows = [
    { id: 'mode', label: 'Mode', values: () => Object.entries(MODE_NAME), get: () => document.body.dataset.mode || 'salah', set: setMode },
    { id: 'lang', label: 'Traduction', values: langOpts, get: () => (document.getElementById('lang') as HTMLSelectElement | null)?.value ?? '', set: setLang },
    { id: 'order', label: 'Ordre', values: () => [['tr', 'Traduction d’abord'], ['ar', 'Arabe d’abord']], get: () => LSg('hudOrder', 'tr'), set: v => { LSs('hudOrder', v); W.__hudRefresh?.(); } },
    { id: 'nb', label: 'Versets voisins', values: () => [['1', 'Affichés'], ['0', 'Masqués']], get: () => LSg('hudNb', '1'), set: v => { LSs('hudNb', v); W.__hudRefresh?.(); } },
    { id: 'size', label: 'Taille du texte', values: () => SIZES, get: () => LSg('hudSize', '1'), set: v => { LSs('hudSize', v); applySize(); W.__hudRefresh?.(); } },
    { id: 'color', label: 'Couleur', values: () => [['green', 'Vert'], ['white', 'Blanc'], ['color', 'Cyan']], get: () => document.body.dataset.sgm || 'green', set: v => W.__sgm?.(v) },
    { id: 'eng', label: 'Micro', info: () => 'Celui des lunettes · le son ne quitte jamais vos appareils' },
    ...(hasLink() ? [{ id: 'phone', label: 'Téléphone', info: () => stateText(linkState()), act: () => { startLink(''); paint(); } }] as Row[] : []),
    ...(hasLink() ? [{ id: 'proc', label: 'Reconnaissance', values: () => [['local', 'Sur les lunettes'], ['phone', 'Sur le téléphone si connecté']] as [string, string][], get: () => LSg('proc', 'local'), set: (v: string) => LSs('proc', v) }] as Row[] : []),
    ...((window as unknown as { BasirahKeys?: { updActive?: () => boolean } }).BasirahKeys?.updActive?.() ? [{ id: 'updrev', label: 'Version reçue du téléphone', info: () => 'Revenir à la version intégrée', act: () => { (window as unknown as { BasirahKeys?: { updRevert?: () => void } }).BasirahKeys?.updRevert?.(); location.reload(); } }] as Row[] : []),
    { id: 'report', label: 'Rapport d’incidents', info: () => 'Afficher', act: showReport },
    { id: 'adv', label: 'Réglages avancés', info: () => 'Ouvrir le menu complet', act: () => { close(); document.documentElement.classList.add('gladv'); W.__hud?.(0); } },
    ...(INMO ? [
      { id: 'keys', label: 'Boutons (anneau, pavé)', info: () => Object.keys(kmap()).length ? 'Personnalisés · attribuer' : 'Par défaut · attribuer', act: startLearn },
      { id: 'keysReset', label: 'Boutons par défaut', info: () => 'Rétablir', act: () => { LSs('inmoKeys', '{}'); pushLearned(); paint(); } },
    ] as Row[] : []),
    { id: 'about', label: 'Version', info: () => 'Basirah ' + version + (INMO ? ' · INMO Air 2' : '') + ' · ' + ((window as unknown as { BASIRAH_BUILD?: string }).BASIRAH_BUILD ?? '') },
  ];
}
function valueOf(r: Row) {
  if (r.info) return r.info();
  const v = r.get!(), o = r.values!().find(x => x[0] === v); return o ? o[1] : v;
}
function paint() {
  const el = document.getElementById('gset'); if (!el) return;
  el.innerHTML = `<div class="gs-hd"><span class="gs-t">Réglages</span><span class="gs-k">▲ ▼ choisir · ◀ ▶ changer · Retour fermer</span></div><div class="gs-list">`
    + rows.map((r, i) => `<div class="gs-row${i === sel ? ' gs-on' : ''}${r.info && !r.act ? ' gs-info' : ''}"><span class="gs-l">${esc(r.label)}</span><span class="gs-v">${r.values && i === sel ? '‹ ' : ''}${esc(valueOf(r))}${r.values && i === sel ? ' ›' : r.act && i === sel ? ' ›' : ''}</span></div>`).join('') + '</div>';
  (el.querySelector('.gs-on') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
}
export function openMenu(version: string) {
  build(version); sel = 0; open = true;
  let el = document.getElementById('gset'); if (!el) { el = document.createElement('div'); el.id = 'gset'; document.body.appendChild(el); }
  el.hidden = false; paint();
}
export function close() { open = false; const el = document.getElementById('gset'); if (el) el.hidden = true; }
function step(d: number) {
  const r = rows[sel]; if (!r.values) return;
  const vs = r.values(), i = vs.findIndex(x => x[0] === r.get!());
  r.set!(vs[(i + d + vs.length) % vs.length][0]); paint();
}
/** Touches quand les réglages sont ouverts. */
export function menuKey(k: string) {
  if (k === 'up') sel = (sel - 1 + rows.length) % rows.length;
  else if (k === 'down') sel = (sel + 1) % rows.length;
  else if (k === 'left') step(-1);
  else if (k === 'right') step(1);
  else if (k === 'ok' || k === 'listen') { const r = rows[sel]; if (r.act) { r.act(); return; } step(1); }
  else if (k === 'back' || k === 'mode') { close(); return; }
  paint();
}
// ═══ INMO Air 2 : boutons de l'anneau, pavés tactiles et touche universelle ═══
export const INMO = /[?&]inmo=1/.test(location.search);
const ACTIONS: [string, string][] = [['ok', 'OK · écouter / arrêter'], ['right', 'Verset suivant'], ['left', 'Verset précédent'], ['up', 'Mode précédent'], ['down', 'Mode suivant'], ['back', 'Réglages / retour']];
type KMap = Record<string, string>;
const kmap = (): KMap => { try { return JSON.parse(LSg('inmoKeys', '{}')) as KMap; } catch { return {}; } };
function pushLearned() {
  const codes = Object.keys(kmap()).filter(c => /^\d+$/.test(c));
  (window as unknown as { BasirahKeys?: { setLearned(c: string): void } }).BasirahKeys?.setLearned(codes.join(','));
}
const klog: string[] = [];
let learn: { step: number; map: KMap; timer: number } | null = null;
const knames = (): KMap => { try { return JSON.parse(LSg('inmoKeyNames', '{}')) as KMap; } catch { return {}; } };
const kname = (c: string) => (knames()[c] ?? c).replace('KEYCODE_', '');
export const learning = () => !!learn;
function paintLearn(msg = '') {
  const el = document.getElementById('gkeys'); if (!el || !learn) return;
  const done = learn.step >= ACTIONS.length;
  el.innerHTML = `<div class="gs-hd"><span class="gs-t">Boutons</span><span class="gs-k">${done ? 'Terminé · appuyez sur un bouton pour fermer' : `Étape ${learn.step + 1} / ${ACTIONS.length} · 10 s sans appui = garder le réglage actuel`}</span></div>`
    + (done ? '' : `<div class="gk-ask">Appuyez sur le bouton ou faites le geste pour :<b>${esc(ACTIONS[learn.step][1])}</b></div>`)
    + `<div class="gs-list">${ACTIONS.map(([a, l], i) => { const codes = Object.entries(learn!.map).filter(([, x]) => x === a).map(([c]) => c); return `<div class="gs-row${i === learn!.step ? ' gs-on' : ''}"><span class="gs-l">${esc(l)}</span><span class="gs-v">${codes.length ? esc(codes.map(kname).join(' · ')) : 'par défaut'}</span></div>`; }).join('')}</div>`
    + `<div class="gk-log">${msg ? esc(msg) + ' · ' : ''}Derniers appuis : ${esc(klog.slice(-4).join(' · ') || '—')}</div>`;
}
function armTimer() { if (!learn) return; clearTimeout(learn.timer); learn.timer = window.setTimeout(() => { if (!learn) return; learn.step++; paintLearn('gardé par défaut'); if (learn.step < ACTIONS.length) armTimer(); }, 10000); }
function startLearn() {
  close(); learn = { step: 0, map: {}, timer: 0 };
  let el = document.getElementById('gkeys'); if (!el) { el = document.createElement('div'); el.id = 'gkeys'; document.body.appendChild(el); }
  el.hidden = false; paintLearn(); armTimer();
}
function endLearn() {
  if (!learn) return; clearTimeout(learn.timer);
  const m = { ...kmap() }; for (const [c, a] of Object.entries(learn.map)) { for (const k of Object.keys(m)) if (m[k] === a && !(k in learn.map)) delete m[k]; m[c] = a; }
  LSs('inmoKeys', JSON.stringify(m)); pushLearned(); learn = null;
  const el = document.getElementById('gkeys'); if (el) el.hidden = true;
}
/** Chaque appui (code Android ou geste « g-… ») passe ici ; retourne 'ok', 'pass' (non géré) ou 'exit' (quitter l'application). */
export function keyRaw(code: string | number, name: string, def: string, run: (a: string) => void, back: () => boolean): string {
  const c = String(code); klog.push(name.replace('KEYCODE_', '')); if (klog.length > 12) klog.shift();
  if (reportOpen) { closeReport(); return 'ok'; }
  if (learn) {
    if (learn.step >= ACTIONS.length) { endLearn(); return 'ok'; }
    learn.map[c] = ACTIONS[learn.step][0]; LSs('inmoKeyNames', JSON.stringify({ ...knames(), [c]: name })); learn.step++; paintLearn(name + ' → ' + ACTIONS[learn.step - 1][1]);
    if (learn.step < ACTIONS.length) armTimer(); else clearTimeout(learn.timer);
    return 'ok';
  }
  const a = kmap()[c] ?? def; if (!a) return 'pass';
  if (a === 'back') return back() ? 'ok' : 'exit';
  run(a); return 'ok';
}
/** Pavé tactile vu comme un écran tactile : glissements et double appui deviennent des commandes (si l'INMO envoie des mouvements plutôt que des touches). */
export function installGestures(send: (code: string, name: string, def: string) => void) {
  let x0 = 0, y0 = 0, t0 = 0, lastTap = 0, tapTimer = 0;
  addEventListener('touchstart', e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; t0 = Date.now(); }, { passive: true, capture: true });
  addEventListener('touchend', e => {
    if (!document.body.classList.contains('sg') && !menuOpen() && !learn) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0, ad = Math.max(Math.abs(dx), Math.abs(dy));
    if (ad > 40 && Date.now() - t0 < 900) {
      e.preventDefault(); e.stopPropagation();
      if (Math.abs(dx) > Math.abs(dy)) send(dx < 0 ? 'g-left' : 'g-right', dx < 0 ? 'glisser ←' : 'glisser →', dx < 0 ? 'right' : 'left');
      else send(dy < 0 ? 'g-up' : 'g-down', dy < 0 ? 'glisser ↑' : 'glisser ↓', dy < 0 ? 'up' : 'down');
      return;
    }
    if (ad <= 15) { // appui : simple = OK, double = retour (comme le pavé droit de l'INMO)
      e.preventDefault(); e.stopPropagation();
      const now = Date.now();
      if (now - lastTap < 320) { clearTimeout(tapTimer); lastTap = 0; send('g-tap2', 'double appui', 'back'); return; }
      lastTap = now; tapTimer = window.setTimeout(() => send('g-tap', 'appui', 'ok'), 320);
    }
  }, { passive: false, capture: true });
}
/** Réglages envoyés par le téléphone connecté. */
export function applyRemote(m: Record<string, unknown>) {
  if (typeof m.lang === 'string') setLang(m.lang);
  if (m.order === 'tr' || m.order === 'ar') LSs('hudOrder', m.order);
  if (m.nb === '1' || m.nb === '0') LSs('hudNb', m.nb);
  if (typeof m.size === 'string' && SIZES.some(x => x[0] === m.size)) { LSs('hudSize', m.size); applySize(); }
  if (typeof m.color === 'string') W.__sgm?.(m.color);
  if (typeof m.mode === 'string' && MODE_NAME[m.mode]) setMode(m.mode);
  W.__hudRefresh?.(); if (open) paint();
}
/** Rapport d'incidents : appareil + derniers arrêts, à photographier. */
type KH = { deviceInfo?: () => string; deviceSpecs?: () => string; crashHistory?: () => string; clearCrashHistory?: () => void };
export function reportText(): string {
  const K = (window as unknown as { BasirahKeys?: KH }).BasirahKeys;
  let dev: Record<string, unknown> = {}; try { dev = JSON.parse(K?.deviceInfo?.() ?? '{}'); } catch { /* */ }
  const nat = (window as unknown as { BasirahQuran?: { qAvailable(): boolean } }).BasirahQuran;
  const lines = [
    `Appareil : ${dev.model ?? navigator.userAgent.slice(0, 80)}`,
    `Android : ${dev.android ?? '?'} · processeur : ${dev.abis ?? '?'} · application ${dev.app64 === true ? '64' : dev.app64 === false ? '32' : '?'} bits`,
    `Mémoire : ${dev.ramMB ?? '?'} Mo (libre ${dev.freeMB ?? '?'} Mo) · affichage : ${dev.webview ?? '?'}`,
    `Application : ${dev.app ?? '?'} · moteur Coran rapide : ${nat ? (nat.qAvailable() ? 'actif' : 'désactivé') : 'absent'}`,
  ];
  const h = K?.crashHistory?.() ?? '';
  let specs = ''; try { specs = K?.deviceSpecs?.() ?? ''; } catch { /* */ }
  const web = `— Navigateur intégré —\nÉcran CSS : ${innerWidth}×${innerHeight} (×${devicePixelRatio}) · WebAssembly ${typeof WebAssembly === 'object' ? 'oui' : 'non'} · SIMD/threads ${typeof SharedArrayBuffer !== 'undefined' ? 'SAB oui' : 'SAB non'} · mémoire JS ${(performance as unknown as { memory?: { jsHeapSizeLimit: number } }).memory ? Math.round((performance as unknown as { memory: { jsHeapSizeLimit: number } }).memory.jsHeapSizeLimit / 1048576) + ' Mo' : '?'}\n${navigator.userAgent}`;
  return lines.join('\n') + '\n\n' + (h.trim() ? 'Incidents (le plus récent en premier) :\n' + h.trim() : 'Aucun incident enregistré.') + '\n\n=== Fiche technique ===\n' + (specs.trim() || '(non disponible ici)') + '\n' + web;
}
let reportOpen = false;
export const reportShown = () => reportOpen;
export function showReport() {
  close(); reportOpen = true;
  let el = document.getElementById('grep'); if (!el) { el = document.createElement('div'); el.id = 'grep'; document.body.appendChild(el); }
  el.hidden = false;
  el.innerHTML = `<div class="gs-hd"><span class="gs-t">Rapport d’incidents</span><span class="gs-k">OK : envoyer (WhatsApp, e-mail…) · Retour : fermer · ou photographiez l’écran</span></div><pre></pre>`;
  (el.querySelector('pre') as HTMLElement).textContent = reportText();
}
export function closeReport() { reportOpen = false; const el = document.getElementById('grep'); if (el) el.hidden = true; }
export function initGlasses() {
  applySize(); if (INMO) pushLearned();
  const css = document.createElement('style'); css.textContent = GLASSES_CSS; document.head.appendChild(css);
}

const GLASSES_CSS = `
#gkeys{position:fixed;inset:0;z-index:950;background:#000;color:var(--sgc,#7dffa8);display:flex;flex-direction:column;padding:6vh 8vw 5vh;gap:2.4vh;font-family:system-ui,sans-serif}
#gkeys[hidden]{display:none}
#grep{position:fixed;inset:0;z-index:960;background:#000;color:var(--sgc,#7dffa8);display:flex;flex-direction:column;padding:5vh 6vw;gap:2vh;font-family:system-ui,sans-serif}#grep[hidden]{display:none}
#grep pre{margin:0;white-space:pre-wrap;word-break:break-word;font:min(2.5vh,1.6vw)/1.35 ui-monospace,monospace;overflow:hidden;flex:1}
.gk-ask{font-size:min(3.8vh,2.4vw);display:flex;flex-direction:column;gap:1vh}.gk-ask b{font-size:min(6vh,3.8vw)}
.gk-log{font-size:min(2.6vh,1.6vw);opacity:.85}
body.sg #hud .idle.gh{font-size:inherit!important;padding:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3.2vh;min-height:84vh;color:var(--sgc,#7dffa8);letter-spacing:0}
body.sg #hud .idle.gh::after{content:none!important}
.gh-top{display:flex;flex-direction:column;align-items:center;gap:1.8vh;opacity:.9}
.gh-ar{font:400 min(7vh,4.4vw)/1.6 "Amiri Quran","Amiri",serif}
.gh-lat{font:600 min(2.2vh,1.4vw) system-ui,sans-serif;letter-spacing:.6em;margin-right:-.6em}
.gh-mode{display:flex;flex-direction:column;align-items:center;gap:.6vh;margin-top:2vh}
.gh-mar{font:400 min(6vh,3.8vw)/1.2 "Amiri Quran","Amiri",serif;opacity:.8}
.gh-mfr{font:700 min(9vh,5.6vw)/1 system-ui,sans-serif;letter-spacing:.02em}
.gh-st{font:500 min(3.6vh,2.3vw) system-ui,sans-serif;display:flex;align-items:center;gap:1.4vh}
.gh-dot{width:1.6vh;height:1.6vh;border-radius:50%;background:currentColor;animation:ghp 1.4s ease-in-out infinite}
@keyframes ghp{50%{opacity:.25}}
.gh-help{font:400 min(3vh,1.9vw) system-ui,sans-serif;opacity:.85;max-width:120vh;text-align:center}
.gh-keys{display:flex;flex-wrap:wrap;justify-content:center;gap:1.4vh 4vh;margin-top:3vh;font:400 min(2.6vh,1.7vw) system-ui,sans-serif}
.gh-keys b{font-weight:700;border:.2vh solid currentColor;border-radius:1vh;padding:.2vh 1vh;margin-right:.8vh}
#gset{position:fixed;inset:0;z-index:900;background:#000;color:var(--sgc,#7dffa8);display:flex;flex-direction:column;padding:6vh 8vw 5vh;gap:3vh;font-family:system-ui,sans-serif}
#gset[hidden]{display:none}
.gs-hd{display:flex;align-items:baseline;justify-content:space-between;gap:3vh;flex-wrap:wrap}
.gs-t{font:700 min(6vh,3.8vw)/1 system-ui,sans-serif}
.gs-k{font-size:min(2.4vh,1.5vw);opacity:.85}
.gs-list{display:flex;flex-direction:column;gap:1vh;overflow:hidden;flex:1;min-height:0}
.gs-row{display:flex;justify-content:space-between;align-items:center;gap:3vh;padding:1.6vh 3vh;border-radius:1.8vh;font-size:min(3.8vh,2.4vw);position:relative}
.gs-row .gs-v{font-weight:600;text-align:right}
.gs-info .gs-v{font-weight:400;opacity:.85}
.gs-on::before{content:"";position:absolute;inset:0;border:.3vh solid currentColor;border-radius:1.8vh}
.gs-on{font-weight:600}
`;
