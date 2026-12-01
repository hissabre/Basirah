import ai.onnxruntime.*;
import app.basirah.glasses.KhutbahCore;
import java.io.*;
import java.nio.*;
import java.nio.file.*;
import java.util.*;

/** Test serveur du moteur Khutbah natif (même classe que l'application Android). */
public class JavaCoreTest {
  public static void main(String[] a) throws Exception {
    String dir = a[0]; // vocab.txt, fb.txt (80 lignes), window.txt, model.onnx, khutbah3min.wav, feat20.bin
    List<String> voc = Files.readAllLines(Paths.get(dir, "vocab.txt"));
    float[][] fb = Files.readAllLines(Paths.get(dir, "fb.txt")).stream().map(l -> { String[] p = l.trim().split(" "); float[] r = new float[p.length]; for (int i = 0; i < p.length; i++) r[i] = Float.parseFloat(p[i]); return r; }).toArray(float[][]::new);
    String[] wp = Files.readString(Paths.get(dir, "window.txt")).trim().split(" "); float[] win = new float[wp.length]; for (int i = 0; i < wp.length; i++) win[i] = Float.parseFloat(wp[i]);
    OrtEnvironment env = OrtEnvironment.getEnvironment();
    OrtSession.SessionOptions so = new OrtSession.SessionOptions(); so.setIntraOpNumThreads(4); so.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
    long t0 = System.nanoTime(); OrtSession s = env.createSession(Paths.get(dir, "model.onnx").toString(), so);
    System.out.printf("load %.1f s, heap %d MB%n", (System.nanoTime() - t0) / 1e9, (Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()) >> 20);
    KhutbahCore core = new KhutbahCore(voc.toArray(new String[0]), voc.size(), fb, win, env, s);
    byte[] w = Files.readAllBytes(Paths.get(dir, "khutbah3min.wav")); ByteBuffer bb = ByteBuffer.wrap(w).order(ByteOrder.LITTLE_ENDIAN);
    int o = 12, dataOff = 0, dataLen = 0; while (o < w.length) { String id = new String(w, o, 4); int n = bb.getInt(o + 4); if (id.equals("data")) { dataOff = o + 8; dataLen = n; break; } o += 8 + n; }
    float[] x = new float[dataLen / 2]; for (int i = 0; i < x.length; i++) x[i] = bb.getShort(dataOff + 2 * i) / 32768f;
    // caractéristiques contre NeMo (20 premières secondes)
    int[] T = new int[1]; float[] f = core.features(Arrays.copyOf(x, 320000), T);
    ByteBuffer rb = ByteBuffer.wrap(Files.readAllBytes(Paths.get(dir, "feat20.bin"))).order(ByteOrder.LITTLE_ENDIAN); int rc = Integer.parseInt(a[1]);
    double md = 0, sd = 0; int n = 0; for (int m = 0; m < 80; m++) for (int t = 0; t < Math.min(T[0], rc); t++) { double d = Math.abs(f[m * T[0] + t] - rb.getFloat(4 * (m * rc + t))); md = Math.max(md, d); sd += d; n++; }
    System.out.printf("features T=%d maxdiff=%.4f meandiff=%.5f%n", T[0], md, sd / n);
    final double[] proc = {0}; final int[] cnt = {0, 0};
    KhutbahCore.Segmenter seg = new KhutbahCore.Segmenter(core, new KhutbahCore.Listener() {
      public void partial(String t) { cnt[1]++; }
      public void fin(String t, double a0, double a1, double ms) { cnt[0]++; proc[0] += ms; System.out.printf("FINAL %5.1f-%5.1f (%3.0f ms) %s%n", a0, a1, ms, t); } });
    t0 = System.nanoTime(); float[] blk = new float[1600];
    for (int i = 0; i < x.length; i += 1600) { int k = Math.min(1600, x.length - i); System.arraycopy(x, i, blk, 0, k); seg.push(blk, k); }
    seg.flush();
    System.out.printf("%d phrases, %d partials, total %.1f s for %.0f s of audio (x%.1f real time), mean %.0f ms per phrase%n", cnt[0], cnt[1], (System.nanoTime() - t0) / 1e9, x.length / 16000.0, x.length / 16000.0 / ((System.nanoTime() - t0) / 1e9), proc[0] / Math.max(1, cnt[0]));
  }
}
