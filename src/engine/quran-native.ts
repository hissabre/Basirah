/**
 * Moteur Coran natif (application Android) : même protocole que le worker WebAssembly (init / run → lp),
 * mais le modèle tourne dans ONNX Runtime Android sur plusieurs cœurs. Si le chargement natif échoue,
 * on bascule tout seul sur le worker WebAssembly (aucune perte de fonction).
 */
import type { WorkerLike } from './whisper.ts';

type NQ = { qAvailable(): boolean; qInit(): void; qRun(id: number, b64: string, T: number): void };
const NQ = (): NQ | null => (window as unknown as { BasirahQuran?: NQ }).BasirahQuran ?? null;
export const hasNativeQuran = () => { try { if (localStorage.getItem('qWasm') === '1') return false; return !!NQ()?.qAvailable(); } catch { return false; } }; // qWasm=1 : comparaison avec le WebAssembly (tests)

const waits = new Map<number, (o: Record<string, unknown>) => void>(); let qid = 0;
(window as unknown as { __qNat: (id: number, j: string) => void }).__qNat = (id, j) => { const f = waits.get(id); waits.delete(id); f?.(JSON.parse(j)); };
const call = (id: number, go: () => void) => new Promise<Record<string, unknown>>(res => { waits.set(id, res); go(); });

function b64f(a: Float32Array): string {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000) as unknown as number[]);
  return btoa(s);
}
function f64b(s: string): Float32Array { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new Float32Array(u.buffer); }

export function nativeQuranWorker(fallback: () => WorkerLike): WorkerLike {
  let fb: WorkerLike | null = null, cal: { scale: number } | null = null, offs = 0, blank = 0;
  const w: WorkerLike = { onmessage: null, postMessage: () => {}, terminate() { fb?.terminate?.(); } } as unknown as WorkerLike;
  const out = (data: unknown) => (w as unknown as { onmessage: ((e: { data: unknown }) => void) | null }).onmessage?.({ data });
  const run = async (x: Float32Array, T: number) => {
    const id = ++qid, r = await call(id, () => NQ()!.qRun(id, b64f(x), T));
    if (r.err) throw new Error(String(r.err));
    return { a: f64b(String(r.lp)), n: Number(r.n), V: Number(r.V), ms: Number(r.ms) };
  };
  const score = (o: { a: Float32Array; n: number; V: number }) => {
    let s = 0, c = 0;
    for (let k = 0; k < o.n; k++) { let m = -1e30, g = 0; for (let i = 0; i < o.V; i++) if (o.a[k * o.V + i] > m) { m = o.a[k * o.V + i]; g = i; } c += Math.exp(m); if (g !== blank && m > Math.log(0.7)) s++; }
    return s + 0.2 * c / Math.max(1, o.n);
  };
  const toFallback = (d: unknown, why: string) => {
    fb = fallback(); (fb as unknown as { onmessage: unknown }).onmessage = (e: { data: Record<string, unknown> }) => out(e.data.ready ? { ...e.data, lib: String(e.data.lib ?? '') + ' (natif indisponible : ' + why + ')' } : e.data);
    fb.postMessage(d);
  };
  (w as unknown as { postMessage: (d: Record<string, unknown>, tr?: unknown) => void }).postMessage = (d) => {
    if (fb) { fb.postMessage(d, (d.x ? [(d.x as Float32Array).buffer] : undefined) as never); return; }
    void (async () => {
      try {
        if (d.init) {
          const t0 = performance.now();
          let tok = ''; for (const u of d.tokens as string[]) { try { const r = await fetch(u); if (r.ok) { tok = await r.text(); break; } } catch { /* suivant */ } }
          if (!tok) throw new Error('liste des jetons introuvable');
          const lines = tok.split(/\r?\n/).filter(l => l.trim()), bl = lines.findIndex(l => /^<(blk|blank)>/.test(l));
          blank = bl >= 0 ? +lines[bl].trim().split(/\s+/).pop()! : 0;
          const r = await call(0, () => NQ()!.qInit());
          if (r.err) { toFallback(d, String(r.err)); return; }
          out({ ready: 1, tokens: tok, tokUrl: 'app', url: 'natif', lib: 'ONNX Runtime Android (natif)', threads: r.threads, io: { inputs: r.inputs, outputs: r.outputs, V: r.V, framesPerSec: r.framesPerSec }, warmMs: Math.round(Number(r.warmMs ?? performance.now() - t0)) });
          return;
        }
        if (d.run) {
          const t = performance.now(); let x = d.x as Float32Array, T = d.T as number;
          if (cal === null && d.voiced) { // même étalonnage d'échelle que le worker
            const x2 = new Float32Array(x.length); for (let i = 0; i < x.length; i++) x2[i] = x[i] + 20.7944;
            const a = await run(x, T), b = await run(x2, T), sa = score(a), sb = score(b);
            cal = { scale: sb > sa * 1.5 && sb > 3 ? 32768 : 1 }; offs = cal.scale === 1 ? 0 : 20.7944;
            out({ cal: { ...cal, s1: +sa.toFixed(2), s32768: +sb.toFixed(2) } });
          }
          if (offs) { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] + offs; x = y; }
          const pad = (d.pad as number) || 0;
          if (pad) { const y = new Float32Array((T + pad) * 80); y.set(x); y.fill(-15.9424, T * 80); x = y; T += pad; }
          const o = await run(x, T);
          out({ lp: o.a, n: o.n, V: o.V, t0: d.t0, t1: d.t1, pad, id: d.id, ms: performance.now() - t, nativeMs: o.ms });
        }
      } catch (e) { out({ err: String((e as Error)?.message || e), id: d.id }); }
    })();
  };
  return w;
}
