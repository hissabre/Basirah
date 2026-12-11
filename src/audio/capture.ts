/**
 * Capture audio persistante (navigateur). NON TESTÉE de bout en bout dans l'environnement de développement actuel
 * (pas de micro réel) : voir docs/TESTS.md pour le protocole de test de 30 min à exécuter sur appareil.
 *
 * - Une seule demande de permission, un seul MediaStream, un seul AudioContext, tant que `stop()` n'est pas appelé.
 * - AudioWorklet (pas de ScriptProcessorNode) ; rééchantillonnage à 16 kHz dans le worklet si le contexte ne le permet pas.
 * - Les moteurs de reconnaissance ne touchent jamais au micro : ils reçoivent les blocs via `onChunk`.
 */
import { RingBuffer } from './ringbuffer.ts';

/**
 * Conversion du micro vers 16 kHz — UNE seule implémentation, écrite en JavaScript simple (Chrome 61+) car elle tourne
 * à la fois dans l'AudioWorklet (fil audio) et sur le fil principal (repli ScriptProcessorNode, WebView 66 / INMO).
 *  1. filtre anti-repliement (sinc fenêtré de Blackman, 31 coefficients, coupure 7,2 kHz) : sans lui, tout ce qui
 *     dépasse 8 kHz se replie dans la bande de la voix ;
 *  2. interpolation linéaire continue d'un bloc à l'autre : le dernier échantillon du bloc précédent est gardé, la
 *     position fractionnaire aussi. (L'ancienne version interpolait mal au bord de chaque bloc : à 44,1 kHz, un défaut
 *     tous les 128 échantillons, soit ~345 fois par seconde.) Le résultat ne dépend donc pas de la taille des blocs ;
 *  3. sortie en blocs d'exactement 1600 échantillons (0,1 s), avec niveau RMS et crête du son d'origine.
 */
export const DOWNSAMPLER_SRC = `class Downsampler {
  constructor(sampleRate) {
    this.ratio = sampleRate / 16000; this.acc = []; this.pos = 0; this.last = 0; this.sumsq = 0; this.peak = 0; this.cnt = 0;
    var M = 31, fc = 7200 / sampleRate, s = 0; this.h = new Float32Array(M);
    for (var i = 0; i < M; i++) { var k = i - (M - 1) / 2, w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (M - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (M - 1));
      this.h[i] = (k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k)) * w; s += this.h[i]; }
    for (var j = 0; j < M; j++) this.h[j] /= s;
    this.hist = new Float32Array(M - 1); this.lp = this.ratio > 1.01;
  }
  push(input) {
    var x = input, out = [], i;
    for (i = 0; i < x.length; i++) { var v = x[i]; this.sumsq += v * v; var a = Math.abs(v); if (a > this.peak) this.peak = a; this.cnt++; }
    if (!x.length) return out;
    if (this.lp) { var M = this.h.length, b = new Float32Array(M - 1 + x.length); b.set(this.hist); b.set(x, M - 1); var y = new Float32Array(x.length);
      for (i = 0; i < x.length; i++) { var s = 0; for (var k = 0; k < M; k++) s += this.h[k] * b[i + k]; y[i] = s; } this.hist = b.slice(x.length); x = y; }
    // z[0] = dernier échantillon du bloc précédent : les positions entre deux blocs sont interpolées correctement
    var z = new Float32Array(x.length + 1); z[0] = this.last; z.set(x, 1);
    var p = this.pos + 1;
    while (p < z.length - 1) { var n = Math.floor(p), f = p - n; this.acc.push(z[n] * (1 - f) + z[n + 1] * f); p += this.ratio; }
    this.pos = p - 1 - x.length; this.last = x[x.length - 1];
    while (this.acc.length >= 1600) { out.push({ pcm: Float32Array.from(this.acc.splice(0, 1600)), rms: Math.sqrt(this.sumsq / Math.max(1, this.cnt)), peak: this.peak }); this.sumsq = 0; this.peak = 0; this.cnt = 0; }
    return out;
  }
}`;

const WORKLET = DOWNSAMPLER_SRC + `
class Cap extends AudioWorkletProcessor {
  constructor(o) { super(); this.ds = new Downsampler(sampleRate); }
  process(inp) {
    var x = inp[0] && inp[0][0]; if (!x) return true;
    var o = this.ds.push(x); for (var i = 0; i < o.length; i++) this.port.postMessage(o[i], [o[i].pcm.buffer]);
    return true;
  }
}
registerProcessor('basirah-capture', Cap);`;

export interface DownsamplerLike { push(input: Float32Array): { pcm: Float32Array; rms: number; peak: number }[] }
/** La même classe sur le fil principal (repli) et dans les tests. */
export const Downsampler = new Function(DOWNSAMPLER_SRC + '; return Downsampler;')() as new (sampleRate: number) => DownsamplerLike;

export type CaptureStatus = 'stopped' | 'requesting' | 'running' | 'suspended' | 'interrupted';
export interface CaptureStats { track: { label: string; muted: boolean; enabled: boolean; readyState: string; settings: string } | null; maxPeak: number; status: CaptureStatus; rms: number; peak: number; silentMs: number; buffered: number; dropped: number; permissionRequests: number; streams: number; sampleRate: number | null }
export interface CaptureEvents { onChunk?: (pcm: Float32Array, audioStart: number) => void; onStatus?: (s: CaptureStatus, reason: string) => void }

export class AudioCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private ring = new RingBuffer(16000 * 30); // 30 s max
  private t = 0; private status: CaptureStatus = 'stopped';
  private rms = 0; private peak = 0; private lastVoice = 0;
  permissionRequests = 0; streamsOpened = 0;
  silenceRms = 0.0015; deviceId: string | null = null; private maxPeak = 0;
  constructor(private readonly ev: CaptureEvents = {}) {}

  private set(s: CaptureStatus, why: string) { if (s !== this.status) { this.status = s; this.ev.onStatus?.(s, why); } }

  async start(): Promise<void> {
    if (this.status === 'running' || this.status === 'requesting') return; // jamais de second flux
    this.set('requesting', 'demande du micro');
    this.permissionRequests++;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(this.deviceId ? { deviceId: { exact: this.deviceId } } : {}) } });
    } catch (e) { this.set('stopped', 'micro refusé ou indisponible : ' + (e as Error).name); throw e; }
    this.streamsOpened++;
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    if (!this.ctx.audioWorklet) { this.src = this.ctx.createMediaStreamSource(this.stream); this.useScriptProcessor(); this.afterStart(); return; }
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await this.ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
    // Le nœud a une sortie reliée à un gain nul → haut-parleur : les anciens Chrome/WebView (ex. WebView 66 de l'INMO Air 2)
    // ne font tourner un AudioWorklet que s'il est relié à la destination ; sans cela le micro est « ouvert » mais muet.
    this.node = new AudioWorkletNode(this.ctx, 'basirah-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    this.node.port.onmessage = e => { const d = e.data as { pcm: Float32Array; rms: number; peak: number }; this.feed(d.pcm, d.rms, d.peak); };
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.mute = this.ctx.createGain(); this.mute.gain.value = 0; this.mute.connect(this.ctx.destination);
    this.src.connect(this.node); this.node.connect(this.mute);
    try { if (this.ctx.state !== 'running') await this.ctx.resume(); } catch { /* signalé par onstatechange */ }
    // Filet de sécurité : si aucun bloc n'arrive en 1,5 s, on bascule sur ScriptProcessorNode (pris en charge partout).
    this.gotChunk = false;
    this.fbTimer = setTimeout(() => { if (!this.gotChunk && this.ctx && this.stream) this.useScriptProcessor(); }, 1500);
    this.afterStart();
  }
  private afterStart(): void {
    if (!this.stream || !this.ctx) return;
    this.lastVoice = performance.now();
    // interruptions : micro débranché / repris par une autre application
    this.stream.getAudioTracks().forEach(tr => {
      tr.onended = () => this.set('interrupted', 'piste micro terminée (débranché ou pris par une autre application)');
      tr.onmute = () => this.set('interrupted', 'micro coupé par le système');
      tr.onunmute = () => { if (this.status === 'interrupted') this.set('running', 'micro rétabli'); };
    });
    const ctx = this.ctx;
    ctx.onstatechange = () => { if (ctx.state === 'suspended') this.set('suspended', 'contexte audio suspendu'); else if (ctx.state === 'running') this.set('running', 'contexte audio actif'); };
    document.addEventListener('visibilitychange', this.vis);
    this.set('running', 'capture démarrée');
  }
  private src: MediaStreamAudioSourceNode | null = null; private mute: GainNode | null = null;
  private sp: ScriptProcessorNode | null = null; private ds: DownsamplerLike | null = null;
  private gotChunk = false; private fbTimer: ReturnType<typeof setTimeout> | null = null;
  /** Mode de capture effectif (pour le diagnostic). */
  mode: 'worklet' | 'script' | null = null;
  private feed(pcm: Float32Array, rms: number, peak: number): void {
    if (!this.gotChunk) { this.gotChunk = true; if (!this.mode) this.mode = 'worklet'; }
    this.rms = rms; this.peak = peak; if (peak > this.maxPeak) this.maxPeak = peak; if (rms > this.silenceRms) this.lastVoice = performance.now();
    const start = this.t; this.t += pcm.length / 16000;
    this.ring.write(pcm); this.ev.onChunk?.(pcm, start);
  }
  /** Capture de repli sur le fil principal (ScriptProcessorNode), même traitement que le worklet. */
  private useScriptProcessor(): void {
    if (!this.ctx || !this.src) return;
    try { this.node?.disconnect(); } catch { /* */ }
    try { this.src.disconnect(); } catch { /* */ }
    this.node = null; this.mode = 'script';
    this.ds = new Downsampler(this.ctx.sampleRate);
    const sp = this.ctx.createScriptProcessor(4096, 1, 1); this.sp = sp;
    sp.onaudioprocess = ev => { const out = this.ds?.push(ev.inputBuffer.getChannelData(0)); if (out) out.forEach(o => this.feed(o.pcm, o.rms, o.peak)); };
    if (!this.mute) { this.mute = this.ctx.createGain(); this.mute.gain.value = 0; this.mute.connect(this.ctx.destination); }
    this.src.connect(sp); sp.connect(this.mute);
    void this.ctx.resume().catch(() => { /* */ });
  }
  /** Reprise après veille / onglet masqué : on réutilise le MÊME flux quand c'est possible, sans nouvelle permission. */
  private vis = async () => {
    if (document.visibilityState !== 'visible' || !this.ctx) return;
    try { if (this.ctx.state === 'suspended') await this.ctx.resume(); } catch { /* reste suspended, signalé */ }
    const live = this.stream?.getAudioTracks().some(t => t.readyState === 'live');
    if (!live) this.set('interrupted', 'flux micro perdu pendant la mise en veille — relancer');
  };
  /** Lecture bornée du tampon (le moteur tire à son rythme ; en cas de retard, les plus anciens sont abandonnés et comptés). */
  pull(maxSamples: number): Float32Array { return this.ring.read(maxSamples); }
  stats(): CaptureStats {
    const tr = this.stream?.getAudioTracks()[0]; const track = tr ? { label: tr.label, muted: tr.muted, enabled: tr.enabled, readyState: tr.readyState, settings: JSON.stringify(tr.getSettings()) } : null;
    return { track, maxPeak: this.maxPeak, status: this.status, rms: this.rms, peak: this.peak, silentMs: this.status === 'running' ? performance.now() - this.lastVoice : 0,
      buffered: this.ring.size, dropped: this.ring.dropped, permissionRequests: this.permissionRequests, streams: this.streamsOpened, sampleRate: this.ctx?.sampleRate ?? null };
  }
  async stop(): Promise<void> {
    document.removeEventListener('visibilitychange', this.vis);
    if (this.ctx) this.ctx.onstatechange = null;
    this.stream?.getAudioTracks().forEach(t => { t.onended = null; t.onmute = null; t.onunmute = null; });
    if (this.fbTimer) { clearTimeout(this.fbTimer); this.fbTimer = null; }
    if (this.sp) this.sp.onaudioprocess = null;
    for (const n of [this.node, this.sp, this.src, this.mute]) { try { n?.disconnect(); } catch { /* */ } }
    this.sp = null; this.src = null; this.mute = null; this.ds = null; this.mode = null;
    this.stream?.getTracks().forEach(t => t.stop());
    try { await this.ctx?.close(); } catch { /* déjà fermé */ }
    this.node = null; this.stream = null; this.ctx = null; this.ring.clear(); this.maxPeak = 0; this.set('stopped', 'arrêt demandé');
  }
}
