// Compile app/main.ts (+ cœur) en UN fichier HTML autonome.  Lancé par moi, pas par l'utilisateur.
import { execFileSync } from 'node:child_process'; import { readFileSync, writeFileSync } from 'node:fs';
const ES = process.env.ESBUILD || 'esbuild';
const js = execFileSync(ES, ['app/main.ts', '--bundle', '--format=iife', '--target=es2022', '--minify'], { maxBuffer: 1 << 26 }).toString();
const q = readFileSync('data/quran-hafs-uthmani.json', 'utf8');
const html = readFileSync('app/index.template.html', 'utf8').replace('%%QURAN%%', () => q).replace('%%CODE%%', () => js.replace(/<\/script/g, '<\\/script'));
import { copyFileSync } from 'node:fs'; copyFileSync('app/sw.js', 'public/sw.js'); copyFileSync('app/manifest.webmanifest', 'public/manifest.webmanifest');
writeFileSync('public/index.html', html); console.log('public/index.html', (html.length / 1e6).toFixed(2), 'Mo');

// Application LUNETTES (INMO Air 2) : public/glasses.html, avec sourates et traductions (Sahih International, Hamidullah).
{
  const gjs = execFileSync(ES, ['app/glasses/glasses.ts', '--bundle', '--format=iife', '--target=es2020', '--minify'], { maxBuffer: 1 << 26 }).toString();
  const trOf = f => { const a = []; for (const l of readFileSync(f, 'utf8').split('\n')) { const m = /^(\d+)\|(\d+)\|(.*)$/.exec(l); if (m) a.push(m[3]); } return a; };
  const TR = { en: trOf('data/translations/en.sahih.txt'), fr: trOf('data/translations/fr.hamidullah.txt') };
  const g = readFileSync('app/glasses/glasses.template.html', 'utf8').replace('%%QURAN%%', () => q).replace('%%SURAHS%%', () => readFileSync('data/surahs.json', 'utf8'))
    .replace('%%TR%%', () => JSON.stringify(TR).replace(/<\/script/g, '<\\/script')).replace('%%CODE%%', () => gjs.replace(/<\/script/g, '<\\/script'));
  writeFileSync('public/glasses.html', g); console.log('public/glasses.html', (g.length / 1e6).toFixed(2), 'Mo');
}

// Installateur Windows (double-clic) des lunettes
import { mkdirSync } from 'node:fs'; mkdirSync('public/installer', { recursive: true }); copyFileSync('app/installer/Installer-Basirah-lunettes.bat', 'public/installer/Installer-Basirah-lunettes.bat');

// Application complète avec l'interface Basirah (basirah-ui.html) + moteur Basirah (pont) : public/app.html
{
  const OLD = '--target=chrome61'; // anciens affichages Android (INMO Air 2 : Android 9) : syntaxe récente convertie
  const bjs = execFileSync(ES, ['app/legacy/bridge.ts', '--bundle', '--format=iife', OLD, '--minify', '--loader:.html=text'], { maxBuffer: 1 << 26 }).toString();
  const ui = readFileSync('app/legacy/basirah-ui.html', 'utf8').replace(/<script>([\s\S]*?)<\/script>/g, (m, code) => '<script>' + execFileSync(ES, ['--loader=js', OLD], { input: code, maxBuffer: 1 << 27 }).toString() + '</script>'), i = ui.lastIndexOf('</body>');
  const logo = readFileSync('app/legacy/logo-gold.b64', 'utf8').trim();
  // numéro de version de l'interface (horodatage du commit) : sert aux mises à jour des lunettes par le téléphone
  let BUILD = String(Math.floor(Date.now() / 1000)); try { BUILD = execFileSync('git', ['log', '-1', '--format=%ct-%h']).toString().trim(); } catch { /* hors git */ }
  let out = ui.slice(0, i).replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="basirah-build" content="' + BUILD + '">') + '<script>window.BASIRAH_BUILD="' + BUILD + '";const LOGO_GOLD="' + logo + '";' + bjs.replace(/<\/script/g, '<\\/script') + '</script>\n' + ui.slice(i);
  // CSS « inset » (Chrome 87+) développé en top/right/bottom/left pour les anciens affichages
  const insetX = o => o.replace(/(^|[^\w-])inset:\s*([^;}"'!\n]+?)\s*(?=[;}"'!\n])/g, (m, pre, v) => { const a = v.trim().split(/\s+/), t = a[0], r = a[1] ?? t, b = a[2] ?? t, l = a[3] ?? r; return `${pre}top:${t};right:${r};bottom:${b};left:${l}`; });
  out = insetX(out);
  // min()/max()/clamp() (Chrome 79+) et dvh/svh (Chrome 108+) : une valeur simple est écrite juste avant chaque déclaration.
  // Les anciens moteurs gardent la valeur simple, les récents appliquent la valeur exacte qui suit.
  const pick = v => { let o = v, prev; do { prev = o; o = o.replace(/\b(min|max|clamp)\(([^()]*)\)/g, (m, f, a) => { const xs = a.split(','); const x = (f === 'clamp' ? xs[1] : xs[0]).trim(); return /[+*\/]|\s-\s/.test(x) ? 'calc(' + x + ')' : x; }); } while (o !== prev); return o.replace(/(\d)(dvh|svh|lvh)/g, '$1vh').replace(/(\d)(dvw|svw|lvw)/g, '$1vw'); };
  const VAL = '(?:[^;{}"\'`\n]|"[A-Za-z ]{1,30}")*?';
  const cssCompat = o => o.replace(new RegExp('([{;"\'`\\s])([a-z-]+):(' + VAL + '(?:\\b(?:min|max|clamp)\\(|\\d(?:dvh|svh|lvh|dvw|svw|lvw)\\b)' + VAL.replace('*?', '*') + ')(?=[;}"\'`])', 'g'), (m, pre, prop, val) => {
    if (/Math|\.[A-Za-z_$]|=>|\breturn\b/.test(val) || !/\d(vh|vw|px|em|rem|%)/.test(val)) return m; // pas du CSS
    const fb = pick(val); return fb === val ? m : `${pre}${prop}:${fb};${prop}:${val}`;
  });
  out = cssCompat(out);
  // aspect-ratio (Chrome 88+) : hauteur du logo de démarrage donnée autrement
  out = out.replace('</style>', '@supports not (aspect-ratio:1){#splash .lg{height:47vw}#splash.gsp .lg{height:37.7vw}#splash .gl{height:8.5vw}}</style>');
  // sélecteurs « :has() » (Chrome 105+) : une règle qui en contient est ignorée en entier par les anciens moteurs → séparée
  out = out.split('body.sg,html:has(body.sg){background:transparent!important}').join('body.sg{background:transparent!important}html:has(body.sg){background:transparent!important}')
    .split('html:has(body.sg),body.sg{background:#000!important}').join('body.sg{background:#000!important}html:has(body.sg){background:#000!important}');
  // fonctions récentes absentes des anciens affichages (Chrome < 73) : versions de remplacement, chargées en premier
  const poly = '<script>(function(){var A=Array.prototype;if(!A.flat)A.flat=function(d){d=d===undefined?1:d;return A.reduce.call(this,function(a,x){return a.concat(Array.isArray(x)&&d>0?x.flat(d-1):[x])},[])};if(!A.flatMap)A.flatMap=function(f,t){return A.map.call(this,f,t).flat()};if(!Object.fromEntries)Object.fromEntries=function(it){var o={};Array.from(it).forEach(function(e){o[e[0]]=e[1]});return o};if(typeof globalThis==="undefined")window.globalThis=window;if(!window.queueMicrotask)window.queueMicrotask=function(f){Promise.resolve().then(f)};if(!String.prototype.padStart)String.prototype.padStart=function(n,c){var s=String(this);c=c===undefined?" ":String(c);while(s.length<n)s=c+s;return s.slice(-n)};if(!A.at)A.at=function(i){i=Math.trunc(i)||0;if(i<0)i+=this.length;return this[i]};if(!String.prototype.replaceAll)String.prototype.replaceAll=function(a,b){return typeof a==="string"?this.split(a).join(b):this.replace(a,b)}})();</script>';
  // décompression pour les moteurs sans DecompressionStream (Chrome < 80) : pako 1.0.11 (MIT/Zlib), partie « inflate » seulement
  const pako = '<script>' + readFileSync('app/vendor/pako_inflate.min.js', 'utf8') + '</script>';
  out = out.replace('<meta charset="utf-8">', m => m + poly + pako);
  writeFileSync('public/app.html', out); console.log('public/app.html', (out.length / 1e6).toFixed(2), 'Mo');
}

// Politique de confidentialité publique (lien demandé par Google Play et l'App Store) : même texte que dans l'application
{
  const meta = JSON.parse(readFileSync('app/legal/meta.json', 'utf8'));
  const fill = h => h.split('%%CONTACT%%').join(meta.contact.startsWith('http') ? `<a href="${meta.contact}">${meta.contact}</a>` : `<a href="mailto:${meta.contact}">${meta.contact}</a>`).split('%%DATE%%').join(meta.updated);
  const page = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Basirah — Confidentialité / Privacy</title>
<style>body{max-width:720px;margin:0 auto;padding:24px 18px;font:16px/1.6 system-ui,sans-serif;background:#0b0f0e;color:#eef3f1}h2{color:#e6c36a}a{color:#3fb58a}.sm{color:#7f8d88;font-size:14px}hr{border:0;border-top:1px solid #24302c;margin:36px 0}</style></head>
<body><p><a href="#en">English below</a></p>${fill(readFileSync('app/legal/privacy.fr.html', 'utf8'))}<hr id="en">${fill(readFileSync('app/legal/privacy.en.html', 'utf8'))}<hr><h2>Crédits et licences / Credits &amp; licences</h2>${readFileSync('app/legal/credits.html', 'utf8')}</body></html>`;
  writeFileSync('public/privacy.html', page); console.log('public/privacy.html');
}
