package app.basirah.glasses;

import ai.onnxruntime.OnnxJavaType;
import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import ai.onnxruntime.TensorInfo;
import java.nio.FloatBuffer;
import java.util.HashMap;
import java.util.Map;

/** Modèle Coran (quran-asr-tiny) exécuté en natif : fbank [1,T,80] → log-probabilités de lettres [n,V]. Même calcul que le worker WebAssembly. */
public final class QuranCore {
  public final OrtEnvironment env; public final OrtSession s;
  public final String inX, inL, outLP, outLen; public final boolean lensI64;
  public QuranCore(OrtEnvironment env, OrtSession s) throws Exception {
    this.env = env; this.s = s;
    String x = null, l = null, o = null, ol = null;
    for (String n : s.getInputNames()) if (n.toLowerCase().contains("len")) l = n; else x = n;
    for (String n : s.getOutputNames()) if (n.toLowerCase().contains("len")) ol = n; else if (o == null) o = n;
    inX = x; inL = l; outLP = o; outLen = ol;
    boolean i64 = true;
    if (l != null) { Object info = s.getInputInfo().get(l).getInfo(); if (info instanceof TensorInfo) i64 = ((TensorInfo) info).type == OnnxJavaType.INT64; }
    lensI64 = i64;
  }
  public static final class Out { public float[] a; public int n, V; }
  /** x : T × 80 valeurs (déjà décalées/complétées par l'appelant). */
  public Out run(float[] x, int T) throws Exception {
    Map<String, OnnxTensor> in = new HashMap<>();
    OnnxTensor tx = OnnxTensor.createTensor(env, FloatBuffer.wrap(x), new long[]{1, T, 80}); in.put(inX, tx);
    OnnxTensor tl = null;
    if (inL != null) { tl = lensI64 ? OnnxTensor.createTensor(env, new long[]{T}) : OnnxTensor.createTensor(env, new int[]{T}); in.put(inL, tl); }
    try (OrtSession.Result r = s.run(in)) {
      OnnxTensor lp = (OnnxTensor) r.get(outLP).get(); long[] sh = lp.getInfo().getShape();
      int n = (int) sh[1], V = (int) sh[2];
      if (outLen != null && r.get(outLen).isPresent()) {
        Object v = r.get(outLen).get().getValue();
        if (v instanceof long[]) n = (int) Math.min(n, ((long[]) v)[0]); else if (v instanceof int[]) n = Math.min(n, ((int[]) v)[0]);
      }
      FloatBuffer fb = lp.getFloatBuffer(); float[] a = new float[n * V]; fb.get(a, 0, n * V);
      // log-softmax si la sortie n'est pas déjà normalisée (comme le worker)
      if (n > 0 && Math.abs(lsm(a, 0, V)) > 0.01) for (int k = 0; k < n; k++) { float l = lsm(a, k * V, V); for (int i = 0; i < V; i++) a[k * V + i] -= l; }
      Out o = new Out(); o.a = a; o.n = n; o.V = V; return o;
    } finally { tx.close(); if (tl != null) tl.close(); }
  }
  private static float lsm(float[] a, int o, int V) { float m = a[o]; for (int i = 1; i < V; i++) if (a[o + i] > m) m = a[o + i]; double s = 0; for (int i = 0; i < V; i++) s += Math.exp(a[o + i] - m); return (float) (m + Math.log(s)); }
}
