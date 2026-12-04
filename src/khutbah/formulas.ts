/**
 * Formules fixes des khutbahs (ouverture, ṣalawāt, transitions, clôture, invocations) avec traductions vérifiées.
 * Une phrase reconnue qui correspond (squelette de consonnes, ≤ 18 % de différence) reçoit sa traduction tout de suite,
 * sans traducteur automatique. Les versets du Coran sont traités à part (quran-spot.ts).
 */
import { skel } from './quran-spot.ts';

const F: [string, string, string][] = [
  // adhān et iqāma (le vendredi, l'appel précède la khutbah)
  ['الله أكبر الله أكبر', 'Allah is the Greatest, Allah is the Greatest.', 'Allah est le Plus Grand, Allah est le Plus Grand.'],
  ['أشهد أن لا إله إلا الله', 'I bear witness that there is no god but Allah.', 'J’atteste qu’il n’y a de divinité qu’Allah.'],
  ['أشهد أن محمدا رسول الله', 'I bear witness that Muhammad is the Messenger of Allah.', 'J’atteste que Muhammad est le Messager d’Allah.'],
  ['حي على الصلاة', 'Come to prayer.', 'Venez à la prière.'],
  ['حي على الفلاح', 'Come to success.', 'Venez à la réussite.'],
  ['الصلاة خير من النوم', 'Prayer is better than sleep.', 'La prière est meilleure que le sommeil.'],
  ['قد قامت الصلاة', 'The prayer is about to begin.', 'La prière est sur le point de commencer.'],
  ['لا إله إلا الله', 'There is no god but Allah.', 'Il n’y a de divinité qu’Allah.'],
  ['إن الحمد لله نحمده ونستعينه ونستغفره', 'Indeed, all praise is for Allah; we praise Him, seek His help and ask His forgiveness.', 'En vérité, la louange appartient à Allah ; nous Le louons, implorons Son aide et Lui demandons pardon.'],
  ['الحمد لله نحمده ونستعينه ونستغفره', 'All praise is for Allah; we praise Him, seek His help and ask His forgiveness.', 'Louange à Allah ; nous Le louons, implorons Son aide et Lui demandons pardon.'],
  ['ونعوذ بالله من شرور أنفسنا', 'And we seek refuge in Allah from the evils of our own souls', 'Et nous cherchons refuge auprès d’Allah contre le mal de nos âmes'],
  ['ومن سيئات أعمالنا', 'and from our evil deeds.', 'et contre nos mauvaises actions.'],
  ['ونعوذ بالله من شرور أنفسنا ومن سيئات أعمالنا', 'And we seek refuge in Allah from the evils of our own souls and from our evil deeds.', 'Et nous cherchons refuge auprès d’Allah contre le mal de nos âmes et contre nos mauvaises actions.'],
  ['من يهده الله فلا مضل له', 'Whomever Allah guides, none can lead astray,', 'Celui qu’Allah guide, nul ne peut l’égarer,'],
  ['ومن يضلل فلا هادي له', 'and whomever He leaves astray, none can guide.', 'et celui qu’Il égare, nul ne peut le guider.'],
  ['وأشهد أن لا إله إلا الله وحده لا شريك له', 'I bear witness that there is no god but Allah alone, without partner,', 'J’atteste qu’il n’y a de divinité qu’Allah, Seul, sans associé,'],
  ['وأشهد أن محمدا عبده ورسوله', 'and I bear witness that Muhammad is His servant and Messenger.', 'et j’atteste que Muhammad est Son serviteur et Son messager.'],
  ['وأشهد أن نبينا محمدا عبده ورسوله', 'and I bear witness that our Prophet Muhammad is His servant and Messenger.', 'et j’atteste que notre Prophète Muhammad est Son serviteur et Son messager.'],
  ['صلى الله عليه وسلم', 'peace and blessings of Allah be upon him', 'que la prière et la paix d’Allah soient sur lui'],
  ['صلى الله وسلم وبارك عليه', 'may Allah send prayers, peace and blessings upon him', 'qu’Allah prie sur lui, le salue et le bénisse'],
  ['وعلى آله وصحبه أجمعين', 'and upon his family and all his companions', 'ainsi que sur sa famille et tous ses compagnons'],
  ['وعلى آله وأصحابه', 'and upon his family and companions', 'ainsi que sur sa famille et ses compagnons'],
  ['ومن تبعهم بإحسان إلى يوم الدين', 'and those who follow them in goodness until the Day of Judgement.', 'et ceux qui les suivent dans le bien jusqu’au Jour du Jugement.'],
  ['وعلى من تبعهم بإحسان إلى يوم الدين', 'and upon those who follow them in goodness until the Day of Judgement.', 'et sur ceux qui les suivent dans le bien jusqu’au Jour du Jugement.'],
  ['أما بعد', 'To proceed:', 'Ensuite :'],
  ['أما بعد فيا أيها الناس', 'To proceed: O people,', 'Ensuite : ô gens,'],
  ['فيا أيها الناس', 'O people,', 'Ô gens,'],
  ['أيها الناس', 'O people,', 'Ô gens,'],
  ['أيها المسلمون', 'O Muslims,', 'Ô musulmans,'],
  ['أما بعد أيها المسلمون', 'To proceed: O Muslims,', 'Ensuite : ô musulmans,'],
  ['معاشر المسلمين', 'O assembly of Muslims,', 'Ô assemblée des musulmans,'],
  ['أيها المؤمنون', 'O believers,', 'Ô croyants,'],
  ['عباد الله', 'Servants of Allah,', 'Serviteurs d’Allah,'],
  ['أوصيكم ونفسي بتقوى الله', 'I advise you, and myself, to have taqwa (mindful fear) of Allah.', 'Je vous recommande, ainsi qu’à moi-même, la crainte d’Allah (taqwa).'],
  ['أوصيكم ونفسي بالتقوى', 'I advise you, and myself, to have taqwa (mindful fear of Allah).', 'Je vous recommande, ainsi qu’à moi-même, la taqwa (crainte d’Allah).'],
  ['فاتقوا الله عباد الله', 'So fear Allah, servants of Allah.', 'Craignez donc Allah, serviteurs d’Allah.'],
  ['اتقوا الله عباد الله', 'Fear Allah, servants of Allah.', 'Craignez Allah, serviteurs d’Allah.'],
  ['فإن أحسن الحديث كتاب الله', 'For the best speech is the Book of Allah,', 'Car la meilleure parole est le Livre d’Allah,'],
  ['وخير الهدي هدي محمد صلى الله عليه وسلم', 'and the best guidance is the guidance of Muhammad ﷺ.', 'et la meilleure voie est celle de Muhammad ﷺ.'],
  ['وشر الأمور محدثاتها', 'The worst of matters are those newly invented,', 'Les pires choses sont les innovations,'],
  ['وكل بدعة ضلالة', 'and every innovation is misguidance.', 'et toute innovation est égarement.'],
  ['وعليكم بالجماعة فإن يد الله مع الجماعة', 'Hold to the community, for the hand of Allah is with the community.', 'Tenez-vous à la communauté, car la main d’Allah est avec la communauté.'],
  ['أقول قولي هذا وأستغفر الله لي ولكم', 'I say these words of mine and ask Allah’s forgiveness for me and for you.', 'Je dis ces paroles et je demande pardon à Allah pour moi et pour vous.'],
  ['أقول ما تسمعون وأستغفر الله لي ولكم', 'I say what you hear and ask Allah’s forgiveness for me and for you.', 'Je dis ce que vous entendez et je demande pardon à Allah pour moi et pour vous.'],
  ['ولسائر المسلمين من كل ذنب', 'and for all the Muslims, from every sin.', 'et pour tous les musulmans, de tout péché.'],
  ['فاستغفروه إنه هو الغفور الرحيم', 'So ask Him for forgiveness; truly He is the Forgiving, the Merciful.', 'Demandez-Lui donc pardon : c’est Lui le Pardonneur, le Miséricordieux.'],
  ['فاستغفروه وتوبوا إليه إنه هو الغفور الرحيم', 'So ask Him for forgiveness and turn to Him in repentance; truly He is the Forgiving, the Merciful.', 'Demandez-Lui pardon et repentez-vous à Lui : c’est Lui le Pardonneur, le Miséricordieux.'],
  ['بارك الله لي ولكم في القرآن العظيم', 'May Allah bless me and you through the Mighty Qur’an,', 'Qu’Allah nous bénisse, vous et moi, par le Coran sublime,'],
  ['ونفعني وإياكم بما فيه من الآيات والذكر الحكيم', 'and benefit me and you by its verses and the wise Reminder.', 'et qu’Il nous fasse profiter, vous et moi, de ses versets et du sage Rappel.'],
  ['الحمد لله حمدا كثيرا طيبا مباركا فيه', 'All praise is for Allah, abundant, good and blessed praise.', 'Louange à Allah, une louange abondante, pure et bénie.'],
  ['الحمد لله', 'All praise is for Allah.', 'Louange à Allah.'],
  ['اللهم صل وسلم على عبدك ورسولك محمد', 'O Allah, send prayers and peace upon Your servant and Messenger Muhammad,', 'Ô Allah, prie sur Ton serviteur et messager Muhammad et salue-le,'],
  ['اللهم صل على محمد وعلى آل محمد', 'O Allah, send prayers upon Muhammad and upon the family of Muhammad,', 'Ô Allah, prie sur Muhammad et sur la famille de Muhammad,'],
  ['وارض اللهم عن الخلفاء الراشدين', 'and be pleased, O Allah, with the rightly guided caliphs,', 'et agrée, ô Allah, les califes bien guidés,'],
  ['اللهم أعز الإسلام والمسلمين', 'O Allah, grant might to Islam and the Muslims,', 'Ô Allah, donne la puissance à l’islam et aux musulmans,'],
  ['وأذل الشرك والمشركين', 'and humble polytheism and the polytheists,', 'et humilie l’associationnisme et les associateurs,'],
  ['ودمر أعداء الدين', 'and destroy the enemies of the religion.', 'et détruis les ennemis de la religion.'],
  ['اللهم آمنا في أوطاننا', 'O Allah, grant us security in our lands,', 'Ô Allah, accorde-nous la sécurité dans nos pays,'],
  ['وأصلح أئمتنا وولاة أمورنا', 'and set right our leaders and those in authority over us.', 'et améliore nos dirigeants et ceux qui détiennent l’autorité.'],
  ['اللهم وفق ولي أمرنا لما تحب وترضى', 'O Allah, guide our ruler to what You love and are pleased with.', 'Ô Allah, guide notre gouvernant vers ce que Tu aimes et agrées.'],
  ['اللهم اغفر للمسلمين والمسلمات', 'O Allah, forgive the Muslim men and women,', 'Ô Allah, pardonne aux musulmans et aux musulmanes,'],
  ['والمؤمنين والمؤمنات الأحياء منهم والأموات', 'the believing men and women, the living and the dead.', 'aux croyants et aux croyantes, aux vivants comme aux morts.'],
  ['فاذكروا الله العظيم الجليل يذكركم', 'Remember Allah, the Mighty, the Majestic, and He will remember you,', 'Souvenez-vous d’Allah, l’Immense, le Majestueux, Il se souviendra de vous,'],
  ['واشكروه على نعمه يزدكم', 'and thank Him for His blessings, He will give you more.', 'et remerciez-Le pour Ses bienfaits, Il vous les accroîtra.'],
  ['هذا وصلوا وسلموا على خير البرية', 'Send prayers and peace upon the best of creation,', 'Priez et appelez la paix sur la meilleure des créatures,'],
  ['وأزكى البشرية', 'the purest of humanity,', 'le plus pur des humains,'],
];

const IDX = F.map(([ar, en, fr]) => ({ k: skel(ar), en, fr }));

function lev(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); cur.push(v); if (v < best) best = v; }
    if (best > max) return max + 1; prev = cur;
  }
  return prev[b.length];
}

/** Traduction vérifiée d'une phrase entière qui est une formule connue ; null sinon. */
export function formula(ar: string, lang: string): string | null {
  if (lang !== 'en' && lang !== 'fr') return null;
  const k = skel(ar); if (k.length < 4) return null;
  let best: { d: number; t: string } | null = null;
  for (const f of IDX) {
    const max = Math.floor(Math.max(k.length, f.k.length) * 0.18);
    const d = lev(k, f.k, max);
    if (d <= max && (!best || d < best.d)) best = { d, t: lang === 'fr' ? f.fr : f.en };
  }
  return best ? best.t : null;
}

/** Découpe une phrase en morceaux : formules connues (traduction vérifiée) et reste (à traduire). */
export function formulaSplit(words: string[], lang: string): { words: string[]; tr: string | null }[] {
  const out: { words: string[]; tr: string | null }[] = []; let rest: string[] = [];
  for (let i = 0; i < words.length;) {
    let hit = 0, tr: string | null = null;
    for (let k = Math.min(12, words.length - i); k >= 2; k--) { const t = formula(words.slice(i, i + k).join(' '), lang); if (t) { hit = k; tr = t; break; } }
    if (hit) { if (rest.length) { out.push({ words: rest, tr: null }); rest = []; } out.push({ words: words.slice(i, i + hit), tr }); i += hit; }
    else { rest.push(words[i]); i++; }
  }
  if (rest.length) out.push({ words: rest, tr: null });
  return out;
}
