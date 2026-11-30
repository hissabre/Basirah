/**
 * Mode Khutbah hors ligne : khutbah, cours, rappels.
 * micro → FastConformer arabe (worker, hors ligne) → phrases → repérage des versets du Coran (traduction publiée)
 *       → le reste est traduit : traducteur hors ligne du téléphone (Gemma, appli Android) › traducteur de Chrome
 *         (sur l'appareil) › service en ligne. L'écran dit toujours lequel est utilisé.
 */
import { KhutbahAsr, KHUTBAH_WORKER_SRC } from '../../src/engine/khutbah-asr.ts';
import { spawnClassicWorker } from '../../src/engine/quran-ctc.ts';
import { QuranSpotter } from '../../src/khutbah/quran-spot.ts';
import { cleanSegment } from '../../src/khutbah/clean.ts';

type Verse = { n: number; a: number; ar: string; name: string } & Record<string, unknown>;
export interface KhCtx { V: () => Verse[]; lang: () => string; base: string; st: (s: string) => void }
type Unit = { id: number; kind: 'tr' | 'q'; ar: string; tr: string; via?: string; i0?: number; i1?: number; err?: string };

const esc = (s: string) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const LNAME: Record<string, string> = { en: 'English', fr: 'French', ur: 'Urdu', id: 'Indonesian', ms: 'Malay', tr: 'Turkish', fa: 'Persian', bn: 'Bengali', ha: 'Hausa', ru: 'Russian', es: 'Spanish', de: 'German', it: 'Italian', zh: 'Chinese', hi: 'Hindi', sw: 'Swahili', so: 'Somali', bs: 'Bosnian', sq: 'Albanian', nl: 'Dutch', pt: 'Portuguese', ta: 'Tamil', ml: 'Malayalam', ps: 'Pashto', uz: 'Uzbek', az: 'Azerbaijani', ku: 'Kurdish' };

// ───────────────────────── traduction ─────────────────────────
type NativeLlm = { llmState?: () => string; llmChat?: (id: number, sys: string, user: string, max: number) => void; llmDownload?: () => void; llmCancel?: () => void };
const N = (): NativeLlm | null => (window as unknown as { BasirahLlm?: NativeLlm }).BasirahLlm ?? null;
let llmId = 0; const llmWait = new Map<number, (r: { text?: string; err?: string }) => void>();
(window as unknown as { __llmDone: (id: number, text: string, err: string) => void }).__llmDone = (id, text, err) => { const f = llmWait.get(id); llmWait.delete(id); f?.({ text, err }); };
export function llmState(): { state: string; pct?: number; size?: number; err?: string } | null {
  try { const n = N(); if (!n?.llmState) return null; return JSON.parse(n.llmState()); } catch { return null; }
}
const tcache: Record<string, unknown> = {};
async function chromeTranslator(to: string): Promise<{ translate(t: string): Promise<string> } | null> {
  const T = (self as unknown as { Translator?: { availability(o: object): Promise<string>; create(o: object): Promise<{ translate(t: string): Promise<string> }> } }).Translator;
  if (!T) return null; if (to in tcache) return tcache[to] as never;
  try { const o = { sourceLanguage: 'ar', targetLanguage: to }; if ((await T.availability(o)) === 'unavailable') return (tcache[to] = null); return (tcache[to] = await T.create(o)) as never; }
  catch { return (tcache[to] = null); }
}
async function translate(ar: string, to: string): Promise<{ text: string; via: string }> {
  const ls = llmState();
  if (ls?.state === 'ready' && N()?.llmChat) {
    const sys = `You translate Friday sermons (khutbahs) and religious lessons heard at al-Masjid al-Haram from Arabic into ${LNAME[to] ?? to}, for pilgrims. Translate faithfully and completely, in clear natural language. Use the usual Islamic terms (Allah, the Prophet ﷺ, Qur'an, Sunnah). The Arabic comes from speech recognition and may contain small errors: translate the intended meaning. Answer in ${LNAME[to] ?? to} only, with the translation only.`;
    const id = ++llmId;
    const r = await new Promise<{ text?: string; err?: string }>(res => { llmWait.set(id, res); N()!.llmChat!(id, sys, 'Translate this passage (one piece of a longer sermon, translate only this piece):\n' + ar, 320); });
    if (r.text) return { text: r.text.trim(), via: 'Gemma, hors ligne' };
  }
  const c = await chromeTranslator(to);
  if (c) return { text: await c.translate(ar), via: 'traducteur de Chrome, sur l’appareil' };
  if (!navigator.onLine) throw new Error('pas de traducteur hors ligne sur cet appareil');
  let r: Response;
  try { r = await fetch('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(ar.slice(-450)) + '&langpair=ar|' + to); }
  catch { throw new Error(llmState() ? 'pas d’internet, et le traducteur hors ligne n’est pas installé (Réglages)' : 'pas d’internet et pas de traducteur sur l’appareil'); }
  const j = await r.json(); if (+j.responseStatus !== 200) throw new Error(j.responseDetails || 'service indisponible');
  return { text: j.responseData.translatedText, via: 'en ligne (MyMemory)' };
}

// ───────────────────────── mode Khutbah ─────────────────────────
export function createKhutbah(ctx: KhCtx) {
  let asr: KhutbahAsr | null = null, spot: QuranSpotter | null = null, active = false;
  const units: Unit[] = []; let lastQ: Unit | null = null, uid = 0, partial = '', pend: string[] = [], segEnds: number[] = [], qctx: string[] = [], openQ: Unit | null = null, flushT = 0, lastVia = '', lastErr = '';
  const to = () => (ctx.lang() || '').split(/[._-]/)[0] || '';

  function view(): HTMLElement {
    let b = document.getElementById('khv');
    if (!b) { b = document.createElement('div'); b.id = 'khv'; document.body.appendChild(b); }
    return b;
  }
  function paint() {
    if (!active && !units.length) return;
    const b = view(), sg = document.body.classList.contains('sg'), show = units.slice(sg ? -2 : -6), lg = to();
    const card = (u: Unit, last: boolean) => {
      if (u.kind === 'q') {
        const V = ctx.V(), v0 = V[u.i0!], v1 = V[u.i1!], ref = v0.n + ':' + v0.a + (u.i1! > u.i0! ? '-' + v1.a : '');
        let tr = ''; for (let i = u.i0!; i <= u.i1!; i++) tr += (tr ? ' ' : '') + String(V[i]?.[ctx.lang()] ?? '');
        return `<div class="kh-card kh-q${last ? ' kh-cur' : ''}${tr.length > 230 ? ' kh-long' : ''}"><div class="kh-ref">${lg === 'fr' ? 'Coran' : 'Qurʾān'} · ${esc(v0.name)} ${ref}</div>`
          + (tr ? `<div class="kh-tr">${esc(tr)}</div>` : '') + `<div class="kh-ar" dir="rtl" lang="ar">${esc(u.ar)}</div></div>`;
      }
      const t = u.tr ? `<div class="kh-tr">${esc(u.tr)}</div>` : (lg ? `<div class="kh-tr kh-wait">${u.err ? '⚠ ' + esc(u.err) : '…'}</div>` : '');
      return `<div class="kh-card${last ? ' kh-cur' : ''}${u.tr.length > 230 ? ' kh-long' : ''}">${t}<div class="kh-ar" dir="rtl" lang="ar">${esc(u.ar)}</div></div>`;
    };
    const via = lg ? (lastVia ? 'Traduction : ' + lastVia : lastErr ? 'Traduction indisponible : ' + lastErr : '') : 'Choisissez une langue de traduction dans les réglages';
    b.innerHTML = `<div class="kh">${show.map((u, i) => card(u, i === show.length - 1)).join('')}`
      + (partial ? `<div class="kh-live" dir="rtl" lang="ar">${esc(partial)}</div>` : (active && !units.length ? '<div class="kh-live kh-idle">À l’écoute de la khutbah…</div>' : ''))
      + `</div>` + (via && !sg ? `<div class="kh-via">${esc(via)}</div>` : '');
    if (!sg) b.scrollTop = b.scrollHeight;
  }
  function addTr(words: string[]) {
    if (!words.length) return;
    const prev = units[units.length - 1];
    if (prev && prev.kind === 'q' && words.length <= 4 && prev === lastQ) { prev.ar += ' ' + words.join(' '); paint(); return; } // fin de verset mal reconnue : reste avec le verset
    const u: Unit = { id: ++uid, kind: 'tr', ar: words.join(' '), tr: '' }; units.push(u); if (units.length > 40) units.shift();
    const lg = to(); paint(); if (!lg) return;
    translate(u.ar, lg).then(r => { u.tr = r.text; u.via = r.via; lastVia = r.via; lastErr = ''; paint(); })
      .catch(e => { u.err = String((e as Error).message || e).slice(0, 120); lastErr = u.err; paint(); });
  }
  function onFinal(text: string) {
    text = cleanSegment(text); partial = '';
    const words = text.split(/\s+/).filter(Boolean); if (!words.length) { paint(); return; }
    pend.push(...words); segEnds.push(pend.length);
    const all = qctx.concat(pend), hits = spot!.find(all, 22, openQ ? openQ.i1! : -1);
    let used = 0; // nombre de mots de « all » déjà traités
    for (const h of hits) {
      if (h.w1 <= qctx.length) continue; // entièrement dans le contexte déjà affiché
      let w0 = h.w0; if (w0 > qctx.length && /^يَ?ا$/.test(all[w0 - 1].replace(/[\u064B-\u0652]/g, ''))) w0--; // « يا » de « يا أيها » : avec le verset
      const before = all.slice(Math.max(used, qctx.length), Math.max(w0, qctx.length));
      const near = openQ && h.i0 >= openQ.i0! - 1 && h.i0 <= openQ.i1! + 1;
      if (near) { // suite du verset déjà affiché (ou verset suivant cité d'affilée)
        openQ!.i0 = Math.min(openQ!.i0!, h.i0); openQ!.i1 = Math.max(openQ!.i1!, h.i1);
        const add = all.slice(Math.max(h.w0, qctx.length, used), h.w1).join(' '); if (add) openQ!.ar += ' ' + add;
        if (before.length >= 3 && h.w0 > qctx.length) { /* mots entre deux morceaux du même passage : gardés avec le verset */ }
      } else {
        if (before.length >= 3) addTr(before);
        openQ = { id: ++uid, kind: 'q', ar: all.slice(Math.max(w0, qctx.length), h.w1).join(' '), tr: '', i0: h.i0, i1: h.i1 }; units.push(openQ); lastQ = openQ;
      }
      used = h.w1;
    }
    if (used > qctx.length) { const cut = used - qctx.length; qctx = all.slice(Math.max(0, used - 12), used); pend = all.slice(used); segEnds = segEnds.map(e => e - cut).filter(e => e > 0); }
    else if (hits.length === 0 && openQ && pend.length > 6) openQ = null;
    // unités de traduction = phrases entières (coupées sur les pauses), ≥ 8 mots ; la dernière phrase attend (un verset peut y commencer)
    const ready = segEnds.filter(e => e < pend.length);
    const cutAt = ready.length ? ready[ready.length - 1] : 0;
    if (cutAt >= 8) { addTr(pend.slice(0, cutAt)); qctx = []; openQ = null; pend = pend.slice(cutAt); segEnds = segEnds.map(e => e - cutAt).filter(e => e > 0); }
    else if (pend.length >= 24) { const n = pend.length - 6; addTr(pend.slice(0, n)); qctx = []; openQ = null; pend = pend.slice(n); segEnds = [pend.length]; }
    clearTimeout(flushT); flushT = window.setTimeout(() => { if (pend.length >= 2) { addTr(pend); openQ = null; qctx = []; } pend = []; segEnds = []; paint(); }, 7000);
    paint();
  }

  async function ensure() {
    if (!spot) { ctx.st('Préparation du repérage des versets…'); await new Promise(r => setTimeout(r, 20)); spot = new QuranSpotter(ctx.V().map(v => v.ar)); }
    if (!asr) {
      const b = ctx.base;
      asr = new KhutbahAsr({ spawn: () => spawnClassicWorker(KHUTBAH_WORKER_SRC),
        models: [new URL('models/fc-ar/model.parts.json', b).href], config: [new URL('models/fc-ar/config.json', b).href],
        ort: [new URL('vendor/ort/', b).href, 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/'] },
        { final: t => onFinal(t), partial: t => { partial = t; paint(); },
          progress: (l, p) => { if (p < 100) ctx.st(`Téléchargement du modèle Khutbah (une seule fois, ≈ 132 Mo) : ${l} ${p} %`); },
          state: (s, w) => { if (s === 'error') ctx.st('Erreur moteur Khutbah : ' + w); } });
    }
    await asr.load();
  }
  return {
    get active() { return active; },
    async start() {
      await ensure(); asr!.reset(); active = true; document.body.classList.add('khOn'); partial = ''; paint();
      const ls = llmState(), lg = to();
      setTimeout(() => { if (active) ctx.st(''); }, 5000);
      ctx.st(lg ? (ls?.state === 'ready' ? 'Khutbah : reconnaissance et traduction hors ligne (Gemma).' : 'Khutbah : reconnaissance hors ligne. ' + (ls ? 'Traducteur hors ligne non installé (Réglages).' : '')) : 'Khutbah : reconnaissance hors ligne (aucune langue de traduction choisie).');
    },
    stop() { active = false; asr?.flush(); setTimeout(() => { if (pend.length >= 2) addTr(pend); pend = []; segEnds = []; partial = ''; paint(); }, 1500); },
    push(pcm: Float32Array) { if (active) asr?.push(pcm); },
    leave() { active = false; document.body.classList.remove('khOn'); const b = document.getElementById('khv'); if (b) b.innerHTML = ''; units.length = 0; pend = []; segEnds = []; qctx = []; openQ = null; },
    ensure, paint,
    /** tests : phrase reconnue injectée */
    _final: (t: string) => onFinal(t), _units: () => units,
  };
}

export const KHUTBAH_CSS = `
body.khOn #hud{visibility:hidden!important}body.khOn #mlv{display:none!important}
#khv{display:none}
body.khOn #khv{display:block;position:fixed;z-index:2;left:0;right:0;top:104px;bottom:calc(var(--navh,84px) + 56px);overflow-y:auto;scrollbar-width:none;padding:10px max(16px,env(safe-area-inset-right,0px)) 24px max(16px,env(safe-area-inset-left,0px));
 -webkit-mask-image:linear-gradient(transparent,#000 18px);mask-image:linear-gradient(transparent,#000 18px)}
#khv::-webkit-scrollbar{display:none}
.kh{display:flex;flex-direction:column;gap:12px;max-width:640px;margin:0 auto;text-align:center}
.kh-card{border-radius:18px;background:var(--card,#141b19);border:1px solid var(--line,#24302c);padding:12px 16px 14px;opacity:.72;display:flex;flex-direction:column;gap:8px}
.kh-card.kh-cur{opacity:1;border-color:color-mix(in srgb,var(--acc,#3fb58a) 40%,var(--line,#24302c))}
.kh-tr{color:var(--fg);font-size:clamp(17px,4.8vw,22px);line-height:1.4}.kh-cur .kh-tr{font-size:clamp(19px,5.4vw,25px);font-weight:500}
.kh-wait{opacity:.5}
.kh-ar{font-family:var(--qf,"Amiri Quran","Amiri",serif);color:var(--fg);opacity:.8;font-size:clamp(18px,5vw,23px);line-height:1.8}
.kh-q{border-color:color-mix(in srgb,var(--gold,#e6c36a) 45%,var(--line,#24302c));background:linear-gradient(180deg,color-mix(in srgb,var(--gold,#e6c36a) 8%,var(--card,#141b19)),var(--card,#141b19))}
.kh-ref{font:700 11px system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--gold,#e6c36a)}
.kh-q .kh-ar{color:var(--gold,#e6c36a)}
.kh-live{font-family:var(--qf,"Amiri Quran","Amiri",serif);font-size:clamp(17px,4.6vw,21px);opacity:.55;line-height:1.7;padding:2px 8px}
.kh-idle{font-family:system-ui,sans-serif;font-size:15px}
.kh-via{position:sticky;bottom:-24px;margin:10px auto 0;max-width:640px;text-align:center;font:12px system-ui,sans-serif;opacity:.6}
body.sg.khOn #khv{top:0;bottom:0;padding:6vh 4vw;display:flex;align-items:center;-webkit-mask-image:none;mask-image:none;overflow:hidden}
body.sg #khv .kh{max-width:none;width:100%;gap:2.4vh;color:var(--sgc,#7dffa8)}
body.sg #khv .kh-card{background:none;border:0;padding:0;opacity:.62}body.sg #khv .kh-card.kh-cur{opacity:1}
body.sg #khv .kh-tr{color:inherit;font-size:min(6.4vh,3.7vw);line-height:1.3}body.sg #khv .kh-card:not(.kh-cur) .kh-tr{font-size:min(4.3vh,2.6vw)}
body.sg #khv .kh-card:not(.kh-cur) .kh-tr{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
body.sg #khv .kh-cur.kh-long .kh-tr{font-size:min(4.6vh,2.7vw)}body.sg #khv .kh-cur.kh-long .kh-ar{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
body.sg #khv .kh-ar{color:inherit;font-size:min(5vh,3vw);opacity:.75}body.sg #khv .kh-card:not(.kh-cur) .kh-ar{display:none}
body.sg #khv .kh-ref{color:inherit;font-size:min(2.8vh,1.8vw)}body.sg #khv .kh-live{color:inherit;font-size:min(4vh,2.5vw)}
`;
