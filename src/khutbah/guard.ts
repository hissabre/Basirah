/**
 * Garde-fou de la traduction automatique : une traduction douteuse n'est pas montrée comme un fait.
 * Avant : l'arabe doit être assez long et fait de vrais mots (canTranslate). Après, trois contrôles :
 *  1. le modèle a répondu « … » (consigne : phrase incompréhensible) ;
 *  2. forme : longueur sans rapport avec l'arabe, boucle de répétition ;
 *  3. confiance du modèle : probabilité de chaque mot écrit (moyenne géométrique, part des mots peu sûrs).
 *     Une invention (« des tortues… ») s'écrit avec des mots que le modèle choisit sans conviction.
 * Seuils étalonnés sur des phrases réelles de khutbah reconnues au Haram et sur des versions brouillées (tools/khutbah/conf_set.tsv).
 */
import { VOCAB_AR } from './vocab-ar.ts';
// Seuils de confiance désactivés : l'étalonnage (déc. 2026) a montré que le petit traducteur est aussi « sûr » de lui sur de l'arabe
// brouillé (0,46–0,51) que sur de vraies phrases (0,53). La confiance est mesurée et gardée pour le diagnostic, pas pour filtrer.
export const GUARD = { minMean: 0, maxLow: 1, maxRatio: 3.4, minRatio: 0.22, maxUnknown: 0.5, minWords: 3 };

/** Arabe ramené à une racine simplifiée (même règle que l'outil qui a construit le vocabulaire). */
export function arNorm(w: string) {
  w = w.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
  return w.replace(/[^\u0621-\u064A]/g, '');
}
export function arStem(w: string) {
  w = arNorm(w);
  for (const p of ['وال', 'فال', 'بال', 'كال', 'لل', 'ال', 'و', 'ف', 'ب', 'ل', 'ك']) if (w.startsWith(p) && w.length - p.length >= 3) { w = w.slice(p.length); break; }
  for (const x of ['كما', 'هما', 'ون', 'ين', 'ات', 'ها', 'هم', 'كم', 'نا', 'ه', 'ي', 'ا']) if (w.endsWith(x) && w.length - x.length >= 3) { w = w.slice(0, -x.length); break; }
  return w;
}
let VS: Set<string> | null = null;
/** Part des mots arabes inconnus (ni dans le Coran, ni dans ~100 khutbahs du Haram). Parole réelle reconnue : rarement plus de 0,4 ; charabia : 0,7 à 1. */
export function arUnknown(ar: string) {
  VS ??= new Set(VOCAB_AR.split(' '));
  const ws = ar.split(/\s+/).filter(w => arNorm(w).length >= 2); if (!ws.length) return 1;
  return ws.filter(w => !VS!.has(arStem(w))).length / ws.length;
}
/** Avant de traduire : l'arabe reconnu est-il assez sûr pour être traduit ? */
export function canTranslate(ar: string): { ok: boolean; why?: string } {
  const n = ar.split(/\s+/).filter(Boolean).length;
  if (n < GUARD.minWords) return { ok: false, why: 'trop court' };
  if (arUnknown(ar) > GUARD.maxUnknown) return { ok: false, why: 'arabe non reconnu' };
  return { ok: true };
}
export type Conf = [number, number, number] | null | undefined;

export function judge(ar: string, tr: string, conf: Conf): { ok: boolean; why?: string } {
  const t = tr.trim();
  if (!t || /^[.…\s]+$/.test(t)) return { ok: false, why: 'phrase incomprise' };
  if (/[\u0600-\u06FF]{2,}/.test(t)) return { ok: false, why: 'traduction inachevée (arabe restant)' };
  const na = ar.split(/\s+/).filter(Boolean).length, nt = t.split(/\s+/).filter(Boolean).length;
  if (na >= 4 && (nt / na > GUARD.maxRatio || nt / na < GUARD.minRatio)) return { ok: false, why: 'longueur incohérente' };
  const w = t.toLowerCase().split(/\s+/); const seen = new Map<string, number>();
  for (let i = 0; i + 2 < w.length; i++) { const k = w.slice(i, i + 3).join(' '); const c = (seen.get(k) ?? 0) + 1; seen.set(k, c); if (c >= 3) return { ok: false, why: 'répétition' }; }
  if (conf && conf.length === 3 && Number.isFinite(conf[0])) {
    if (conf[0] < GUARD.minMean || conf[2] > GUARD.maxLow) return { ok: false, why: 'traducteur peu sûr' };
  }
  return { ok: true };
}
