import ai.onnxruntime.*;
import app.basirah.glasses.QuranCore;
import java.nio.*;
import java.nio.file.*;
/** Test serveur : le modèle Coran tourne-t-il dans ONNX Runtime Java (même version que l'APK) et donne-t-il les mêmes nombres que Python ? */
public class QuranCoreTest {
  public static void main(String[] a) throws Exception {
    OrtEnvironment env = OrtEnvironment.getEnvironment(); OrtSession.SessionOptions so = new OrtSession.SessionOptions(); so.setIntraOpNumThreads(Integer.parseInt(a[3]));
    long t0 = System.nanoTime(); QuranCore c = new QuranCore(env, env.createSession(a[0], so));
    System.out.printf("load %.0f ms  in=%s,%s out=%s,%s lensI64=%s threads=%s%n", (System.nanoTime() - t0) / 1e6, c.inX, c.inL, c.outLP, c.outLen, c.lensI64, a[3]);
    byte[] b = Files.readAllBytes(Paths.get(a[1])); FloatBuffer fb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer(); float[] x = new float[fb.remaining()]; fb.get(x);
    int T = x.length / 80; QuranCore.Out o = c.run(x, T);
    byte[] rb = Files.readAllBytes(Paths.get(a[2])); FloatBuffer rf = ByteBuffer.wrap(rb).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer(); float[] ref = new float[rf.remaining()]; rf.get(ref);
    double md = 0; int agree = 0, n = Math.min(o.n, ref.length / o.V);
    for (int k = 0; k < n; k++) { int g1 = 0, g2 = 0; for (int i = 0; i < o.V; i++) { md = Math.max(md, Math.abs(o.a[k * o.V + i] - ref[k * o.V + i])); if (o.a[k * o.V + i] > o.a[k * o.V + g1]) g1 = i; if (ref[k * o.V + i] > ref[k * o.V + g2]) g2 = i; } if (g1 == g2) agree++; }
    System.out.printf("T=%d -> n=%d V=%d ; écart max %.2e ; même lettre choisie %d/%d images%n", T, o.n, o.V, md, agree, n);
    for (int W : new int[]{240, 600, 800, 880}) {
      float[] y = new float[W * 80]; System.arraycopy(x, 0, y, 0, Math.min(x.length, y.length)); c.run(y, W);
      long s = System.nanoTime(); int R = 10; for (int r = 0; r < R; r++) c.run(y, W);
      System.out.printf("fenêtre %.1f s : %.1f ms par passe%n", W / 100.0, (System.nanoTime() - s) / 1e6 / R);
    }
  }
}
