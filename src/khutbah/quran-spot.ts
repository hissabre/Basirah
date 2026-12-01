/**
 * Repère les citations du Coran dans une transcription arabe (sortie de la reconnaissance), pour afficher la
 * traduction publiée au lieu d'une traduction automatique. Portage de tools/khutbah/quran_spot.py.
 * Le texte est réduit à un squelette de consonnes (sans voyelles, sans alif ni hamza, sans espaces) pour absorber
 * l'orthographe uthmanie (السموت / السماوات, يايها / يا أيها) et les petites erreurs de reconnaissance.
 * Index compact : graines de 10 lettres hachées dans un Float64Array trié (pas de millions de clés texte).
 */
const DROP = /[ً-ٰٟۖ-ۭـ\sءآأإاٱٴ]/g;
export function skel(t: string): string {
  return t.replace(DROP, '').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/[^ء-ي]/g, '');
}
const K = 10, SH = 2 ** 19;
function hash(s: string, p: number) { let h = 0; for (let i = 0; i < K; i++) h = (h * 41 + (s.charCodeAt(p + i) - 0x620)) % 1073741789; return h; }

export interface QuranHit { w0: number; w1: number; i0: number; i1: number; ratio: number }

export class QuranSpotter {
  private text = ''; private owner: Int32Array; private vlen: Int32Array; private vwords: Set<string>[] = []; private idx: Float64Array;
  constructor(verses: string[]) {
    const parts: string[] = []; let n = 0;
    for (const v of verses) { const s = skel(v); parts.push(s); n += s.length; this.vwords.push(new Set(v.split(/\s+/).map(skel))); }
    this.text = parts.join(''); this.owner = new Int32Array(n); this.vlen = new Int32Array(verses.length);
    let o = 0; parts.forEach((p, i) => { this.owner.fill(i, o, o + p.length); o += p.length; this.vlen[i] = p.length; });
    const m = Math.max(0, n - K + 1); this.idx = new Float64Array(m);
    for (let p = 0; p < m; p++) this.idx[p] = hash(this.text, p) * SH + p;
    this.idx.sort();
  }
  private hits(s: string, p: number): number[] {
    const h = hash(s, p), lo = h * SH, hi = lo + SH; let a = 0, b = this.idx.length;
    while (a < b) { const c = (a + b) >> 1; if (this.idx[c] < lo) a = c + 1; else b = c; }
    const out: number[] = [];
    for (let i = a; i < this.idx.length && this.idx[i] < hi && out.length <= 61; i++) {
      const q = this.idx[i] - lo; if (this.text.substr(q, K) === s.substr(p, K)) out.push(q);
    }
    return out;
  }
  /** Alignement en bande : meilleur préfixe (lettres alignées − 4 × différences) de s[p..] contre le Coran à partir de q. */
  private extend(s: string, p: number, q: number) {
    const B = 6, W = 2 * B + 1, L = Math.min(s.length - p, this.text.length - q, 900);
    let prev = new Int32Array(W).fill(1e6), cur = new Int32Array(W);
    for (let d = 0; d <= B; d++) prev[B + d] = d;              // ligne 0 : j = d
    let best = { la: 0, lb: 0, err: 0, sc: -1 };
    for (let i = 1; i <= L; i++) {
      cur.fill(1e6); let rowMin = 1e6;
      for (let d = -B; d <= B; d++) {
        const j = i + d; if (j < 0 || j > L + B || q + j > this.text.length) continue;
        let v = 1e6;
        if (j === 0) v = i;
        else {
          const diag = prev[B + d] + (s.charCodeAt(p + i - 1) === this.text.charCodeAt(q + j - 1) ? 0 : 1);
          const up = d + 1 <= B ? prev[B + d + 1] + 1 : 1e6;   // (i-1, j)
          const left = d - 1 >= -B ? cur[B + d - 1] + 1 : 1e6; // (i, j-1)
          v = Math.min(diag, up, left);
        }
        cur[B + d] = v; if (v < rowMin) rowMin = v;
        if (j > 0) { const len = Math.max(i, j), sc = Math.min(i, j) - 4 * v; if (v / len <= 0.14 && sc > best.sc) best = { la: i, lb: j, err: v, sc }; }
      }
      if (rowMin > 0.14 * i + 4) break;
      [prev, cur] = [cur, prev];
    }
    return best;
  }
  /** prefer : indice d'un verset déjà à l'écran ; ses voisins (±3) gagnent les égalités (« يغفر لكم ذنوبكم » : 33:71 plutôt que 3:31). */
  /** Part du texte des versets i0..i1 effectivement citée (en lettres du squelette). */
  coverage(ar: string, i0: number, i1: number): number { let n = 0; for (let i = i0; i <= i1; i++) n += this.vlen[i]; return Math.min(1, skel(ar).length / Math.max(1, n)); }
  /** Part des mots (squelettes) présents dans les versets i0..i1. */
  share(words: string[], i0: number, i1: number): number {
    const ws = words.map(skel).filter(x => x.length >= 2); if (!ws.length) return 0;
    let n = 0; for (const w of ws) { for (let i = i0; i <= Math.min(i1, this.vwords.length - 1); i++) if (this.vwords[i].has(w)) { n++; break; } }
    return n / ws.length;
  }
  find(words: string[], minChars = 22, prefer = -1): QuranHit[] {
    let sk = ''; const wof: number[] = [];
    words.forEach((w, wi) => { const s = skel(w); sk += s; for (let k = 0; k < s.length; k++) wof.push(wi); });
    const out: QuranHit[] = []; let p = 0;
    while (p <= sk.length - K) {
      const hs = this.hits(sk, p);
      if (!hs.length || hs.length > 60) { p++; continue; }
      let best: { q: number; la: number; lb: number; err: number; sc: number } | null = null;
      for (const q of hs) { const e = this.extend(sk, p, q); if (prefer >= 0 && Math.abs(this.owner[q] - prefer) <= 3) e.sc += 8; if (e.la && (!best || e.sc > best.sc)) best = { q, ...e }; }
      if (!best) { p++; continue; }
      const ratio = 1 - best.err / Math.max(best.la, best.lb);
      const shortOk = best.la >= 11 && ratio >= 0.97;
      if (!(best.la >= minChars && ratio >= 0.86) && !shortOk) { p++; continue; }
      const { q, la, lb } = best;
      let i0 = this.owner[q], i1 = this.owner[Math.min(q + lb, this.text.length) - 1];
      const cov = (i: number) => { let c = 0; for (let x = q; x < q + lb; x++) if (this.owner[x] === i) c++; return c; };
      while (i1 > i0 && cov(i1) < Math.max(12, 0.35 * this.vlen[i1])) i1--;
      while (i0 < i1 && cov(i0) < Math.max(12, 0.35 * this.vlen[i0])) i0++;
      let kept = 0, lead = 0; for (let x = q; x < q + lb; x++) { const o = this.owner[x]; if (o < i0) lead++; else if (o <= i1) kept++; }
      const a0 = p + Math.floor(lead * la / Math.max(lb, 1)), a1 = p + Math.floor((lead + kept) * la / Math.max(lb, 1));
      const w0 = wof[Math.min(a0, sk.length - 1)], w1 = wof[Math.max(a0, Math.min(a1, sk.length) - 1)] + 1;
      if (la < minChars) { // citation courte : au moins 3 mots, (presque) tous des mots du verset
        const vw = new Set<string>(); for (let i = i0; i <= i1; i++) this.vwords[i].forEach(x => vw.add(x));
        const ws = words.slice(w0, w1).map(skel), ok = ws.filter(x => vw.has(x)).length;
        if (ws.length < 3 || ok < ws.length - (ws.length >= 5 ? 1 : 0)) { p++; continue; }
      }
      out.push({ w0, w1, i0, i1, ratio }); p += la;
    }
    return out;
  }
}
