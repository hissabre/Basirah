/**
 * Moteur hors ligne « Khutbah » : reconnaissance de l'arabe libre (khutbah, cours, rappels) avec
 * NVIDIA FastConformer arabe (stt_ar_fastconformer_hybrid_large_pcd_v1.0, CC-BY-4.0, tête CTC, int8, ≈ 132 Mo).
 * - le fil principal découpe le flux en phrases sur les pauses (≤ 14 s) et demande des passes provisoires ;
 * - le worker calcule les caractéristiques exactement comme NeMo (préaccentuation 0,97, TFD 512, fenêtre de Hann 400,
 *   80 bandes mel « slaney » fournies avec le modèle, log(x + 2^-24), normalisation par bande), lance le modèle
 *   (ONNX Runtime Web) et décode (CTC glouton, sous-mots SentencePiece).
 * Validé contre NeMo : tools/khutbah/fc_ref.py (même extrait de khutbah, mêmes caractéristiques et transcription).
 */
import type { WorkerLike } from './whisper.ts';

export const KHUTBAH_WORKER_SRC = String.raw`
const ORTV='1.27.0', CDN=['https://cdn.jsdelivr.net/npm/onnxruntime-web@'+ORTV+'/dist/'];
let RT=null,S=null,VOC=null,BLANK=0,FB=null,NM=80,WIN=null,inX,inL,outLP;
const post=(m,t)=>self.postMessage(m,t||[]);
function loadOrt(bases){const er=[];for(const b of (bases&&bases.length?bases:CDN))for(const f of['ort.wasm.min.js','ort.min.js']){try{importScripts(b+f);if(self.ort){RT=self.ort;RT.env.wasm.wasmPaths=b;return b+f}}catch(e){er.push(new URL(b).host+'/'+f+' : '+(e&&e.message||e))}}throw new Error('ONNX Runtime inaccessible ('+er.join(' ; ')+')')}
const tmo=(p,ms)=>Promise.race([p,new Promise((_,j)=>setTimeout(()=>j(new Error('délai')),ms))]);
async function bytes(url,label,into,at){
  const local=/^(https:\/\/appassets\.androidplatform\.net|http:\/\/localhost|file:)/.test(url)||new URL(url).origin===self.location.origin;
  let c=null;try{if(self.caches&&!local){c=await tmo(caches.open('basirah-models-v1'),3000);const hit=await tmo(c.match(url),3000);if(hit){post({prog:{label,pct:100,cached:true}});const u=new Uint8Array(await hit.arrayBuffer());if(into){into.set(u,at);return u.length}return u}}}catch(e){c=null}
  const r=await fetch(url);if(!r.ok)throw new Error(url.split('/').slice(-2).join('/')+' : HTTP '+r.status);
  const tot=+(r.headers.get('content-length')||0),rd=r.body&&r.body.getReader?r.body.getReader():null;let buf;
  if(into&&!c){ // écriture directe dans le tampon final : aucune copie intermédiaire
    let n=0,last=0;if(rd){for(;;){const{done,value}=await rd.read();if(done)break;into.set(value,at+n);n+=value.length;if(tot&&n-last>tot/20){last=n;post({prog:{label,pct:Math.round(100*n/tot)}})}}}
    else{const u=new Uint8Array(await r.arrayBuffer());into.set(u,at);n=u.length}return n}
  if(rd){const parts=[];let n=0,last=0;for(;;){const{done,value}=await rd.read();if(done)break;parts.push(value);n+=value.length;if(tot&&n-last>tot/40){last=n;post({prog:{label,pct:Math.round(100*n/tot)}})}}buf=new Uint8Array(n);let o=0;for(const p of parts){buf.set(p,o);o+=p.length}}
  else buf=new Uint8Array(await r.arrayBuffer());
  try{if(c)await tmo(c.put(url,new Response(buf,{headers:{'content-type':'application/octet-stream'}})),8000)}catch(e){}
  if(into){into.set(buf,at);return buf.length}
  return buf}
// modèle découpé : manifest {parts:[...], size} ; parties binaires brutes
async function modelBytes(u){
  if(!/\.json$/.test(u))return bytes(u,'modèle Khutbah');
  const m=JSON.parse(new TextDecoder().decode(await bytes(u,'modèle Khutbah'))),base=u.replace(/[^/]*$/,'');
  const out=new Uint8Array(m.size);let n=0;
  for(let i=0;i<m.parts.length;i++)n+=await bytes(base+m.parts[i],'modèle Khutbah '+(i+1)+'/'+m.parts.length,out,n);
  if(n!==m.size)throw new Error('modèle incomplet ('+n+' / '+m.size+' octets)');
  return out}
// ---- TFD réelle 512 points (radix 2) ----
const N=512,HALF=257,HOP=160,WL=400;let COS=null,SIN=null,REV=null;
function fftInit(){COS=new Float32Array(N/2);SIN=new Float32Array(N/2);for(let i=0;i<N/2;i++){COS[i]=Math.cos(2*Math.PI*i/N);SIN[i]=-Math.sin(2*Math.PI*i/N)}
  REV=new Uint32Array(N);for(let i=0,b=Math.log2(N);i<N;i++){let r=0;for(let k=0;k<b;k++)r|=((i>>k)&1)<<(b-1-k);REV[i]=r}}
function fft(re,im){for(let i=0;i<N;i++){const j=REV[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
  for(let s=2;s<=N;s<<=1){const h=s>>1,st=N/s;for(let i=0;i<N;i+=s)for(let k=0;k<h;k++){const c=COS[k*st],sn=SIN[k*st],a=i+k,b=a+h,tr=re[b]*c-im[b]*sn,ti=re[b]*sn+im[b]*c;re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti}}}
// caractéristiques NeMo -> Float32Array [NM][T] (ordre canal, temps)
function features(x){
  const L=x.length,T=Math.floor(L/HOP)+1,pad=N/2,y=new Float32Array(L);
  y[0]=x[0];for(let i=1;i<L;i++)y[i]=x[i]-0.97*x[i-1];
  const out=new Float32Array(NM*T),re=new Float32Array(N),im=new Float32Array(N),pw=new Float32Array(HALF),off=(N-WL)>>1;
  for(let t=0;t<T;t++){const s0=t*HOP-pad;
    for(let i=0;i<N;i++){const k=s0+i,w=(i>=off&&i<off+WL)?WIN[i-off]:0;re[i]=(k>=0&&k<L)?y[k]*w:0;im[i]=0}
    fft(re,im);for(let f=0;f<HALF;f++)pw[f]=re[f]*re[f]+im[f]*im[f];
    for(let m=0;m<NM;m++){let s=0;const r=FB[m];for(let f=r.a;f<r.b;f++)s+=r.w[f-r.a]*pw[f];out[m*T+t]=Math.log(s+5.960464477539063e-8)}}
  for(let m=0;m<NM;m++){let mu=0;for(let t=0;t<T;t++)mu+=out[m*T+t];mu/=T;let v=0;for(let t=0;t<T;t++){const d=out[m*T+t]-mu;v+=d*d}const sd=Math.sqrt(v/Math.max(1,T-1))+1e-5;for(let t=0;t<T;t++)out[m*T+t]=(out[m*T+t]-mu)/sd}
  return{f:out,T}}
function decode(lp,n,V){let prev=-1,s='';for(let k=0;k<n;k++){let m=-1e30,g=0;const o=k*V;for(let i=0;i<V;i++)if(lp[o+i]>m){m=lp[o+i];g=i}
  if(g!==prev&&g!==BLANK){const p=VOC[g];if(p&&p!=='<unk>')s+=p}prev=g}
  return s.replace(/▁/g,' ').replace(/\s+/g,' ').trim()}
self.onmessage=async e=>{const d=e.data;try{
 if(d.init){
  const lib=loadOrt(d.ort);RT.env.wasm.numThreads=self.crossOriginIsolated?Math.max(1,Math.min(4,(navigator.hardwareConcurrency||2)-1)):1;
  let cfg=null,er=[];for(const u of d.config){try{cfg=JSON.parse(new TextDecoder().decode(await bytes(u,'configuration')));break}catch(x){er.push(String(x&&x.message||x))}}
  if(!cfg)throw new Error('configuration du modèle introuvable : '+er.join(' ; '));
  VOC=cfg.vocab;BLANK=cfg.blank;NM=cfg.fb.length;WIN=Float32Array.from(cfg.window);
  FB=cfg.fb.map(r=>{let a=0,b=r.length;while(a<b&&!r[a])a++;while(b>a&&!r[b-1])b--;return{a,b,w:Float32Array.from(r.slice(a,b))}});fftInit();
  let url='';er=[];for(const u of d.models){try{const b=await modelBytes(u);post({prog:{label:'préparation du modèle',pct:100}});S=await RT.InferenceSession.create(b,Object.assign({executionProviders:['wasm'],graphOptimizationLevel:'all',enableCpuMemArena:false,enableMemPattern:false},d.opt||{}));url=u;break}catch(x){er.push(u.split('/').slice(-2).join('/')+' : '+String(x&&x.message||x))}}
  if(!S)throw new Error('modèle Khutbah impossible à charger : '+er.join(' ; '));
  inX=S.inputNames.find(n=>!/len/i.test(n));inL=S.inputNames.find(n=>/len/i.test(n));outLP=S.outputNames[0];
  const t0=performance.now();await go(new Float32Array(16000));
  post({ready:1,url,lib,threads:RT.env.wasm.numThreads,warmMs:Math.round(performance.now()-t0)});return}
 if(d.pcm){const t=performance.now();const r=await go(d.pcm);post({id:d.id,final:d.final,text:r.text,ms:performance.now()-t,sec:d.pcm.length/16000,t0:d.t0,t1:d.t1});return}
 if(d.feat){const r=features(d.feat);post({feat:r.f,T:r.T},[r.f.buffer]);return}
}catch(err){post({err:String(err&&err.message||err),id:d&&d.id})}};
async function go(pcm){const {f,T}=features(pcm);const feeds={};feeds[inX]=new RT.Tensor('float32',f,[1,NM,T]);
  if(inL)feeds[inL]=new RT.Tensor('int64',BigInt64Array.from([BigInt(T)]),[1]);
  const r=await S.run(feeds),lp=r[outLP];return{text:decode(lp.data,lp.dims[1],lp.dims[2])}}
`;

export interface KhutbahEvents {
  partial?: (text: string) => void;
  final?: (text: string, t0: number, t1: number) => void;
  state?: (s: string, why: string) => void;
  progress?: (label: string, pct: number) => void;
}
export interface KhutbahOptions { spawn: () => WorkerLike; models: string[]; config: string[]; ort?: string[]; opt?: Record<string, unknown> }

/** Découpe en phrases sur les pauses + passes provisoires ; une seule passe à la fois dans le worker. */
export class KhutbahAsr {
  private w: WorkerLike | null = null; ready = false; info: Record<string, unknown> = {};
  private seg: Float32Array[] = []; private segLen = 0; private segT0 = 0; private t = 0;
  private sil = 0; private voiced = 0; private floor = 0.004; private busy = false; private lastPartial = 0;
  private queue: { pcm: Float32Array; final: boolean; t0: number; t1: number }[] = []; private id = 0; private loading: Promise<void> | null = null;
  lastMs = 0; rtf = 0;
  constructor(private o: KhutbahOptions, private ev: KhutbahEvents = {}) {}

  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.ev.state?.('loading', 'chargement du modèle Khutbah (≈ 132 Mo, une seule fois ; ensuite hors ligne)…');
    this.loading = new Promise<void>((res, rej) => {
      const w = this.w = this.o.spawn();
      w.onmessage = e => {
        const d = e.data as Record<string, unknown>;
        if (d.prog) { const p = d.prog as { label: string; pct: number }; this.ev.progress?.(p.label, p.pct); return; }
        if (d.ready) { this.ready = true; this.info = d; this.ev.state?.('ready', 'modèle Khutbah prêt (hors ligne)'); res(); return; }
        if (d.err && !this.ready) { this.loading = null; rej(new Error(String(d.err))); return; }
        if (d.err) { this.busy = false; this.ev.state?.('error', String(d.err)); this.next(); return; }
        if (typeof d.text === 'string') {
          this.busy = false; this.lastMs = d.ms as number; this.rtf = (d.ms as number) / 1000 / Math.max(0.1, d.sec as number);
          if (d.final) { if (d.text) this.ev.final?.(d.text as string, d.t0 as number, d.t1 as number); }
          else if (d.text) this.ev.partial?.(d.text as string);
          this.next();
        }
      };
      w.postMessage({ init: 1, models: this.o.models, config: this.o.config, ort: this.o.ort, opt: this.o.opt });
    });
    return this.loading;
  }

  /** Audio 16 kHz du micro. */
  push(pcm: Float32Array) {
    if (!this.ready) return;
    // détection de voix par trames de 20 ms, seuil adaptatif au bruit de fond
    for (let i = 0; i < pcm.length; i += 320) {
      const fr = pcm.subarray(i, Math.min(pcm.length, i + 320)); let e = 0; for (let k = 0; k < fr.length; k++) e += fr[k] * fr[k];
      const rms = Math.sqrt(e / Math.max(1, fr.length));
      const isV = rms > Math.max(0.006, this.floor * 2.5);
      this.floor = isV ? this.floor * 0.9995 + rms * 0.0005 : this.floor * 0.97 + rms * 0.03;
      if (isV) { this.voiced += fr.length; this.sil = 0; } else this.sil += fr.length;
    }
    if (!this.segLen && this.sil > 8000) { this.t += pcm.length / 16000; return; } // silence hors phrase : ignoré
    if (!this.segLen) this.segT0 = this.t;
    this.seg.push(pcm); this.segLen += pcm.length; this.t += pcm.length / 16000;
    const sec = this.segLen / 16000;
    if ((this.sil >= 7200 && sec >= 1.0 && this.voiced > 6400) || sec >= 9) this.cut();          // pause ≥ 0,45 s, ou 9 s max
    else if (this.sil >= 16000 && this.voiced <= 8000) { this.seg = []; this.segLen = 0; this.voiced = 0; } // bruit bref, pas de parole
    else if (sec - this.lastPartial >= 1.2 && !this.busy && this.voiced > 6400) { this.lastPartial = sec; this.send(this.join(), false, this.segT0, this.t); }
  }
  private join() { const a = new Float32Array(this.segLen); let o = 0; for (const s of this.seg) { a.set(s, o); o += s.length; } return a; }
  private cut() {
    let a = this.join(); let keep: Float32Array | null = null;
    if (this.segLen / 16000 >= 9 && this.sil < 4800) { // coupe forcée : au point le plus calme des 3 dernières secondes, le reste repart dans la phrase suivante
      let best = a.length, bestE = 1e9;
      for (let i = Math.max(0, a.length - 32000); i < a.length - 3200; i += 320) { let e = 0; for (let k = 0; k < 320; k++) e += a[i + k] * a[i + k]; if (e < bestE) { bestE = e; best = i; } }
      keep = a.slice(best); a = a.slice(0, best);
    }
    const t1 = this.segT0 + a.length / 16000;
    // silence de fin retiré (0,15 s gardés) : sur un silence, le modèle invente des références de versets (« آل عمران مئة … »)
    const tail = keep ? 0 : Math.max(0, Math.min(this.sil, a.length) - 2400);
    this.send(tail ? a.slice(0, a.length - tail) : a, true, this.segT0, t1);
    this.seg = keep ? [keep] : []; this.segLen = keep ? keep.length : 0; this.segT0 = t1; this.voiced = keep ? keep.length : 0; this.lastPartial = 0;
  }
  /** Fin d'écoute : la phrase en cours est envoyée. */
  flush() { if (this.segLen > 8000 && this.voiced > 4000) this.cut(); this.seg = []; this.segLen = 0; this.voiced = 0; }
  private send(pcm: Float32Array, final: boolean, t0: number, t1: number) {
    if (!final) { if (this.busy || this.queue.length) return; } else this.queue = this.queue.filter(q => q.final);
    this.queue.push({ pcm, final, t0, t1 }); this.next();
  }
  private next() {
    if (this.busy || !this.w) return; const q = this.queue.shift(); if (!q) return;
    this.busy = true; this.w.postMessage({ pcm: q.pcm, final: q.final, id: ++this.id, t0: q.t0, t1: q.t1 }, [q.pcm.buffer]);
  }
  /** Pour les tests : caractéristiques seules. */
  features(pcm: Float32Array): Promise<{ feat: Float32Array; T: number }> {
    return new Promise(res => { const w = this.w!; const prev = w.onmessage; w.onmessage = e => { const d = e.data as { feat?: Float32Array; T: number }; if (d.feat) { w.onmessage = prev; res({ feat: d.feat, T: d.T }); } else prev?.(e); }; w.postMessage({ feat: pcm }); });
  }
  reset() { this.seg = []; this.segLen = 0; this.voiced = 0; this.sil = 0; this.queue = []; this.lastPartial = 0; }
}
