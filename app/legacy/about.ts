/**
 * Réglages › À propos : version, confidentialité, crédits et licences, signaler un problème.
 * Les textes juridiques viennent de app/legal (même source que la page publique privacy.html).
 */
import privacyFr from '../legal/privacy.fr.html';
import privacyEn from '../legal/privacy.en.html';
import credits from '../legal/credits.html';
import meta from '../legal/meta.json';

const FR = (navigator.language || 'fr').toLowerCase().startsWith('fr') || !(navigator.language || '').toLowerCase().startsWith('en');
const T = FR
  ? { h: 'À propos', ver: 'Version', priv: 'Confidentialité', cred: 'Crédits et licences', bug: 'Signaler un problème', close: 'Fermer' }
  : { h: 'About', ver: 'Version', priv: 'Privacy', cred: 'Credits & licences', bug: 'Report a problem', close: 'Close' };

/** Remplit les champs communs des textes juridiques. Le contact est un lien s'il commence par http. */
export function fillLegal(html: string): string {
  const c = meta.contact.startsWith('http') ? `<a href="${meta.contact}">${meta.contact}</a>` : `<a href="mailto:${meta.contact}">${meta.contact}</a>`;
  return html.split('%%CONTACT%%').join(c).split('%%DATE%%').join(meta.updated);
}
export const privacyHtml = () => fillLegal(FR ? privacyFr : privacyEn);

function sheet(title: string, html: string) {
  document.getElementById('abSheet')?.remove();
  const d = document.createElement('div'); d.id = 'abSheet'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', title);
  d.innerHTML = `<div class="ab-top"><b>${title}</b><button type="button" class="ab-x" aria-label="${T.close}">✕</button></div><div class="ab-body">${html}</div>`;
  (d.querySelector('.ab-x') as HTMLElement).onclick = () => d.remove();
  // liens : ouverts dans le navigateur du système (pas dans l'application)
  d.querySelectorAll('a').forEach(a => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); });
  document.body.appendChild(d);
}

export function installAbout(dr: HTMLElement, opts: { build: string; report: () => void }) {
  if (document.getElementById('abOpt')) return;
  const css = document.createElement('style');
  css.textContent = `#abOpt .ab-row{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}#abOpt .ab-row button{flex:1 1 140px;min-height:44px}
#abSheet{position:fixed;inset:0;z-index:100001;background:var(--bg,#0b0f0e);color:var(--fg,#eef3f1);display:flex;flex-direction:column;
  padding:calc(env(safe-area-inset-top,0px) + 8px) 0 env(safe-area-inset-bottom,0px)}
#abSheet .ab-top{display:flex;align-items:center;justify-content:space-between;padding:6px 16px;border-bottom:1px solid var(--line,#24302c)}
#abSheet .ab-x{min-width:44px;min-height:44px;background:none;border:0;color:inherit;font-size:20px}
#abSheet .ab-body{overflow:auto;padding:8px 18px 28px;line-height:1.55;font-size:15px}
#abSheet h2{font-size:20px;color:var(--gold,#e6c36a)}#abSheet h3{font-size:16px;margin:18px 0 4px}#abSheet a{color:var(--acc,#3fb58a)}
#abSheet .cr li{margin:8px 0}`;
  document.head.appendChild(css);
  let ver = ''; try { ver = (window as unknown as { BasirahKeys?: { appVersion?(): string } }).BasirahKeys?.appVersion?.() ?? ''; } catch { /* */ }
  const box = document.createElement('div'); box.id = 'abOpt';
  box.innerHTML = `<h4>${T.h}</h4><p class="sm">Basirah${ver ? ' ' + ver : ''} · ${T.ver.toLowerCase()} ${opts.build}</p>
    <div class="ab-row"><button type="button" class="pk" data-a="p">${T.priv}</button><button type="button" class="pk" data-a="c">${T.cred}</button></div>
    <div class="ab-row"><button type="button" class="pk" data-a="r">${T.bug}</button></div>`;
  box.onclick = e => {
    const a = (e.target as HTMLElement).closest('button')?.dataset.a;
    if (a === 'p') sheet(T.priv, privacyHtml()); else if (a === 'c') sheet(T.cred, credits); else if (a === 'r') opts.report();
  };
  dr.appendChild(box);
}
