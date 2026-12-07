// ═══ Liaison lunettes ⇄ téléphone (Bluetooth, sans internet) ═══
// Les lunettes écoutent avec leur propre micro ; le téléphone traduit les khutbahs pour elles, envoie les réglages et sert de télécommande.
type BL = { linkState(): string; linkDevices(): string; linkStart(addr: string): void; linkStop(): void; linkSend(j: string): boolean };
export type LinkState = { role: 'glasses' | 'phone'; state: string; peer: string; err: string; bt: string; perm: boolean };
export type Msg = { t: string; [k: string]: unknown };
const W = window as unknown as { BasirahLink?: BL; __linkState?: (j: string) => void; __linkMsg?: (j: string) => void };
export const hasLink = () => !!W.BasirahLink;
let st: LinkState | null = null;
const subs = new Set<(s: LinkState) => void>(), handlers = new Map<string, ((m: Msg) => void)[]>();
export function linkState(): LinkState | null {
  if (!st && W.BasirahLink) { try { st = JSON.parse(W.BasirahLink.linkState()) as LinkState; } catch { /* */ } }
  return st;
}
export const linkUp = () => linkState()?.state === 'connected';
export const onLinkState = (f: (s: LinkState) => void) => { subs.add(f); };
export const onMsg = (t: string, f: (m: Msg) => void) => { handlers.set(t, [...(handlers.get(t) ?? []), f]); };
export const send = (m: Msg) => { try { return !!W.BasirahLink?.linkSend(JSON.stringify(m)); } catch { return false; } };
W.__linkState = j => { try { st = JSON.parse(j) as LinkState; } catch { return; } subs.forEach(f => f(st!)); };
W.__linkMsg = j => { let m: Msg; try { m = JSON.parse(j) as Msg; } catch { return; } (handlers.get(m.t) ?? []).forEach(f => { try { f(m); } catch (e) { console.warn('liaison', e); } }); };
export function startLink(addr = '') { W.BasirahLink?.linkStart(addr); }
export function stopLink() { W.BasirahLink?.linkStop(); }
export function devices(): { name: string; addr: string }[] { try { return JSON.parse(W.BasirahLink?.linkDevices() ?? '[]'); } catch { return []; } }

/** Les lunettes demandent une traduction au téléphone (qui a le traducteur hors ligne). */
const waits = new Map<number, (m: Msg) => void>(); let rid = 0;
onMsg('trd', m => { const f = waits.get(m.id as number); waits.delete(m.id as number); f?.(m); });
export function remoteTranslate(ar: string, lang: string): Promise<{ text: string; via: string; unsure?: string }> {
  return new Promise((res, rej) => {
    const id = ++rid;
    const tm = setTimeout(() => { waits.delete(id); rej(new Error('le téléphone ne répond pas')); }, 25000);
    waits.set(id, m => { clearTimeout(tm); if (m.err) rej(new Error(String(m.err))); else res({ text: String(m.text ?? ''), via: String(m.via ?? 'téléphone'), unsure: m.unsure ? String(m.unsure) : undefined }); });
    if (!send({ t: 'tr', id, ar, lang })) { clearTimeout(tm); waits.delete(id); rej(new Error('téléphone non connecté')); }
  });
}
export function stateText(s: LinkState | null): string {
  if (!s) return 'Indisponible ici';
  if (s.bt === 'none') return 'Pas de Bluetooth';
  if (s.bt === 'off') return 'Bluetooth désactivé';
  if (!s.perm) return 'Autorisation Bluetooth à accepter';
  if (s.state === 'connected') return 'Connecté · ' + s.peer;
  if (s.state === 'waiting') return 'En attente du téléphone';
  if (s.state === 'connecting') return 'Connexion à ' + s.peer + '…';
  if (s.state === 'retry') return 'Nouvel essai… ' + (s.peer || '');
  return s.err ? '⚠ ' + s.err : 'Non connecté';
}
