/** Nettoyage des phrases reconnues. Le modèle a appris sur des transcriptions du Coran suivies de leur référence
 * (« آل عمران مئة واثنان ») : après un verset (texte très vocalisé), il ajoute parfois des nombres inventés. On les retire. */
const DIAC = /[ً-ْ]/g;
const NUM = /^و?(ال)?(واحد|احد|اثن|اثنت|ثلاث|اربع|أربع|خمس|ست|سبع|ثمان|تسع|عشر|مئ|مائ|الف|ألف|ن?سبع|نمئ)/;
const SURA = /^(ال|آل|ال؟)?(عمران|بقره|بقرة|نساء|مائده|انعام|اعراف|سوره|سورة|آيه|آية)$/;
export function cleanSegment(t: string): string {
  const w = t.split(/\s+/).filter(Boolean); if (w.length < 3) return t;
  const vowelled = (t.match(DIAC) || []).length / Math.max(1, t.replace(/\s/g, '').length) > 0.25
    || w.slice(0, -1).filter(x => (x.match(DIAC) || []).length >= 2).length >= Math.min(3, w.length - 1);
  if (!vowelled) return t;
  // queue sans voyelles après un texte vocalisé, contenant un nombre ou un nom de sourate : référence inventée
  let j = w.length; while (j > 1 && w.length - j < 5 && !(w[j - 1].match(DIAC) || []).length) j--;
  const tail = w.slice(j).map(x => x.replace(/[إأآ]/g, 'ا'));
  const n = tail.length && tail.some(b => NUM.test(b) || SURA.test(b)) && j >= 2 ? j : w.length;
  return w.slice(0, n).join(' ');
}
