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
  // Garde-fou : si l'application s'arrête pendant le démarrage ou les premières passes du moteur natif, c'est compté.
  // Le moteur natif n'est désactivé (jusqu'à la prochaine version) qu'après 2 arrêts de suite, et seulement si le moteur
  // standard WebAssembly peut vraiment prendre le relais : sur un WebView ancien (ex. INMO Air 2 : Android 9, WebView 66)
  // ONNX Runtime Web ne se charge pas, donc on garde toujours le moteur natif (un arrêt forcé ne doit pas tout casser).
  private final File busy, off; private volatile boolean disabled; private int okRuns = 0; private final long ver;
  static final int MIN_WASM_WEBVIEW = 100;
  QuranNative(Activity a, WebView w) {
    act = a; web = w; busy = new File(a.getFilesDir(), "quran-native.busy"); off = new File(a.getFilesDir(), "quran-native.off");
    long v = 0; try { v = a.getPackageManager().getPackageInfo(a.getPackageName(), 0).versionCode; } catch (Exception ignored) {} ver = v;
    String[] prev = read(off).split("\\s+"); // « version arrêts » (ancien format : « version » seul = 1 arrêt)
    int fails = 0;
    if (prev.length > 0 && String.valueOf(ver).equals(prev[0])) { try { fails = prev.length > 1 ? Integer.parseInt(prev[1]) : 1; } catch (Exception e) { fails = 1; } }
    boolean wasmOk = webViewMajor() >= MIN_WASM_WEBVIEW;
    if (busy.exists()) {
      busy.delete(); fails++; write(off, ver + " " + fails);
      // WebView ancien (INMO) : on réessaie le moteur natif sans afficher d'écran (rien ne change pour l'utilisateur,
      // et un arrêt des lunettes pendant la prière ne doit pas bloquer l'écran au prochain démarrage)
      if (!wasmOk) { /* nouvel essai silencieux */ }
      else if (fails >= 2) MainActivity.note(a, "Le moteur rapide s'est arrêté deux fois au démarrage de l'écoute : le moteur standard est utilisé à la place.");
      else MainActivity.note(a, "Le moteur rapide s'est arrêté au démarrage de l'écoute : nouvel essai au prochain lancement.");
    }
    disabled = wasmOk && fails >= 2;
  }
  /** Version majeure du WebView (Chrome) de l'appareil ; 0 si inconnue. */
  static int webViewMajor() {
    try {
      android.content.pm.PackageInfo p = android.os.Build.VERSION.SDK_INT >= 26 ? WebView.getCurrentWebViewPackage() : null;
      if (p != null && p.versionName != null) return Integer.parseInt(p.versionName.split("\\.")[0]);
    } catch (Throwable ignored) {}
    return 0;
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
        if (okRuns < 30 && ++okRuns == 30) { busy.delete(); off.delete(); } // 30 passes sans arrêt : le moteur natif est sûr sur cet appareil
        ByteBuffer ob = ByteBuffer.allocate(r.a.length * 4).order(ByteOrder.LITTLE_ENDIAN); ob.asFloatBuffer().put(r.a);
        o.put("n", r.n); o.put("V", r.V); o.put("ms", (System.nanoTime() - t0) / 1e6); o.put("lp", Base64.encodeToString(ob.array(), Base64.NO_WRAP));
      } catch (Throwable t) { try { o.put("err", String.valueOf(t.getMessage())); } catch (Exception ignored) {} }
      post("window.__qNat&&window.__qNat(" + id + "," + JSONObject.quote(o.toString()) + ")");
    });
  }
}
