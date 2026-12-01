package app.basirah.glasses;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import java.nio.FloatBuffer;
import java.nio.LongBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Cœur du moteur Khutbah natif (Java pur, sans Android : testé sur serveur par tools/khutbah/JavaCoreTest).
 * NVIDIA FastConformer arabe (CTC, int8) via ONNX Runtime ; caractéristiques identiques à NeMo (même calcul que
 * src/engine/khutbah-asr.ts, validé contre NeMo) ; découpage à chaque pause ; décodage CTC glouton.
 */
public class KhutbahCore {
  public interface Listener { void partial(String text); void fin(String text, double t0, double t1, double procMs); }

  // ---------------- caractéristiques NeMo ----------------
  static final int N = 512, HALF = 257, HOP = 160, WL = 400;
  final float[][] fbW; final int[] fbA; final int nm; final float[] win; final String[] vocab; final int blank;
  private final float[] cosT = new float[N / 2], sinT = new float[N / 2]; private final int[] rev = new int[N];

  final OrtEnvironment env; final OrtSession sess; final String inX, inL;

  public KhutbahCore(String[] vocab, int blank, float[][] fb, float[] window, OrtEnvironment env, OrtSession sess) {
    this.vocab = vocab; this.blank = blank; this.win = window; this.nm = fb.length; this.env = env; this.sess = sess;
    fbW = new float[nm][]; fbA = new int[nm];
    for (int m = 0; m < nm; m++) { int a = 0, b = fb[m].length; while (a < b && fb[m][a] == 0) a++; while (b > a && fb[m][b - 1] == 0) b--; fbA[m] = a; fbW[m] = java.util.Arrays.copyOfRange(fb[m], a, b); }
    for (int i = 0; i < N / 2; i++) { cosT[i] = (float) Math.cos(2 * Math.PI * i / N); sinT[i] = (float) -Math.sin(2 * Math.PI * i / N); }
    int bits = 9; for (int i = 0; i < N; i++) { int r = 0; for (int k = 0; k < bits; k++) r |= ((i >> k) & 1) << (bits - 1 - k); rev[i] = r; }
    String x = null, l = null; for (String n : sess.getInputNames()) { if (n.toLowerCase().contains("len")) l = n; else x = n; } inX = x; inL = l;
  }

  private void fft(float[] re, float[] im) {
    for (int i = 0; i < N; i++) { int j = rev[i]; if (j > i) { float t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (int s = 2; s <= N; s <<= 1) { int h = s >> 1, st = N / s;
      for (int i = 0; i < N; i += s) for (int k = 0; k < h; k++) { float c = cosT[k * st], sn = sinT[k * st]; int a = i + k, b = a + h;
        float tr = re[b] * c - im[b] * sn, ti = re[b] * sn + im[b] * c; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; } }
  }

  /** [nm][T] à plat (ordre canal, temps), normalisé par bande. */
  public float[] features(float[] x, int[] tOut) {
    int L = x.length, T = L / HOP + 1, pad = N / 2, off = (N - WL) / 2; float[] y = new float[L];
    if (L > 0) y[0] = x[0]; for (int i = 1; i < L; i++) y[i] = x[i] - 0.97f * x[i - 1];
    float[] out = new float[nm * T], re = new float[N], im = new float[N], pw = new float[HALF];
    for (int t = 0; t < T; t++) { int s0 = t * HOP - pad;
      for (int i = 0; i < N; i++) { int k = s0 + i; float w = (i >= off && i < off + WL) ? win[i - off] : 0f; re[i] = (k >= 0 && k < L) ? y[k] * w : 0f; im[i] = 0f; }
      fft(re, im); for (int f = 0; f < HALF; f++) pw[f] = re[f] * re[f] + im[f] * im[f];
      for (int m = 0; m < nm; m++) { double s = 0; float[] w = fbW[m]; int a = fbA[m]; for (int f = 0; f < w.length; f++) s += w[f] * pw[a + f]; out[m * T + t] = (float) Math.log(s + 5.960464477539063e-8); } }
    for (int m = 0; m < nm; m++) { double mu = 0; for (int t = 0; t < T; t++) mu += out[m * T + t]; mu /= T; double v = 0;
      for (int t = 0; t < T; t++) { double d = out[m * T + t] - mu; v += d * d; } double sd = Math.sqrt(v / Math.max(1, T - 1)) + 1e-5;
      for (int t = 0; t < T; t++) out[m * T + t] = (float) ((out[m * T + t] - mu) / sd); }
    tOut[0] = T; return out;
  }

  public String recognize(float[] pcm) throws Exception {
    int[] T = new int[1]; float[] f = features(pcm, T);
    Map<String, OnnxTensor> in = new HashMap<>();
    try (OnnxTensor tx = OnnxTensor.createTensor(env, FloatBuffer.wrap(f), new long[]{1, nm, T[0]});
         OnnxTensor tl = inL != null ? OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{T[0]}), new long[]{1}) : null) {
      in.put(inX, tx); if (tl != null) in.put(inL, tl);
      try (OrtSession.Result r = sess.run(in)) {
        float[][][] lp = (float[][][]) r.get(0).getValue(); return decode(lp[0]);
      }
    }
  }
  String decode(float[][] lp) {
    StringBuilder sb = new StringBuilder(); int prev = -1;
    for (float[] row : lp) { int g = 0; float m = -1e30f; for (int i = 0; i < row.length; i++) if (row[i] > m) { m = row[i]; g = i; }
      if (g != prev && g != blank && g < vocab.length) { String p = vocab[g]; if (!"<unk>".equals(p)) sb.append(p); } prev = g; }
    return sb.toString().replace('▁', ' ').replaceAll("\\s+", " ").trim();
  }

  // ---------------- découpage à chaque pause ----------------
  /** Reçoit l'audio 16 kHz par blocs ; appelle Listener.fin à chaque pause (≥ minPauseMs), au plus maxSec par phrase,
   *  et Listener.partial toutes les ~partialSec pendant une phrase longue. Tout est synchrone : à appeler depuis un fil de travail. */
  public static class Segmenter {
    final KhutbahCore core; final Listener ls; public int minPauseMs = 450; public double maxSec = 9, partialSec = 1.5;
    private float[] buf = new float[16000 * 30]; private int len = 0, sil = 0, voiced = 0; private double t = 0, segT0 = 0, lastPartial = 0; private float floor = 0.004f;
    public Segmenter(KhutbahCore c, Listener l) { core = c; ls = l; }
    public void push(float[] pcm, int n) throws Exception {
      for (int i = 0; i < n; i += 320) { int e = Math.min(n, i + 320); double s = 0; for (int k = i; k < e; k++) s += pcm[k] * pcm[k];
        float rms = (float) Math.sqrt(s / Math.max(1, e - i)); boolean v = rms > Math.max(0.006f, floor * 2.5f);
        floor = v ? floor * 0.9995f + rms * 0.0005f : floor * 0.97f + rms * 0.03f; if (v) { voiced += e - i; sil = 0; } else sil += e - i; }
      if (len == 0 && sil > 8000) { t += n / 16000.0; return; }
      if (len == 0) segT0 = t;
      if (len + n > buf.length) buf = java.util.Arrays.copyOf(buf, (len + n) * 2);
      System.arraycopy(pcm, 0, buf, len, n); len += n; t += n / 16000.0; double sec = len / 16000.0;
      if ((sil >= minPauseMs * 16 && sec >= 1.0 && voiced > 6400) || sec >= maxSec) cut();
      else if (sil >= 16000 && voiced <= 8000) { len = 0; voiced = 0; }
      else if (sec - lastPartial >= partialSec && voiced > 6400 && sec >= 2.5) { lastPartial = sec; String p = core.recognize(java.util.Arrays.copyOf(buf, len)); if (!p.isEmpty()) ls.partial(p); }
    }
    private void cut() throws Exception {
      int end = len; int keepFrom = -1;
      if (len / 16000.0 >= maxSec && sil < 4800) { // coupe forcée au point le plus calme des 2 dernières secondes
        int best = len; double bestE = 1e9; for (int i = Math.max(0, len - 32000); i < len - 3200; i += 320) { double e = 0; for (int k = 0; k < 320; k++) e += buf[i + k] * buf[i + k]; if (e < bestE) { bestE = e; best = i; } }
        end = best; keepFrom = best;
      } else end = Math.max(8000, len - Math.max(0, Math.min(sil, len) - 2400)); // silence de fin retiré (0,15 s gardés)
      double t1 = segT0 + end / 16000.0; long a = System.nanoTime();
      String txt = core.recognize(java.util.Arrays.copyOf(buf, end)); double ms = (System.nanoTime() - a) / 1e6;
      if (!txt.isEmpty()) ls.fin(txt, segT0, t1, ms);
      if (keepFrom >= 0) { int r = len - keepFrom; System.arraycopy(buf, keepFrom, buf, 0, r); len = r; voiced = r; segT0 = t1; } else { len = 0; voiced = 0; }
      lastPartial = 0;
    }
    public void flush() throws Exception { if (len > 8000 && voiced > 4000) cut(); len = 0; voiced = 0; }
  }
}
