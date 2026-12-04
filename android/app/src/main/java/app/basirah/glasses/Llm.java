package app.basirah.glasses;

import android.app.Activity;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Traducteur hors ligne du mode Khutbah : LFM2 1.2B (0,73 Go) ou 2.6B (1,56 Go), exécuté sur le téléphone par llama.cpp (libbasirah_llm).
 * Exposé à la page sous le nom « BasirahLlm » : llmState(), llmDownload(), llmCancel(), llmDelete(), llmChat(id, système, texte, max).
 * Les réponses reviennent par window.__llmDone(id, texte, erreur). Le téléchargement reprend là où il s'est arrêté.
 */
public class Llm {
  // traducteurs proposés : « rapide » (LFM2 1.2B, 0,73 Go) et « précis » (LFM2 2.6B, 1,56 Go) — Liquid AI, licence LFM Open v1.0
  static final String[][] MODELS = {
    { "fast", "LFM2-1.2B-Q4_K_M.gguf", "https://huggingface.co/LiquidAI/LFM2-1.2B-GGUF/resolve/main/LFM2-1.2B-Q4_K_M.gguf" },
    { "precise", "LFM2-2.6B-Q4_K_M.gguf", "https://huggingface.co/LiquidAI/LFM2-2.6B-GGUF/resolve/main/LFM2-2.6B-Q4_K_M.gguf" } };
  private volatile int which = 0;
  // bibliothèque chargée seulement au premier usage (jamais au démarrage de l'application)
  static Boolean lib; static synchronized boolean libOk() { if (lib == null) { try { System.loadLibrary("basirah_llm"); lib = true; } catch (Throwable t) { lib = false; } } return lib; }
  static native long nLoad(String path, int threads, String[] err);
  static native String nChat(long h, String sys, String user, int max, String[] err);
  static native float[] nConf(long h);
  static native void nFree(long h);

  private final Activity act; private final WebView web; private final File dir;
  private final ExecutorService work = Executors.newSingleThreadExecutor(), dl = Executors.newSingleThreadExecutor();
  private volatile String state = "absent", error = ""; private volatile long done = 0, total = 0; private volatile boolean cancel = false;
  private long handle = 0; private volatile long lastMs = 0;

  Llm(Activity a, WebView w) {
    act = a; web = w; File d = a.getExternalFilesDir("models"); dir = d != null ? d : new File(a.getFilesDir(), "models"); dir.mkdirs();
    File[] ls = dir.listFiles(); if (ls != null) for (File old : ls) if (old.getName().startsWith("gemma")) old.delete();   // ancien traducteur (3 Go) : supprimé
    for (int i = MODELS.length - 1; i >= 0; i--) if (new File(dir, MODELS[i][1]).exists()) { which = i; state = "ready"; }
    // garde-fou : si l'application s'est arrêtée pendant une traduction, le traducteur reste désactivé jusqu'à réactivation
    if (busy().exists() && state.equals("ready")) { state = "disabled"; error = "le traducteur hors ligne a arrêté l'application la dernière fois (mémoire insuffisante ?) ; il est désactivé"; }
  }
  private File busy() { return new File(dir, "translator.busy"); }
  @JavascriptInterface public void llmEnable() { busy().delete(); if (model().exists()) { state = "ready"; error = ""; } }
  private File model() { return new File(dir, MODELS[which][1]); }
  private File part() { return new File(dir, MODELS[which][1] + ".part"); }

  @JavascriptInterface public String llmState() {
    try { JSONObject o = new JSONObject(); o.put("state", state); if (!error.isEmpty()) o.put("err", error);
      if (state.equals("downloading") && total > 0) o.put("pct", (int) (100 * done / total));
      if (model().exists()) o.put("size", model().length()); o.put("model", MODELS[which][0]); o.put("lastMs", lastMs); o.put("free", dir.getUsableSpace()); return o.toString(); }
    catch (Exception e) { return "{\"state\":\"error\"}"; }
  }

  @JavascriptInterface public void llmDownload() { llmDownloadModel("fast"); }
  /** kind : "fast" ou "precise" ; l'autre traducteur, s'il est installé, est supprimé une fois le nouveau prêt. */
  @JavascriptInterface public void llmDownloadModel(String kind) {
    if (state.equals("downloading")) return;
    int w = "precise".equals(kind) ? 1 : 0; if (state.equals("ready") && w == which) return;
    final int prevW = which; final boolean hadPrev = state.equals("ready"); which = w;
    cancel = false; state = "downloading"; error = "";
    dl.execute(() -> {
      try {
        File p = part(); long have = p.exists() ? p.length() : 0;
        HttpURLConnection c = (HttpURLConnection) new URL(MODELS[which][2]).openConnection(); c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(20000); c.setReadTimeout(60000); if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
        int code = c.getResponseCode(); if (code != 200 && code != 206) throw new Exception("serveur : HTTP " + code);
        if (code == 200) have = 0;
        long len = c.getContentLengthLong(); total = len > 0 ? len + have : 0; done = have;
        if (total > 0 && dir.getUsableSpace() < total - have + 200_000_000L) throw new Exception("espace insuffisant (" + (total - have) / 1_000_000_000.0 + " Go nécessaires)");
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(p, have > 0)) {
          byte[] b = new byte[1 << 16]; int n;
          while ((n = in.read(b)) > 0) { if (cancel) throw new Exception("annulé"); out.write(b, 0, n); done += n; }
        }
        if (total > 0 && p.length() != total) throw new Exception("téléchargement incomplet");
        if (!p.renameTo(model())) throw new Exception("enregistrement impossible");
        work.execute(() -> { if (handle != 0) { nFree(handle); handle = 0; } });
        if (hadPrev && prevW != which) new File(dir, MODELS[prevW][1]).delete();
        state = "ready";
      } catch (Exception e) { if (hadPrev && new File(dir, MODELS[prevW][1]).exists()) { which = prevW; state = "ready"; } else state = "absent"; error = String.valueOf(e.getMessage()); }
    });
  }
  @JavascriptInterface public void llmCancel() { cancel = true; }
  @JavascriptInterface public void llmDelete() {
    work.execute(() -> { if (handle != 0) { nFree(handle); handle = 0; } for (String[] m : MODELS) { new File(dir, m[1]).delete(); new File(dir, m[1] + ".part").delete(); } state = "absent"; error = ""; });
  }

  @JavascriptInterface public void llmChat(final int id, final String sys, final String user, final int max) {
    work.execute(() -> {
      String[] err = new String[1]; String out = ""; String conf = "null";
      try {
        if (!state.equals("ready")) err[0] = state.equals("disabled") ? error : "traducteur hors ligne non installé";
        else {
          try { new java.io.FileOutputStream(busy()).close(); } catch (Exception ignored) {}
          if (handle == 0 && !libOk()) err[0] = "bibliothèque du traducteur absente sur cet appareil";
          else if (handle == 0) {
            int th = Math.max(2, Math.min(6, Runtime.getRuntime().availableProcessors() - 2));
            handle = nLoad(model().getAbsolutePath(), th, err);
            if (handle == 0 && err[0] == null) err[0] = "chargement impossible (mémoire insuffisante ?)";
          }
          long t0 = System.nanoTime();
          if (handle != 0) { out = nChat(handle, sys, user, max, err); try { float[] c = nConf(handle); conf = "[" + c[0] + "," + c[1] + "," + c[2] + "]"; } catch (Throwable ignored) {} }
          lastMs = (System.nanoTime() - t0) / 1_000_000;
          busy().delete();
        }
      } catch (Throwable t) { err[0] = String.valueOf(t.getMessage()); busy().delete(); }
      final String js = "window.__llmDone&&window.__llmDone(" + id + "," + JSONObject.quote(out == null ? "" : out) + "," + JSONObject.quote(err[0] == null ? "" : err[0]) + "," + conf + ")";
      act.runOnUiThread(() -> { try { web.evaluateJavascript(js, null); } catch (Exception ignored) {} });
    });
  }
  void close() { work.execute(() -> { if (handle != 0) { nFree(handle); handle = 0; } }); }
}
