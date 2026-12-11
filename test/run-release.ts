// Garde-fous de version : capture audio de repli identique au worklet, textes juridiques complets,
// configuration Android conforme à Google Play. Lancé par « npm test » (et donc par GitHub avant chaque publication).
import { readFileSync, existsSync } from 'node:fs';
import { Downsampler } from '../src/audio/capture.ts';

let pass = 0, fail = 0;
const t = (n: string, ok: boolean, i = '') => { ok ? pass++ : fail++; console.log((ok ? '  ✓ ' : '  ✗ ') + n + (i ? '  — ' + i : '')); };
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

console.log('\n[Capture : conversion vers 16 kHz (une seule implémentation, worklet et repli)]');
{
  const src = read('src/audio/capture.ts');
  t('le worklet utilise la même classe que le repli', /const WORKLET = DOWNSAMPLER_SRC \+/.test(src) && (src.match(/class Downsampler/g) ?? []).length === 1);
  const run = (sr: number, sig: Float32Array, block: number) => { const ds = new Downsampler(sr), o: number[] = [], sizes: number[] = [];
    for (let i = 0; i < sig.length; i += block) for (const x of ds.push(sig.slice(i, i + block))) { o.push(...x.pcm); sizes.push(x.pcm.length); } return { o, sizes }; };
  for (const sr of [48000, 44100, 16000]) {
    const sig = new Float32Array(sr * 2).map((_, i) => Math.sin(2 * Math.PI * 440 * i / sr) * 0.3 + Math.sin(2 * Math.PI * 3000 * i / sr) * 0.1);
    const a = run(sr, sig, 128), b = run(sr, sig, 4096), c = run(sr, sig, sig.length);
    const n = Math.min(a.o.length, b.o.length, c.o.length); let d = 0;
    for (let i = 0; i < n; i++) d = Math.max(d, Math.abs(a.o[i] - b.o[i]), Math.abs(a.o[i] - c.o[i]));
    t(`${sr} Hz : résultat identique quelle que soit la taille des blocs (128 / 4096 / tout)`, n >= 30000 && d < 1e-5, `${n} éch., écart max ${d.toExponential(1)}`);
    t(`${sr} Hz : blocs de 1600 (0,1 s)`, a.sizes.every(x => x === 1600));
    // un son pur de 440 Hz : une seule fréquence en sortie (pas de « bourdonnement » parasite aux bords de blocs)
    const tone = new Float32Array(sr * 2).map((_, i) => Math.sin(2 * Math.PI * 440 * i / sr) * 0.5), r = run(sr, tone, 128).o.slice(2000, 2000 + 16000);
    let best = Infinity; for (let ph = 0; ph < 64; ph++) { let e = 0; for (let i = 0; i < r.length; i++) e = Math.max(e, Math.abs(r[i] - 0.5 * Math.sin(2 * Math.PI * 440 * (i + 2000) / 16000 + ph * Math.PI / 32 - Math.PI))); best = Math.min(best, e); }
    t(`${sr} Hz : son pur restitué fidèlement`, best < 0.06, `écart max ${best.toFixed(3)}`);
  }
}

console.log('\n[Textes juridiques (confidentialité, crédits)]');
{
  const meta = JSON.parse(read('app/legal/meta.json'));
  t('contact renseigné', typeof meta.contact === 'string' && meta.contact.length > 5 && !/%%|xxx|exemple|example/i.test(meta.contact), meta.contact);
  t('date de mise à jour AAAA-MM-JJ', /^\d{4}-\d{2}-\d{2}$/.test(meta.updated));
  for (const f of ['privacy.fr.html', 'privacy.en.html']) {
    const h = read('app/legal/' + f);
    t(`${f} : seuls %%CONTACT%% et %%DATE%% à remplir`, (h.match(/%%[A-Z]+%%/g) ?? []).every(x => x === '%%CONTACT%%' || x === '%%DATE%%'));
    t(`${f} : mentionne le micro, la Khutbah (texte envoyé) et le Bluetooth`, /micro/i.test(h) && /MyMemory/.test(h) && /Bluetooth/.test(h));
  }
  const cr = read('app/legal/credits.html');
  t('crédits : Tanzil (attribution exigée) et NVIDIA CC BY 4.0', /Tanzil/.test(cr) && /CC BY 4\.0/.test(cr));
  if (existsSync(new URL('../public/privacy.html', import.meta.url))) t('public/privacy.html : aucun champ non rempli', !/%%[A-Z]+%%/.test(read('public/privacy.html')));
}

console.log('\n[Android : exigences Google Play]');
{
  const g = read('android/app/build.gradle');
  t('targetSdk 36 et compileSdk 36', /targetSdk 36\b/.test(g) && /compileSdk 36\b/.test(g));
  t("téléphone : identifiant définitif app.basirah.quran", /phone \{[\s\S]*?applicationId 'app\.basirah\.quran'/.test(g));
  t('téléphone : processeurs 64 bits', /phone \{[\s\S]*?abiFilters 'arm64-v8a'/.test(g));
  t('modèle Khutbah livré par pack Google Play', /assetPacks = \[':models'\]/.test(g) && /install-time/.test(read('android/models/build.gradle')));
  const j = read('android/app/src/main/java/app/basirah/glasses/MainActivity.java');
  t('rôle téléphone/lunettes indépendant du nom du paquet', !/endsWith\("\.phone"\)/.test(j) && /new BtLink\(this, web, !phone\(\)\)/.test(j));
  t('retour Android 13+ (OnBackInvokedCallback)', /registerOnBackInvokedCallback/.test(j));
  t('liens extérieurs ouverts hors de l’application', /shouldOverrideUrlLoading/.test(j));
  t('rapport : écran affiché avant d’assembler le rapport (pas d’écran noir sur appareil lent)', /new Thread\(\(\) -> \{ final String full = diagReport\(why\)/.test(j) && !/diagText = diagReport\(why\)/.test(j));
  t('écran recréé dans le même processus ≠ arrêt brutal', /prevPid\.equals\(String\.valueOf\(android\.os\.Process\.myPid\(\)\)\)\) return;/.test(j));
  const m = read('android/app/src/main/AndroidManifest.xml');
  t('pas de permission de localisation', !/ACCESS_(FINE|COARSE)_LOCATION/.test(m));
  t('Bluetooth facultatif (installable sans Bluetooth)', /hardware\.bluetooth" android:required="false"/.test(m));
  t('Bluetooth : recherche sans localisation (neverForLocation)', /BLUETOOTH_SCAN"[^>]*neverForLocation/.test(m));
}

console.log(`\n${pass} réussis, ${fail} échoués`);
if (fail) process.exit(1);
