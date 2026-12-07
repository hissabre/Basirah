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
  const bjs = execFileSync(ES, ['app/legacy/bridge.ts', '--bundle', '--format=iife', OLD, '--minify'], { maxBuffer: 1 << 26 }).toString();
  const ui = readFileSync('app/legacy/basirah-ui.html', 'utf8').replace(/<script>([\s\S]*?)<\/script>/g, (m, code) => '<script>' + execFileSync(ES, ['--loader=js', OLD], { input: code, maxBuffer: 1 << 27 }).toString() + '</script>'), i = ui.lastIndexOf('</body>');
  const logo = readFileSync('app/legacy/logo-gold.b64', 'utf8').trim();
  // numéro de version de l'interface (horodatage du commit) : sert aux mises à jour des lunettes par le téléphone
  let BUILD = String(Math.floor(Date.now() / 1000)); try { BUILD = execFileSync('git', ['log', '-1', '--format=%ct-%h']).toString().trim(); } catch { /* hors git */ }
  let out = ui.slice(0, i).replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="basirah-build" content="' + BUILD + '">') + '<script>window.BASIRAH_BUILD="' + BUILD + '";const LOGO_GOLD="' + logo + '";' + bjs.replace(/<\/script/g, '<\\/script') + '</script>\n' + ui.slice(i);
  // CSS « inset » (Chrome 87+) développé en top/right/bottom/left pour les anciens affichages
  const insetX = o => o.replace(/(^|[^\w-])inset:\s*([^;}"'!\n]+?)\s*(?=[;}"'!\n])/g, (m, pre, v) => { const a = v.trim().split(/\s+/), t = a[0], r = a[1] ?? t, b = a[2] ?? t, l = a[3] ?? r; return `${pre}top:${t};right:${r};bottom:${b};left:${l}`; });
  out = insetX(out);
  writeFileSync('public/app.html', out); console.log('public/app.html', (out.length / 1e6).toFixed(2), 'Mo');
}
