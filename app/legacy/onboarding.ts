/**
 * Présentation au premier lancement (téléphone) : 5 écrans, glisser ou Suivant/Retour, « Passer » à tout moment.
 * Revoir : Réglages › « Revoir la présentation ». Rien n'est simulé : l'écran 5 demande vraiment l'accès au micro.
 */
declare const LOGO_GOLD: string;
/** Traducteur hors ligne disponible (application Android) : la Khutbah peut fonctionner sans internet. */
const KH_OFF = !!(window as unknown as { BasirahLlm?: unknown }).BasirahLlm;
const FR = (navigator.language || 'fr').toLowerCase().startsWith('fr') || !(navigator.language || '').toLowerCase().startsWith('en');
const T = FR ? {
  skip: 'Passer', next: 'Suivant', back: 'Retour', start: 'Commencer', allow: 'Autoriser le micro', allowed: 'Micro autorisé', denied: 'Micro refusé — vous pourrez l’autoriser plus tard dans les réglages du téléphone.',
  s: [
    ['Bienvenue dans Basirah', 'Basirah suit votre récitation du Coran, mot à mot. Tout fonctionne sur votre téléphone : sans internet, sans compte, aucun son n’est envoyé.'],
    ['Récitez, Basirah vous suit', 'Appuyez sur le bouton micro et récitez. En quelques secondes, Basirah reconnaît la sourate et le verset, puis avance avec vous, même si vous sautez ou répétez un passage.'],
    ['Quatre modes', ''],
    ['Votre lecture, à votre façon', 'Choisissez la traduction (français, anglais…), la taille du texte et le thème dans les réglages ⚙. Avec les lunettes Basirah, le même suivi s’affiche devant vos yeux : traduction en grand, arabe en dessous.'],
    ['Une dernière étape', 'Basirah a besoin du micro pour vous entendre. L’écoute se fait uniquement sur l’appareil.'],
  ],
  modes: [['Prière', 'Discret. Le verset en cours, et les formules de la prière : takbīr, āmīn, après le rukūʿ, taslīm, qunūt…'], ['Lecture', 'Le verset en cours, le précédent et le suivant, avec la traduction.'], ['Hifz', 'Le texte est caché et se révèle au fil de votre récitation. Un indice si vous bloquez.'], ['Khutbah', KH_OFF ? 'Traduction d’un discours en direct, sans internet une fois le traducteur installé (Réglages).' : 'Traduction d’un discours en direct (en ligne : seul le texte reconnu est envoyé, jamais le son).']],
} : {
  skip: 'Skip', next: 'Next', back: 'Back', start: 'Get started', allow: 'Allow microphone', allowed: 'Microphone allowed', denied: 'Microphone refused — you can allow it later in your phone settings.',
  s: [
    ['Welcome to Basirah', 'Basirah follows your Quran recitation, word by word. Everything runs on your phone: no internet, no account, no audio is ever sent.'],
    ['Recite, Basirah follows', 'Tap the microphone and recite. Within seconds Basirah recognises the surah and verse, then moves along with you, even if you skip or repeat a passage.'],
    ['Four modes', ''],
    ['Your reading, your way', 'Choose the translation (English, French…), text size and theme in settings ⚙. With Basirah glasses, the same tracking appears before your eyes: translation large, Arabic below.'],
    ['One last step', 'Basirah needs the microphone to hear you. Listening happens on the device only.'],
  ],
  modes: [['Prayer', 'Discreet. The current verse, plus the prayer phrases: takbīr, āmīn, after rukūʿ, taslīm, qunūt…'], ['Reading', 'The current verse with the previous and next ones, and the translation.'], ['Hifz', 'The text is hidden and revealed as you recite. A hint when you get stuck.'], ['Khutbah', KH_OFF ? 'Live translation of a sermon, offline once the translator is installed (Settings).' : 'Live translation of a sermon (online: only the recognised text is sent, never the audio).']],
};

const ART = [
  () => `<img class="ob-logo" alt="Basirah" src="data:image/png;base64,${LOGO_GOLD}">`,
  () => `<svg viewBox="0 0 260 170" class="ob-art" aria-hidden="true">
      <rect x="20" y="22" width="220" height="16" rx="8" fill="var(--line)"/><rect x="20" y="22" width="130" height="16" rx="8" fill="var(--gold)"/>
      <rect x="40" y="50" width="180" height="12" rx="6" fill="var(--line)"/><rect x="60" y="72" width="140" height="12" rx="6" fill="var(--line)" opacity=".6"/>
      <circle cx="130" cy="130" r="30" fill="var(--acc)" opacity=".18"><animate attributeName="r" values="26;36;26" dur="1.8s" repeatCount="indefinite"/></circle>
      <circle cx="130" cy="130" r="22" fill="var(--acc)"/><rect x="124" y="116" width="12" height="20" rx="6" fill="#0b0f0e"/><path d="M118 132a12 12 0 0 0 24 0M130 144v6" stroke="#0b0f0e" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`,
  () => '',
  () => `<svg viewBox="0 0 260 170" class="ob-art" aria-hidden="true">
      <rect x="30" y="40" width="200" height="90" rx="45" fill="none" stroke="var(--gold)" stroke-width="3"/><circle cx="85" cy="85" r="30" fill="none" stroke="var(--gold)" stroke-width="3"/><circle cx="175" cy="85" r="30" fill="none" stroke="var(--gold)" stroke-width="3"/>
      <rect x="62" y="78" width="46" height="5" rx="2.5" fill="var(--acc)"/><rect x="66" y="88" width="38" height="4" rx="2" fill="var(--acc)" opacity=".6"/>
      <rect x="152" y="78" width="46" height="5" rx="2.5" fill="var(--acc)"/><rect x="156" y="88" width="38" height="4" rx="2" fill="var(--acc)" opacity=".6"/></svg>`,
  () => `<svg viewBox="0 0 260 170" class="ob-art" aria-hidden="true"><circle cx="130" cy="85" r="46" fill="var(--acc)" opacity=".15"/><circle cx="130" cy="85" r="32" fill="var(--acc)"/>
      <rect x="121" y="64" width="18" height="30" rx="9" fill="#0b0f0e"/><path d="M112 88a18 18 0 0 0 36 0M130 106v9" stroke="#0b0f0e" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`,
];

export function startOnboarding(onDone?: () => void) {
  if (document.getElementById('ob')) return;
  const css = document.createElement('style'); css.textContent = `
#ob{position:fixed;inset:0;z-index:100000;background:var(--bg,#0b0f0e);color:var(--fg,#eef3f1);display:flex;flex-direction:column;
  padding:calc(env(safe-area-inset-top,0px) + 14px) 22px calc(env(safe-area-inset-bottom,0px) + 18px);font-family:system-ui,-apple-system,sans-serif;animation:obIn .35s ease}
@keyframes obIn{from{opacity:0}to{opacity:1}}
#ob .ob-top{display:flex;justify-content:flex-end;min-height:44px}
#ob .ob-skip{background:none;border:0;color:var(--mut,#7f8d88);font-size:15px;padding:10px 6px;min-height:44px}
#ob .ob-track{flex:1;display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;min-height:0}
#ob .ob-track::-webkit-scrollbar{display:none}
#ob .ob-s{flex:0 0 100%;scroll-snap-align:center;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;text-align:center;gap:18px;padding:0 4px;min-width:0;overflow-y:auto}
#ob .ob-s>:first-child{margin-top:auto}#ob .ob-s>:last-child{margin-bottom:auto} /* centré, mais défilable sur petit écran (le titre n'est plus coupé) */
#ob .ob-logo{width:min(64vw,300px);filter:drop-shadow(0 0 18px rgba(230,195,106,.25))}
#ob .ob-art{width:min(70vw,300px);height:auto}
#ob h2{font-size:clamp(22px,6.4vw,30px);line-height:1.15;margin:0;color:var(--gold,#e6c36a);font-weight:700;text-wrap:balance}
#ob p{font-size:16px;line-height:1.55;margin:0;max-width:30em;color:var(--fg,#eef3f1);opacity:.88}
#ob .ob-modes{display:grid;gap:10px;width:100%;max-width:30em;text-align:start}
#ob .ob-modes div{background:var(--card,#141b19);border:1px solid var(--line,#24302c);border-radius:14px;padding:12px 14px}
#ob .ob-modes b{color:var(--gold,#e6c36a);display:block;font-size:16px;margin-bottom:2px}#ob .ob-modes span{font-size:14px;opacity:.85;line-height:1.45}
#ob .ob-dots{display:flex;justify-content:center;gap:8px;margin:14px 0}
#ob .ob-dots i{width:8px;height:8px;border-radius:4px;background:var(--line,#24302c);transition:all .25s}#ob .ob-dots i.on{width:22px;background:var(--gold,#e6c36a)}
#ob .ob-nav{display:flex;gap:10px}
#ob .ob-nav button{flex:1;min-height:52px;border-radius:16px;font-size:16px;font-weight:600;border:1px solid var(--line,#24302c);background:var(--card,#141b19);color:var(--fg,#eef3f1)}
#ob .ob-nav .ob-next{background:var(--gold,#e6c36a);color:#1a1405;border-color:transparent}
#ob .ob-mic{min-height:52px;padding:0 26px;border-radius:26px;border:0;background:var(--acc,#3fb58a);color:#06120d;font-size:16px;font-weight:700}
#ob .ob-mic[disabled]{opacity:.7}#ob .ob-msg{font-size:14px;min-height:1.4em;opacity:.85}
@media (prefers-reduced-motion:reduce){#ob{animation:none}#ob .ob-art animate{display:none}}`;
  document.head.appendChild(css);
  const ob = document.createElement('div'); ob.id = 'ob'; ob.setAttribute('role', 'dialog'); ob.setAttribute('aria-label', T.s[0][0]);
  const slides = T.s.map(([h, p], i) => `<section class="ob-s" aria-roledescription="slide">${ART[i]()}<h2>${h}</h2>${p ? `<p>${p}</p>` : ''}
    ${i === 2 ? `<div class="ob-modes">${T.modes.map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`).join('')}</div>` : ''}
    ${i === 4 ? `<button class="ob-mic" type="button">${T.allow}</button><div class="ob-msg" aria-live="polite"></div>` : ''}</section>`).join('');
  ob.innerHTML = `<div class="ob-top"><button class="ob-skip" type="button">${T.skip}</button></div><div class="ob-track">${slides}</div>
    <div class="ob-dots">${T.s.map(() => '<i></i>').join('')}</div><div class="ob-nav"><button class="ob-prev" type="button">${T.back}</button><button class="ob-next" type="button">${T.next}</button></div>`;
  document.body.appendChild(ob);
  const track = ob.querySelector('.ob-track') as HTMLElement, dots = [...ob.querySelectorAll('.ob-dots i')], prev = ob.querySelector('.ob-prev') as HTMLButtonElement, next = ob.querySelector('.ob-next') as HTMLButtonElement;
  const idx = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
  const go = (i: number) => track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
  const paint = () => { const i = idx(); dots.forEach((d, k) => d.classList.toggle('on', k === i)); prev.style.visibility = i ? 'visible' : 'hidden'; next.textContent = i === T.s.length - 1 ? T.start : T.next; };
  const done = () => { try { localStorage.setItem('onb1', '1'); } catch { /* */ } ob.style.transition = 'opacity .3s'; ob.style.opacity = '0'; setTimeout(() => { ob.remove(); onDone?.(); }, 300); };
  track.addEventListener('scroll', () => requestAnimationFrame(paint), { passive: true });
  next.onclick = () => idx() === T.s.length - 1 ? done() : go(idx() + 1);
  prev.onclick = () => go(idx() - 1);
  (ob.querySelector('.ob-skip') as HTMLButtonElement).onclick = done;
  addEventListener('keydown', function k(e) { if (!document.getElementById('ob')) { removeEventListener('keydown', k); return; } if (e.key === 'ArrowRight') next.click(); if (e.key === 'ArrowLeft') prev.click(); });
  const mic = ob.querySelector('.ob-mic') as HTMLButtonElement, msg = ob.querySelector('.ob-msg') as HTMLElement;
  mic.onclick = async () => {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); mic.textContent = '✓ ' + T.allowed; mic.disabled = true; msg.textContent = ''; }
    catch { msg.textContent = T.denied; }
  };
  paint();
}
export function onboardingSeen() { try { return localStorage.getItem('onb1') === '1'; } catch { return true; } }
