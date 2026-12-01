package app.basirah.glasses;

import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Moteur Khutbah natif (application Android) : micro → découpage à chaque pause → FastConformer arabe (ONNX Runtime,
 * plusieurs cœurs) → phrases envoyées à la page par window.__khNat(type, texte, t0, t1, ms).
 * Exposé à la page sous le nom « BasirahAsr » : asrState(), asrStart(), asrStop().
 * Le modèle (132 Mo, dans l'APK en 3 parties) est copié une fois dans le stockage de l'application, puis lu depuis ce fichier.
 */
public class KhutbahAsr {
  private final Activity act; private final WebView web; private final ExecutorService work = Executors.newSingleThreadExecutor();
  private volatile String state = "idle", error = ""; private volatile boolean run = false; private volatile double rtf = 0;
  private KhutbahCore core; private Thread rec;

  KhutbahAsr(Activity a, WebView w) { act = a; web = w; }

  private void js(String type, String text, double t0, double t1, double ms) {
    final String s = "window.__khNat&&window.__khNat(" + JSONObject.quote(type) + "," + JSONObject.quote(text == null ? "" : text) + "," + t0 + "," + t1 + "," + ms + ")";
    act.runOnUiThread(() -> { try { web.evaluateJavascript(s, null); } catch (Exception ignored) {} });
  }

  @JavascriptInterface public String asrState() {
    try { JSONObject o = new JSONObject(); o.put("state", state); if (!error.isEmpty()) o.put("err", error); o.put("rtf", rtf); return o.toString(); }
    catch (Exception e) { return "{\"state\":\"error\"}"; }
  }

  private static byte[] readAll(InputStream in) throws Exception { ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] x = new byte[1 << 16]; int n; while ((n = in.read(x)) > 0) b.write(x, 0, n); return b.toByteArray(); }

  private void load() throws Exception {
    if (core != null) return;
    state = "loading"; js("state", "Préparation du moteur Khutbah…", 0, 0, 0);
    AssetManager am = act.getAssets(); String base = "www/models/fc-ar/";
    JSONObject parts = new JSONObject(new String(readAll(am.open(base + "model.parts.json")), "UTF-8"));
    long size = parts.getLong("size"); File f = new File(act.getFilesDir(), "fc-ar.onnx");
    if (!f.exists() || f.length() != size) {
      File tmp = new File(act.getFilesDir(), "fc-ar.onnx.tmp");
      try (FileOutputStream out = new FileOutputStream(tmp)) {
        JSONArray p = parts.getJSONArray("parts"); byte[] b = new byte[1 << 16];
        for (int i = 0; i < p.length(); i++) try (InputStream in = am.open(base + p.getString(i))) { int n; while ((n = in.read(b)) > 0) out.write(b, 0, n); }
      }
      if (tmp.length() != size || !tmp.renameTo(f)) throw new Exception("copie du modèle incomplète");
    }
    JSONObject c = new JSONObject(new String(readAll(am.open(base + "config.json")), "UTF-8"));
    JSONArray v = c.getJSONArray("vocab"), fb = c.getJSONArray("fb"), w = c.getJSONArray("window");
    String[] voc = new String[v.length()]; for (int i = 0; i < voc.length; i++) voc[i] = v.getString(i);
    float[][] fbm = new float[fb.length()][]; for (int m = 0; m < fbm.length; m++) { JSONArray r = fb.getJSONArray(m); fbm[m] = new float[r.length()]; for (int k = 0; k < r.length(); k++) fbm[m][k] = (float) r.getDouble(k); }
    float[] win = new float[w.length()]; for (int i = 0; i < win.length; i++) win[i] = (float) w.getDouble(i);
    OrtEnvironment env = OrtEnvironment.getEnvironment(); OrtSession.SessionOptions so = new OrtSession.SessionOptions();
    so.setIntraOpNumThreads(Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() - 1)));
    so.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
    core = new KhutbahCore(voc, c.getInt("blank"), fbm, win, env, env.createSession(f.getAbsolutePath(), so));
    core.recognize(new float[16000]); // préchauffage
    state = "ready";
  }

  @JavascriptInterface public void asrStart() {
    if (run) return;
    if (act.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      act.runOnUiThread(() -> act.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 7)); error = "autorisez le micro puis réessayez"; state = "error"; js("error", error, 0, 0, 0); return;
    }
    run = true;
    work.execute(() -> {
      try { load(); } catch (Throwable t) { run = false; state = "error"; error = "moteur Khutbah : " + t.getMessage(); js("error", error, 0, 0, 0); return; }
      rec = new Thread(this::loop, "khutbah-mic"); rec.start();
    });
  }
  @JavascriptInterface public void asrStop() { run = false; }

  /** Essai : un fichier WAV 16 kHz mono (stockage de l'application) joué dans le moteur au rythme réel, à la place du micro. */
  @JavascriptInterface public void asrTestFile(final String name) {
    if (run) return; run = true;
    work.execute(() -> {
      try { load(); } catch (Throwable t) { run = false; js("error", "moteur Khutbah : " + t.getMessage(), 0, 0, 0); return; }
      new Thread(() -> {
        try {
          java.io.File f = new java.io.File(act.getExternalFilesDir(null), name); byte[] w; try (java.io.FileInputStream in = new java.io.FileInputStream(f)) { w = readAll(in); }
          java.nio.ByteBuffer bb = java.nio.ByteBuffer.wrap(w).order(java.nio.ByteOrder.LITTLE_ENDIAN); int o = 12, off = 0, len = 0;
          while (o < w.length) { String id = new String(w, o, 4); int n = bb.getInt(o + 4); if (id.equals("data")) { off = o + 8; len = n; break; } o += 8 + n; }
          state = "listening"; final double[] procSum = {0}, audSum = {0};
          KhutbahCore.Segmenter seg = new KhutbahCore.Segmenter(core, new KhutbahCore.Listener() {
            public void partial(String t) { js("partial", t, 0, 0, 0); }
            public void fin(String t, double a, double b, double ms) { procSum[0] += ms / 1000; audSum[0] += b - a; rtf = procSum[0] / Math.max(0.1, audSum[0]); js("fin", t, a, b, ms); } });
          float[] blk = new float[1600];
          for (int i = 0; i + 1600 * 2 <= len && run; i += 1600 * 2) {
            for (int k = 0; k < 1600; k++) blk[k] = bb.getShort(off + i + 2 * k) / 32768f;
            seg.push(blk, 1600); Thread.sleep(100);
          }
          seg.flush();
        } catch (Throwable t) { js("error", "essai : " + t.getMessage(), 0, 0, 0); }
        finally { run = false; state = "ready"; js("stopped", "", 0, 0, 0); }
      }, "khutbah-test").start();
    });
  }

  private void loop() {
    AudioRecord ar = null;
    try {
      int min = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
      ar = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 16000 * 2));
      if (ar.getState() != AudioRecord.STATE_INITIALIZED) throw new Exception("micro indisponible");
      ar.startRecording(); state = "listening"; js("state", "", 0, 0, 0);
      final double[] procSum = {0}, audSum = {0};
      KhutbahCore.Segmenter seg = new KhutbahCore.Segmenter(core, new KhutbahCore.Listener() {
        public void partial(String t) { js("partial", t, 0, 0, 0); }
        public void fin(String t, double a, double b, double ms) { procSum[0] += ms / 1000; audSum[0] += b - a; rtf = procSum[0] / Math.max(0.1, audSum[0]); js("fin", t, a, b, ms); }
      });
      short[] s = new short[1600]; float[] f = new float[1600]; double level = 0.05;
      while (run) {
        int n = ar.read(s, 0, s.length); if (n <= 0) continue;
        double e = 0; for (int i = 0; i < n; i++) { f[i] = s[i] / 32768f; e += f[i] * f[i]; }
        double rms = Math.sqrt(e / n);
        if (rms > 0.002) level = level * 0.98 + rms * 0.02;                // niveau moyen de la parole
        float g = (float) Math.max(1, Math.min(30, 0.08 / Math.max(1e-4, level))); // gain automatique (micros faibles, émulateur)
        if (g > 1.01f) for (int i = 0; i < n; i++) f[i] = Math.max(-1f, Math.min(1f, f[i] * g));
        seg.push(f, n);
      }
      seg.flush();
    } catch (Throwable t) { error = String.valueOf(t.getMessage()); js("error", "micro : " + error, 0, 0, 0); }
    finally { try { if (ar != null) { ar.stop(); ar.release(); } } catch (Exception ignored) {} state = core != null ? "ready" : "idle"; js("stopped", "", 0, 0, 0); }
  }
}
