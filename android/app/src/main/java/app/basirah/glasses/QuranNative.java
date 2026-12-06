package app.basirah.glasses;

import android.app.Activity;
import android.content.res.AssetManager;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** « BasirahQuran » : le modèle Coran en natif (ONNX Runtime Android, plusieurs cœurs) à la place du WebAssembly à un seul cœur. */
public final class QuranNative {
  private final Activity act; private final WebView web;
  private final ExecutorService work = Executors.newSingleThreadExecutor();
  private volatile QuranCore core; private volatile String err = ""; private int threads = 1;
  // Garde-fou : si l'application s'arrête pendant le démarrage ou les premières passes du moteur natif, il est désactivé
  // au lancement suivant (le moteur standard WebAssembly prend le relais) jusqu'à la prochaine version de l'application.
  private final File busy, off; private volatile boolean disabled; private int okRuns = 0; private final long ver;
  QuranNative(Activity a, WebView w) {
    act = a; web = w; busy = new File(a.getFilesDir(), "quran-native.busy"); off = new File(a.getFilesDir(), "quran-native.off");
    long v = 0; try { v = a.getPackageManager().getPackageInfo(a.getPackageName(), 0).versionCode; } catch (Exception ignored) {} ver = v;
    if (busy.exists()) { busy.delete(); write(off, String.valueOf(ver)); MainActivity.note(a, "Le moteur rapide s'est arrêté au démarrage de l'écoute : le moteur standard est utilisé à la place."); }
    disabled = off.exists() && String.valueOf(ver).equals(read(off));
  }
  /** Fermeture normale de l'application : ce n'était pas un arrêt brutal. */
  void clearBusy() { busy.delete(); }
  private static void write(File f, String t) { try (FileOutputStream o = new FileOutputStream(f)) { o.write(t.getBytes("UTF-8")); } catch (Exception ignored) {} }
  private static String read(File f) { try { return new String(MainActivity.readFile(f), "UTF-8").trim(); } catch (Throwable t) { return ""; } }

  private void post(String js) { act.runOnUiThread(() -> { try { web.evaluateJavascript(js, null); } catch (Exception ignored) {} }); }

  @JavascriptInterface public boolean qAvailable() { if (disabled) return false; try { act.getAssets().open("www/models/quran-asr-tiny/model.int8.onnx").close(); return true; } catch (Exception e) { return false; } }

  /** Chargement (fil de travail) puis window.__qNat(0, {...}). */
  @JavascriptInterface public void qInit() {
    work.execute(() -> {
      JSONObject o = new JSONObject();
      try {
        if (core == null) {
          write(busy, "init");
          File f = new File(act.getFilesDir(), "quran-asr-tiny.onnx");
          AssetManager am = act.getAssets(); String src = "www/models/quran-asr-tiny/model.int8.onnx";
          long len; try (InputStream in = am.open(src)) { len = in.available(); }
          if (!f.exists() || f.length() < 1000 || (len > 0 && f.length() != len)) {
            File tmp = new File(act.getFilesDir(), "quran-asr-tiny.onnx.tmp");
            try (InputStream in = am.open(src); FileOutputStream out = new FileOutputStream(tmp)) { byte[] b = new byte[1 << 16]; int n; while ((n = in.read(b)) > 0) out.write(b, 0, n); }
            if (!tmp.renameTo(f)) throw new Exception("copie du modèle impossible");
          }
          OrtEnvironment env = OrtEnvironment.getEnvironment(); OrtSession.SessionOptions so = new OrtSession.SessionOptions();
          threads = Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() - 1));
          so.setIntraOpNumThreads(threads); so.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
          core = new QuranCore(env, env.createSession(f.getAbsolutePath(), so));
        }
        long t0 = System.nanoTime(); float[] z = new float[100 * 80]; java.util.Arrays.fill(z, -10f); QuranCore.Out w = core.run(z, 100);
        o.put("ok", 1); o.put("V", w.V); o.put("framesPerSec", w.n); o.put("threads", threads); o.put("warmMs", (System.nanoTime() - t0) / 1_000_000);
        o.put("inputs", core.inX + "," + core.inL); o.put("outputs", core.outLP + "," + core.outLen);
      } catch (Throwable t) { err = String.valueOf(t.getMessage()); try { o.put("err", err); } catch (Exception ignored) {} }
      post("window.__qNat&&window.__qNat(0," + JSONObject.quote(o.toString()) + ")");
    });
  }

  /** Une passe : x en base64 (float32 petit-boutiste, T × 80). Réponse window.__qNat(id, {n,V,ms,lp(base64)}). */
  @JavascriptInterface public void qRun(final int id, final String b64, final int T) {
    work.execute(() -> {
      JSONObject o = new JSONObject();
      try {
        if (core == null) throw new Exception("moteur Coran natif non chargé");
        long t0 = System.nanoTime();
        ByteBuffer bb = ByteBuffer.wrap(Base64.decode(b64, Base64.NO_WRAP)).order(ByteOrder.LITTLE_ENDIAN);
        float[] x = new float[T * 80]; bb.asFloatBuffer().get(x);
        QuranCore.Out r = core.run(x, T);
        if (okRuns < 30 && ++okRuns == 30) busy.delete(); // 30 passes sans arrêt : le moteur natif est sûr sur cet appareil
        ByteBuffer ob = ByteBuffer.allocate(r.a.length * 4).order(ByteOrder.LITTLE_ENDIAN); ob.asFloatBuffer().put(r.a);
        o.put("n", r.n); o.put("V", r.V); o.put("ms", (System.nanoTime() - t0) / 1e6); o.put("lp", Base64.encodeToString(ob.array(), Base64.NO_WRAP));
      } catch (Throwable t) { try { o.put("err", String.valueOf(t.getMessage())); } catch (Exception ignored) {} }
      post("window.__qNat&&window.__qNat(" + id + "," + JSONObject.quote(o.toString()) + ")");
    });
  }
}
