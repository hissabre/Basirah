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
import { formulaSplit } from '../../src/khutbah/formulas.ts';
import { judge, canTranslate, type Conf } from '../../src/khutbah/guard.ts';
import { linkUp, linkState, remoteTranslate, onMsg, send as linkSend } from './link.ts';

type Verse = { n: number; a: number; ar: string; name: string } & Record<string, unknown>;
export interface KhCtx { V: () => Verse[]; lang: () => string; base: string; st: (s: string) => void }
type Unit = { id: number; kind: 'tr' | 'q'; ar: string; tr: string; via?: string; i0?: number; i1?: number; err?: string; open?: boolean; fixed?: boolean; t1?: number; trSrc?: string; tries?: number; partialQ?: boolean; unsure?: string };

const esc = (s: string) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const LNAME: Record<string, string> = { en: 'English', fr: 'French', ur: 'Urdu', id: 'Indonesian', ms: 'Malay', tr: 'Turkish', fa: 'Persian', bn: 'Bengali', ha: 'Hausa', ru: 'Russian', es: 'Spanish', de: 'German', it: 'Italian', zh: 'Chinese', hi: 'Hindi', sw: 'Swahili', so: 'Somali', bs: 'Bosnian', sq: 'Albanian', nl: 'Dutch', pt: 'Portuguese', ta: 'Tamil', ml: 'Malayalam', ps: 'Pashto', uz: 'Uzbek', az: 'Azerbaijani', ku: 'Kurdish' };

// ───────────────────────── traduction ─────────────────────────
type NativeLlm = { llmState?: () => string; llmChat?: (id: number, sys: string, user: string, max: number) => void; llmDownload?: () => void; llmDownloadModel?: (k: string) => void; llmCancel?: () => void };
const N = (): NativeLlm | null => (window as unknown as { BasirahLlm?: NativeLlm }).BasirahLlm ?? null;
let llmId = 0; const llmWait = new Map<number, (r: { text?: string; err?: string; conf?: Conf }) => void>();
(window as unknown as { __llmDone: (id: number, text: string, err: string, conf?: Conf) => void }).__llmDone = (id, text, err, conf) => { const f = llmWait.get(id); llmWait.delete(id); f?.({ text, err, conf }); };
export function llmState(): { state: string; pct?: number; size?: number; err?: string; model?: string } | null {
  try { const n = N(); if (!n?.llmState) return null; return JSON.parse(n.llmState()); } catch { return null; }
}
const tcache: Record<string, unknown> = {};
async function chromeTranslator(to: string): Promise<{ translate(t: string): Promise<string> } | null> {
  const T = (self as unknown as { Translator?: { availability(o: object): Promise<string>; create(o: object): Promise<{ translate(t: string): Promise<string> }> } }).Translator;
  if (!T) return null; if (to in tcache) return tcache[to] as never;
  try { const o = { sourceLanguage: 'ar', targetLanguage: to }; if ((await T.availability(o)) === 'unavailable') return (tcache[to] = null); return (tcache[to] = await T.create(o)) as never; }
  catch { return (tcache[to] = null); }
}
/** Retire ce que le modèle ajoute autour de la traduction (« Voici la traduction : », guillemets, notes). */
export function tidy(t: string): string {
  t = t.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const lines = t.split(/\n+/).map(x => x.trim()).filter(x => x && !/^(I understand|Here is|Here's|Sure|Note:|Please note|Voici|Je comprends|Remarque|Veuillez noter|Translation:|Traduction ?:)/i.test(x));
  t = (lines.length ? lines : [t]).join(' ').replace(/\s*(Please note|Note:|Veuillez noter|Remarque ?:)[\s\S]*$/i, '');
  const q = t.match(/^[^"«“]*?:\s*["«“](.+?)["»”]?\s*$/); if (q) t = q[1];
  // « La phrase … se traduit par : X » / « The current sentence translates to X »
  t = t.replace(/^(the current sentence|current sentence|the sentence|this sentence|la phrase( actuelle)?|as translated faithfully|i will translate[^:]*|firstly[^:]*)[^:]*:\s*/i, '');
  return t.replace(/^["«“]\s*|\s*["»”]$/g, '').trim();
}
/** Téléphone : traduit les phrases que les lunettes connectées lui envoient. */
onMsg('tr', async m => {
  try { const r = await translate(String(m.ar), String(m.lang)); linkSend({ t: 'trd', id: m.id, text: r.text, via: 'téléphone · ' + r.via, unsure: r.unsure }); }
  catch (e) { linkSend({ t: 'trd', id: m.id, err: String((e as Error)?.message || e) }); }
});
async function translate(ar: string, to: string, ctx: { ar: string; tr: string }[] = []): Promise<{ text: string; via: string; unsure?: string }> {
  const ls = llmState();
  if (ls?.state === 'ready' && N()?.llmChat) {
    const L = LNAME[to] ?? to;
    const sys = `You are a live interpreter for a Friday sermon (khutbah) or religious lesson at al-Masjid al-Haram, translating Arabic speech into ${L} for pilgrims. You receive the sentence the speaker is currently saying, possibly still incomplete. Translate it faithfully, without adding anything. Use the usual Islamic terms (Allah, the Prophet ﷺ). The Arabic comes from speech recognition and may contain errors: if a word is unclear, leave it out rather than guessing, and never invent people, animals, places or events that are not in the Arabic. If the whole sentence cannot be understood, reply with exactly: ...`;
    void ctx; // le contexte de la phrase précédente se retrouvait dans la traduction : retiré
    const id = ++llmId;
    const r = await new Promise<{ text?: string; err?: string; conf?: Conf }>(res => { llmWait.set(id, res); N()!.llmChat!(id, sys, 'Current sentence:\n' + ar, 160); });
    if (r.text) { const text = tidy(r.text), g = judge(ar, text, r.conf); return { text, via: 'traducteur hors ligne', unsure: g.ok ? undefined : g.why }; }
    if (r.err) throw new Error(r.err);
  }
  // lunettes sans traducteur : le téléphone connecté traduit (le contrôle de l'arabe a déjà été fait ici, le garde-fou de la traduction est fait là-bas)
  if (linkUp() && linkState()?.role === 'glasses') return remoteTranslate(ar, to);
  const c = await chromeTranslator(to);
  if (c) return { text: await c.translate(ar), via: 'traducteur de Chrome, sur l’appareil' };
  if (!navigator.onLine) throw new Error('pas de traducteur hors ligne sur cet appareil');
  let r: Response;
  try { r = await fetch('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(ar.slice(-450)) + '&langpair=ar|' + to); }
  catch { throw new Error(llmState() ? 'pas d’internet, et le traducteur hors ligne n’est pas installé (Réglages)' : 'pas d’internet et pas de traducteur sur l’appareil'); }
  const j = await r.json(); if (+j.responseStatus !== 200) throw new Error(j.responseDetails || 'service indisponible');
  return { text: j.responseData.translatedText, via: 'en ligne (MyMemory)' };
}

// ───────────────────────── moteur natif (application Android) ─────────────────────────
type NativeAsr = { asrState(): string; asrStart(): void; asrStop(): void; asrTestFile?(n: string): void };
const NA = (): NativeAsr | null => (window as unknown as { BasirahAsr?: NativeAsr }).BasirahAsr ?? null;
export const hasNativeAsr = () => !!NA();

// ───────────────────────── mode Khutbah ─────────────────────────
export function createKhutbah(ctx: KhCtx) {
  let asr: KhutbahAsr | null = null, spot: QuranSpotter | null = null, active = false;
  const units: Unit[] = []; let lastQ: Unit | null = null, uid = 0, partial = '', openQ: Unit | null = null, lastVia = '', lastErr = '';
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
        const cv = spot ? spot.coverage(u.ar, u.i0!, u.i1!) : 1;
        if ((cv < 0.45 && u.ar.split(/\s+/).length < 8) || cv < 0.25) { // quelques mots d'un verset : traduction reconnue du verset qui les contient (jamais la machine pour le Coran)
          return `<div class="kh-card kh-q${last ? ' kh-cur' : ''}${tr.length > 230 ? ' kh-long' : ''}"><div class="kh-ref">${lg === 'fr' ? 'Coran' : 'Qurʾān'} · ${esc(v0.name)} ${ref} · ${lg === 'fr' ? 'citation, verset complet' : 'quote, full verse'}</div>`
            + (tr ? `<div class="kh-tr">${esc(tr)}</div>` : '') + `<div class="kh-ar" dir="rtl" lang="ar">${esc(u.ar)}</div></div>`;
        }
        return `<div class="kh-card kh-q${last ? ' kh-cur' : ''}${tr.length > 230 ? ' kh-long' : ''}"><div class="kh-ref">${lg === 'fr' ? 'Coran' : 'Qurʾān'} · ${esc(v0.name)} ${ref}</div>`
          + (tr ? `<div class="kh-tr">${esc(tr)}</div>` : '') + `<div class="kh-ar" dir="rtl" lang="ar">${esc(u.ar)}</div></div>`;
      }
      const t = u.tr ? `<div class="kh-tr">${esc(u.tr)}</div>` : (lg ? `<div class="kh-tr kh-wait">${u.err ? '⚠ ' + esc(u.err) : u.unsure && u.trSrc === u.ar ? (u.unsure === 'trop court' ? (u.open ? '…' : '') : lg === 'fr' ? '— passage non traduit (incertain) —' : '— not translated (unclear) —') : 'traduction…'}</div>` : '');
      return `<div class="kh-card${last ? ' kh-cur' : ''}${u.tr.length > 230 ? ' kh-long' : ''}">${t}<div class="kh-ar" dir="rtl" lang="ar">${esc(u.ar)}</div></div>`;
    };
    const via = lg ? (lastVia ? 'Traduction : ' + lastVia : lastErr ? 'Traduction indisponible : ' + lastErr : '') : 'Choisissez une langue de traduction dans les réglages';
    b.innerHTML = `<div class="kh">${show.map((u, i) => card(u, i === show.length - 1)).join('')}`
      + (partial ? `<div class="kh-live" dir="rtl" lang="ar">${esc(partial)}</div>` : (active && !units.length ? '<div class="kh-live kh-idle">À l’écoute de la khutbah…</div>' : ''))
      + `</div>` + (via && !sg ? `<div class="kh-via">${esc(via)}</div>` : '');
    if (!sg) b.scrollTop = b.scrollHeight;
  }
  /** Une seule traduction à la fois, toujours la phrase la plus récente d'abord (le texte suit l'imam) ;
   *  les phrases plus anciennes sont traduites ensuite, quand le traducteur est libre. */
  let inflight = false, nDone = 0, msSum = 0;
  const needs = (u: Unit) => {
    if (u.fixed || u.kind !== 'tr' || u.ar === u.trSrc || (u.tries ?? 0) >= 2) return false;
    const g = canTranslate(u.ar); if (g.ok) return true;
    u.unsure = g.why; u.trSrc = u.ar; u.tr = ''; return false; // garde-fou : arabe trop court ou non reconnu → pas envoyé au traducteur
  };
  function schedule() {
    const lg = to(); if (inflight || !lg) return;
    let u: Unit | undefined; for (let i = units.length - 1; i >= 0; i--) if (needs(units[i])) { u = units[i]; break; }
    if (!u) return;
    inflight = true; const src = u.ar, t0 = performance.now(), uu = u;
    const prevU = units.slice(0, units.indexOf(uu)).filter(x => x.kind === 'tr' && x.tr).slice(-1).map(x => ({ ar: x.ar, tr: x.tr }));
    translate(src, lg, prevU).then(r => { uu.unsure = r.unsure; uu.tr = r.unsure ? '' : r.text; uu.trSrc = src; uu.via = r.via; uu.err = undefined; lastVia = r.via; lastErr = ''; nDone++; msSum += performance.now() - t0; })
      .catch(e => { uu.tries = (uu.tries ?? 0) + 1; const m = String((e as Error).message || e).slice(0, 140); if (!uu.tr) uu.err = m; lastErr = m; if (uu.tries >= 2) uu.trSrc = src; })
      .finally(() => { inflight = false; paint(); schedule(); });
  }
  const translateUnit = (_u: Unit) => { schedule(); };
  function closeOpen() { for (const x of units) x.open = false; }
  /** Mots hors Coran : formules connues (traduction vérifiée, immédiate) ; le reste rejoint la phrase en cours, retraduite à chaque pause. */
  function addTr(words: string[], t0 = 0, t1 = 0): Unit | null {
    if (!words.length) return null;
    const lg = to(); let u: Unit | null = null;
    for (const part of formulaSplit(words, lg)) {
      const ar = part.words.join(' ');
      if (part.tr) { closeOpen(); u = { id: ++uid, kind: 'tr', ar, tr: part.tr, via: 'formule vérifiée', fixed: true, t1 }; units.push(u); continue; }
      const last = units[units.length - 1];
      if (last && last.kind === 'tr' && last.open && !last.fixed && (!t0 || !last.t1 || t0 - last.t1 < 0.9) && last.ar.split(/\s+/).length < 14) { u = last; u.ar += ' ' + ar; u.t1 = t1 || u.t1; }
      else { closeOpen(); u = { id: ++uid, kind: 'tr', ar, tr: '', open: true, t1 }; units.push(u); }
      if (u.ar.split(/\s+/).length >= 14) u.open = false;
    }
    while (units.length > 40) units.shift();
    paint(); schedule(); return u;
  }
  /** Chaque phrase (pause) est affichée et traduite tout de suite. Si la phrase suivante montre qu'un verset avait
   *  commencé, la carte précédente est remplacée par la carte du verset. */
  function onFinal(text: string, t0 = 0, t1 = 0) {
    text = cleanSegment(text); partial = '';
    if (t0) { const last = units[units.length - 1]; if (last && last.t1 && t0 - last.t1 >= 0.9) last.open = false; }
    const words = text.split(/\s+/).filter(Boolean); if (!words.length) { paint(); return; }
    const prev = units[units.length - 1];
    const ctxW = prev ? prev.ar.split(/\s+/).slice(-14) : [];
    const all = ctxW.concat(words), C = ctxW.length;
    const hits = spot!.find(all, 22, openQ ? openQ.i1! : -1).filter(h => h.w1 > C);
    let cur = C;
    for (const h of hits) {
      let w0 = h.w0; if (w0 > cur && /^يَ?ا$/.test(all[w0 - 1].replace(/[\u064B-\u0652]/g, ''))) w0--;
      const near = openQ && h.i0 >= openQ.i0! - 1 && h.i0 <= openQ.i1! + 1;
      if (w0 < C) { // le verset avait commencé dans la phrase précédente
        if (near && prev === openQ) { openQ!.i1 = Math.max(openQ!.i1!, h.i1); openQ!.ar += ' ' + all.slice(cur, h.w1).join(' '); }
        else if (prev && prev.kind === 'tr' && C - w0 >= Math.min(3, prev.ar.split(/\s+/).length * 0.5)) {
          // la carte « traduction » précédente était en fait le début du verset : elle devient la carte du verset
          prev.kind = 'q'; prev.open = false; prev.i0 = h.i0; prev.i1 = h.i1; prev.tr = ''; prev.err = undefined; prev.ar += ' ' + all.slice(cur, h.w1).join(' '); openQ = prev; lastQ = prev;
        } else { openQ = { id: ++uid, kind: 'q', ar: all.slice(cur, h.w1).join(' '), tr: '', i0: h.i0, i1: h.i1 }; units.push(openQ); lastQ = openQ; }
      } else {
        // même passage que la dernière carte de verset, avec au plus quelques bribes mal reconnues entre les deux : une seule carte
        const qi = lastQ ? units.lastIndexOf(lastQ) : -1, between = qi >= 0 ? units.slice(qi + 1) : [];
        if (qi >= 0 && h.i0 >= lastQ!.i0! - 1 && h.i0 <= lastQ!.i1! + 1 && between.every(x => x.kind === 'tr' && x.ar.split(/\s+/).length <= 6) && between.length <= 3) {
          for (const x of between) lastQ!.ar += ' ' + x.ar; units.splice(qi + 1);
        }
        const lastU = units[units.length - 1];
        if (w0 - cur <= 2 && lastU && lastU.kind === 'q' && h.i0 >= lastU.i0! - 1 && h.i0 <= lastU.i1! + 1) { // même passage : une seule carte
          lastU.i0 = Math.min(lastU.i0!, h.i0); lastU.i1 = Math.max(lastU.i1!, h.i1); lastU.ar += ' ' + all.slice(cur, h.w1).join(' '); openQ = lastU; lastQ = lastU;
        } else {
          if (w0 > cur) addTr(all.slice(cur, w0), t0, t1);
          closeOpen();
          const pv = units[units.length - 1];
          if (w0 === cur && pv && pv.kind === 'tr' && pv.ar.split(/\s+/).length <= 10 && spot!.share(pv.ar.split(/\s+/), Math.max(0, h.i0 - 1), h.i0) >= 0.6) {
            // la carte précédente était le début de ce verset, mal reconnu : elle devient la carte du verset
            pv.kind = 'q'; pv.open = false; pv.i0 = h.i0; pv.i1 = h.i1; pv.tr = ''; pv.err = undefined; pv.ar += ' ' + all.slice(w0, h.w1).join(' '); openQ = pv; lastQ = pv;
          } else { openQ = { id: ++uid, kind: 'q', ar: all.slice(w0, h.w1).join(' '), tr: '', i0: h.i0, i1: h.i1 }; units.push(openQ); lastQ = openQ; }
        }
      }
      cur = Math.max(cur, h.w1);
    }
    const rest = all.slice(cur);
    if (rest.length) {
      const last = units[units.length - 1];
      const qi = lastQ ? units.lastIndexOf(lastQ) : -1;
      if (last && last === lastQ && last === openQ && rest.length <= 3 && hits.length) last.ar += ' ' + rest.join(' '); // fin de verset mal reconnue
      else if (qi >= 0 && units.length - qi <= 3 && rest.length <= 10 && spot!.share(rest, lastQ!.i0!, lastQ!.i1! + 1) >= 0.5
               && units.slice(qi + 1).every(x => x.kind === 'tr' && x.ar.split(/\s+/).length <= 6)) {
        // suite du verset reconnue de travers (« وخلق منها زوجها… ») : avec la carte du verset
        for (const x of units.slice(qi + 1)) lastQ!.ar += ' ' + x.ar; units.splice(qi + 1); lastQ!.ar += ' ' + rest.join(' '); openQ = lastQ;
      }
      else { addTr(rest, t0, t1); openQ = null; }
    } else if (!hits.length) openQ = null;
    paint();
  }

  async function ensure() {
    if (!spot) { ctx.st('Préparation du repérage des versets…'); await new Promise(r => setTimeout(r, 20)); spot = new QuranSpotter(ctx.V().map(v => v.ar)); }
    if (NA()) return; // application Android : moteur natif
    if (!asr) {
      const b = ctx.base;
      asr = new KhutbahAsr({ spawn: () => spawnClassicWorker(KHUTBAH_WORKER_SRC),
        models: [new URL('models/fc-ar/model.parts.json', b).href], config: [new URL('models/fc-ar/config.json', b).href],
        ort: [new URL('vendor/ort/', b).href, 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/'] },
        { final: (t, a, b) => onFinal(t, a, b), partial: t => { partial = t; paint(); },
          progress: (l, p) => { if (p < 100) ctx.st(`Téléchargement du modèle Khutbah (une seule fois, ≈ 132 Mo) : ${l} ${p} %`); },
          state: (s, w) => { if (s === 'error') ctx.st('Erreur moteur Khutbah : ' + w); } });
    }
    await asr.load();
  }
  return {
    get active() { return active; },
    native: () => !!NA(),
    async start(testFile?: string) {
      await ensure();
      if (NA()) {
        (window as unknown as { __khNat: (t: string, x: string, t0: number, t1: number) => void }).__khNat = (t, x, t0, t1) => {
          if (t === 'fin') onFinal(x, t0, t1); else if (t === 'partial') { partial = x; paint(); }
          else if (t === 'error') { ctx.st('⚠ ' + x); } else if (t === 'state' && x) ctx.st(x); else if (t === 'state') ctx.st('');
        };
        if (testFile && NA()!.asrTestFile) NA()!.asrTestFile!(testFile); else NA()!.asrStart();
      } else asr!.reset(); active = true; document.body.classList.add('khOn'); partial = ''; paint();
      const ls = llmState(), lg = to();
      setTimeout(() => { if (active) ctx.st(''); }, 5000);
      ctx.st(lg ? (ls?.state === 'ready' ? 'Khutbah : reconnaissance et traduction hors ligne.' : 'Khutbah : reconnaissance hors ligne. ' + (ls ? 'Traducteur hors ligne non installé (Réglages).' : '')) : 'Khutbah : reconnaissance hors ligne (aucune langue de traduction choisie).');
    },
    stop() { active = false; if (NA()) NA()!.asrStop(); asr?.flush(); setTimeout(() => { partial = ''; paint(); }, 1500); },
    push(pcm: Float32Array) { if (active) asr?.push(pcm); },
    leave() { active = false; document.body.classList.remove('khOn'); const b = document.getElementById('khv'); if (b) b.innerHTML = ''; units.length = 0; openQ = null; lastQ = null; },
    ensure, paint,
    /** tests : phrase reconnue injectée */
    _final: (t: string) => onFinal(t), _units: () => units, _stats: () => ({ nDone, msAvg: nDone ? msSum / nDone : 0, pending: units.filter(needs).length }),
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
