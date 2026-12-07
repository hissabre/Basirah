package app.basirah.glasses;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebViewAssetLoader;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/** Basirah pour lunettes : la page (assets/www) est servie en https local, micro autorisé, anneau → commandes de la page. */
public class MainActivity extends Activity {
  private WebView web; private PermissionRequest pending; private Llm llm; private KhutbahAsr asr; private QuranNative qn; private BtLink link;
  private static final String HOST = "appassets.androidplatform.net";

  static byte[] readFile(java.io.File f) throws java.io.IOException {
    try (java.io.FileInputStream in = new java.io.FileInputStream(f)) { java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(); byte[] b = new byte[8192]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n); return o.toByteArray(); }
  }
  /** Message à montrer au prochain affichage (arrêt de l'application, moteur désactivé…). */
  static void note(android.content.Context c, String t) {
    try (java.io.FileOutputStream o = new java.io.FileOutputStream(new java.io.File(c.getFilesDir(), "last-crash.txt"), true)) { o.write((t + "\n").getBytes("UTF-8")); } catch (Exception ignored) {}
    try { // historique gardé (les plus récents), consultable dans Réglages → Rapport d'incidents
      java.io.File h = new java.io.File(c.getFilesDir(), "crash-history.txt"); String old = h.exists() ? new String(readFile(h), "UTF-8") : "";
      String all = new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date()) + "  " + t + "\n\n" + old;
      if (all.length() > 12000) all = all.substring(0, 12000);
      try (java.io.FileOutputStream o = new java.io.FileOutputStream(h)) { o.write(all.getBytes("UTF-8")); }
    } catch (Exception ignored) {}
  }
  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    try {
      java.io.File d = new java.io.File(getFilesDir(), "upd"), app = new java.io.File(d, "app.html"), boot = new java.io.File(d, "boot.pending"), apk = new java.io.File(d, "apk.txt");
      if (app.exists()) {
        String stamp = String.valueOf(getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime);
        boolean apkChanged = !apk.exists() || !stamp.equals(new String(readFile(apk), "UTF-8").trim());
        if (apkChanged || boot.exists()) {
          app.delete(); boot.delete(); new java.io.File(d, "build.txt").delete();
          if (!apkChanged) note(this, "La mise à jour reçue du téléphone n'a pas démarré correctement : retour à la version intégrée.");
        } else { new java.io.FileOutputStream(boot).close(); }
      }
    } catch (Exception ignored) {}
    final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
    Thread.setDefaultUncaughtExceptionHandler((th, ex) -> {
      java.io.StringWriter sw = new java.io.StringWriter(); ex.printStackTrace(new java.io.PrintWriter(sw));
      String st = sw.toString(); note(this, "Arrêt de l'application (" + th.getName() + ") : " + st.substring(0, Math.min(1200, st.length())));
      if (prev != null) prev.uncaughtException(th, ex);
    });
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);
    web = new WebView(this); web.setBackgroundColor(0xFF000000); setContentView(web); immersive();
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setCacheMode(WebSettings.LOAD_NO_CACHE);
    final WebViewAssetLoader loader = new WebViewAssetLoader.Builder().setDomain(HOST).addPathHandler("/assets/", path -> {
      try {
        java.io.File up = new java.io.File(getFilesDir(), "upd/app.html");
        InputStream in = "www/app.html".equals(path) && up.exists() ? new java.io.FileInputStream(up) : getAssets().open(path); // interface mise à jour par le téléphone
        WebResourceResponse r = new WebResourceResponse(mime(path), mime(path).startsWith("text") ? "utf-8" : null, in);
        Map<String, String> h = new HashMap<>(); h.put("Cache-Control", "no-store"); r.setResponseHeaders(h); return r;
      } catch (Exception e) { return null; }
    }).build();
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) { return loader.shouldInterceptRequest(req.getUrl()); }
      // La page a planté (mémoire) : on la recharge au lieu de fermer l'application
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { note(MainActivity.this, "L'affichage s'est arrêté" + (Build.VERSION.SDK_INT >= 26 && !d.didCrash() ? " (mémoire insuffisante)" : " (plantage)") + " et a été relancé."); web = null; recreate(); return true; }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public void onPermissionRequest(PermissionRequest req) {
        runOnUiThread(() -> {
          if (Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) req.grant(req.getResources());
          else { pending = req; requestPermissions(new String[]{ Manifest.permission.RECORD_AUDIO }, 7); }
        });
      }
    });
    if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
      requestPermissions(new String[]{ Manifest.permission.RECORD_AUDIO }, 6);
    WebView.setWebContentsDebuggingEnabled(true); // version d'essai : permet le test automatique sur émulateur
    llm = new Llm(this, web); web.addJavascriptInterface(llm, "BasirahLlm");
    asr = new KhutbahAsr(this, web); web.addJavascriptInterface(asr, "BasirahAsr");
    qn = new QuranNative(this, web); web.addJavascriptInterface(qn, "BasirahQuran");
    web.addJavascriptInterface(new Keys(), "BasirahKeys");
    link = new BtLink(this, web, !getPackageName().endsWith(".phone")); web.addJavascriptInterface(link, "BasirahLink");
    web.loadUrl(getString(R.string.start_url));
  }
  private static String mime(String p) {
    p = p.toLowerCase();
    if (p.endsWith(".html")) return "text/html"; if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
    if (p.endsWith(".wasm")) return "application/wasm"; if (p.endsWith(".json")) return "application/json"; if (p.endsWith(".txt")) return "text/plain";
    return "application/octet-stream";
  }
  @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
    if (pending != null) { if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) pending.grant(pending.getResources()); else pending.deny(); pending = null; }
  }
  private void immersive() {
    web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
  }
  @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) immersive(); }

  /** Anneau / pavé tactile / télécommande : chaque touche devient une commande de la page. Les touches inconnues sont signalées (Aide). */
  // INMO Air 2 : touches brutes envoyées à la page (apprentissage des boutons de l'anneau et du pavé) ; le volume reste au système
  private boolean inmo() { return getPackageName().endsWith(".inmo"); }
  private final java.util.Set<Integer> learned = java.util.Collections.synchronizedSet(new java.util.HashSet<>());
  final class Keys {
    /** Dernier arrêt ou incident (vide si aucun) ; effacé une fois lu. */
    @android.webkit.JavascriptInterface public String lastCrash() {
      java.io.File f = new java.io.File(getFilesDir(), "last-crash.txt"); if (!f.exists()) return "";
      try { String t = new String(MainActivity.readFile(f), "UTF-8"); f.delete(); return t; } catch (Throwable e) { f.delete(); return ""; }
    }
    /** Appareil, pour le rapport d'incident : modèle, Android, processeur, mémoire, version de l'affichage (WebView). */
    @android.webkit.JavascriptInterface public String deviceInfo() {
      org.json.JSONObject o = new org.json.JSONObject();
      try {
        o.put("model", Build.MANUFACTURER + " " + Build.MODEL); o.put("android", Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
        o.put("abis", android.text.TextUtils.join(", ", Build.SUPPORTED_ABIS)); o.put("app64", android.os.Process.is64Bit());
        android.app.ActivityManager am = (android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE); android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo(); am.getMemoryInfo(mi);
        o.put("ramMB", mi.totalMem / 1048576); o.put("freeMB", mi.availMem / 1048576);
        android.content.pm.PackageInfo wv = Build.VERSION.SDK_INT >= 26 ? WebView.getCurrentWebViewPackage() : null; o.put("webview", wv == null ? "?" : wv.packageName + " " + wv.versionName);
        android.content.pm.PackageInfo me = getPackageManager().getPackageInfo(getPackageName(), 0); o.put("app", getPackageName() + " " + me.versionName + " (" + me.versionCode + ")");
      } catch (Throwable ignored) {}
      return o.toString();
    }
    /** Historique des incidents (conservé, les 8 derniers). */
    @android.webkit.JavascriptInterface public String crashHistory() { try { java.io.File f = new java.io.File(getFilesDir(), "crash-history.txt"); return f.exists() ? new String(readFile(f), "UTF-8") : ""; } catch (Throwable t) { return ""; } }
    @android.webkit.JavascriptInterface public void clearCrashHistory() { new java.io.File(getFilesDir(), "crash-history.txt").delete(); }
    // ── Mise à jour de l'interface envoyée par le téléphone (par morceaux, vérifiée par SHA-256) ──
    private java.io.FileOutputStream upOut; private long upLen;
    @android.webkit.JavascriptInterface public synchronized String updBegin(String build) {
      try { java.io.File d = new java.io.File(getFilesDir(), "upd"); d.mkdirs(); if (upOut != null) upOut.close(); upOut = new java.io.FileOutputStream(new java.io.File(d, "app.html.part")); upLen = 0;
        try (java.io.FileOutputStream o = new java.io.FileOutputStream(new java.io.File(d, "build.part"))) { o.write(build.getBytes("UTF-8")); } return "ok"; }
      catch (Exception e) { return "err " + e.getMessage(); }
    }
    @android.webkit.JavascriptInterface public synchronized String updChunk(String b64) {
      try { byte[] b = android.util.Base64.decode(b64, android.util.Base64.NO_WRAP); upOut.write(b); upLen += b.length; return "ok"; } catch (Exception e) { return "err " + e.getMessage(); }
    }
    @android.webkit.JavascriptInterface public synchronized String updEnd(String shaHex, long size) {
      try {
        upOut.close(); upOut = null; java.io.File d = new java.io.File(getFilesDir(), "upd"), part = new java.io.File(d, "app.html.part");
        if (part.length() != size) { part.delete(); return "err taille " + part.length() + " ≠ " + size; }
        java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256"); md.update(readFile(part));
        StringBuilder h = new StringBuilder(); for (byte x : md.digest()) h.append(String.format("%02x", x));
        if (!h.toString().equalsIgnoreCase(shaHex)) { part.delete(); return "err empreinte"; }
        java.io.File app = new java.io.File(d, "app.html"); app.delete(); if (!part.renameTo(app)) return "err renommage";
        new java.io.File(d, "build.part").renameTo(new java.io.File(d, "build.txt"));
        try (java.io.FileOutputStream o = new java.io.FileOutputStream(new java.io.File(d, "apk.txt"))) { o.write(String.valueOf(getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime).getBytes("UTF-8")); }
        new java.io.File(d, "boot.pending").delete(); return "ok";
      } catch (Exception e) { return "err " + e.getMessage(); }
    }
    /** L'interface a bien démarré : la mise à jour est confirmée. */
    @android.webkit.JavascriptInterface public void bootOk() { new java.io.File(getFilesDir(), "upd/boot.pending").delete(); }
    /** Revenir à la version intégrée à l'application. */
    @android.webkit.JavascriptInterface public void updRevert() { java.io.File d = new java.io.File(getFilesDir(), "upd"); new java.io.File(d, "app.html").delete(); new java.io.File(d, "build.txt").delete(); new java.io.File(d, "boot.pending").delete(); }
    @android.webkit.JavascriptInterface public boolean updActive() { return new java.io.File(getFilesDir(), "upd/app.html").exists(); }
    @android.webkit.JavascriptInterface public void setLearned(String csv) { learned.clear(); for (String x : csv.split(",")) try { learned.add(Integer.parseInt(x.trim())); } catch (Exception ignored) {} }
  }
  @Override public boolean dispatchKeyEvent(KeyEvent e) {
    int k = e.getKeyCode();
    if (k == KeyEvent.KEYCODE_POWER || k == KeyEvent.KEYCODE_HOME) return super.dispatchKeyEvent(e);
    if (inmo() && (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN || k == KeyEvent.KEYCODE_VOLUME_MUTE) && !learned.contains(k)) return super.dispatchKeyEvent(e);
    String a = null;
    switch (k) {
      // Volume + : écouter / arrêter ; Volume − : changer de mode (boutons présents sur les lunettes et dans l'émulateur)
      case KeyEvent.KEYCODE_VOLUME_UP: a = "listen"; break;
      case KeyEvent.KEYCODE_VOLUME_DOWN: a = "mode"; break;
      case KeyEvent.KEYCODE_DPAD_UP: case KeyEvent.KEYCODE_PAGE_UP: a = "up"; break;
      case KeyEvent.KEYCODE_DPAD_DOWN: case KeyEvent.KEYCODE_PAGE_DOWN: a = "down"; break;
      case KeyEvent.KEYCODE_DPAD_LEFT: case KeyEvent.KEYCODE_MEDIA_PREVIOUS: a = "left"; break;
      case KeyEvent.KEYCODE_DPAD_RIGHT: case KeyEvent.KEYCODE_MEDIA_NEXT: a = "right"; break;
      case KeyEvent.KEYCODE_DPAD_CENTER: case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_NUMPAD_ENTER: case KeyEvent.KEYCODE_SPACE:
      case KeyEvent.KEYCODE_BUTTON_A: case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: case KeyEvent.KEYCODE_HEADSETHOOK: a = "ok"; break;
      case KeyEvent.KEYCODE_BACK: case KeyEvent.KEYCODE_ESCAPE: case KeyEvent.KEYCODE_BUTTON_B: a = "back"; break;
    }
    if (inmo()) {
      if (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN) a = null;
      boolean mine = a != null || learned.contains(k);
      if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
        final String name = KeyEvent.keyCodeToString(k);
        web.evaluateJavascript("window.basirahKeyRaw?window.basirahKeyRaw(" + k + ",'" + name + "','" + (a == null ? "" : a) + "'):'pass'", v -> { if ("\"exit\"".equals(v)) finish(); });
      }
      return mine || super.dispatchKeyEvent(e);
    }
    if (e.getAction() != KeyEvent.ACTION_DOWN) return a != null || super.dispatchKeyEvent(e);
    if (a == null) { js("window.basirahKey&&window.basirahKey('touche " + k + "')"); return super.dispatchKeyEvent(e); }
    if (a.equals("back")) { web.evaluateJavascript("window.basirahBack?window.basirahBack():false", v -> { if (!"true".equals(v)) finish(); }); return true; }
    js("window.basirahKey&&window.basirahKey('" + a + "')"); return true;
  }
  private void js(String s) { web.evaluateJavascript(s, null); }
  @Override protected void onStop() { if (qn != null) qn.clearBusy(); super.onStop(); }
  @Override protected void onDestroy() { try { if (link != null) link.linkStop(); } catch (Exception ignored) {} try { if (qn != null) qn.clearBusy(); if (asr != null) asr.asrStop(); if (llm != null) llm.close(); if (web != null) web.destroy(); } catch (Exception ignored) {} super.onDestroy(); }
}
