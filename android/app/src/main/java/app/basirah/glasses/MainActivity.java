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
  /** Étapes en cours (« journal de bord ») : s'il reste au démarrage suivant, l'application s'est arrêtée brutalement
   *  (y compris un plantage dans le code natif, que Java ne voit pas). On note alors les étapes, la raison donnée par
   *  Android et les lignes d'erreur du système. */
  private void abruptStopCheck() {
    java.io.File f = new java.io.File(getFilesDir(), "running.txt"); if (!f.exists()) return;
    StringBuilder r = new StringBuilder("L'application s'est arrêtée brutalement.\nDernières étapes :\n");
    String prevPid = "";
    try { String t = new String(readFile(f), "UTF-8"); String[] ls = t.split("\n"); if (ls.length > 0 && ls[0].startsWith("pid ")) prevPid = ls[0].substring(4).trim(); r.append(t.substring(t.indexOf('\n') + 1)); } catch (Exception ignored) {}
    f.delete();
    // même processus : l'écran a seulement été recréé (« Réessayer », rotation…), ce n'est pas un arrêt
    if (prevPid.equals(String.valueOf(android.os.Process.myPid()))) return;
    if (Build.VERSION.SDK_INT >= 30) try {
      android.app.ActivityManager am = (android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE);
      java.util.List<android.app.ApplicationExitInfo> l = am.getHistoricalProcessExitReasons(getPackageName(), 0, 1);
      if (!l.isEmpty()) { android.app.ApplicationExitInfo x = l.get(0); r.append("\nRaison Android : ").append(x.getReason()).append(" ").append(x.getDescription() == null ? "" : x.getDescription()).append(" (signal/code ").append(x.getStatus()).append(")\n"); }
    } catch (Throwable ignored) {}
    try { // lignes d'erreur du processus précédent encore dans le journal système
      Process lp = Runtime.getRuntime().exec(new String[]{"logcat", "-d", "-v", "threadtime", "-t", "3000"});
      java.io.BufferedReader br = new java.io.BufferedReader(new java.io.InputStreamReader(lp.getInputStream(), "UTF-8"));
      java.util.ArrayDeque<String> keep = new java.util.ArrayDeque<>(); String line;
      while ((line = br.readLine()) != null) {
        String[] c = line.trim().split("\\s+", 7); if (c.length < 6) continue;
        boolean mine = !prevPid.isEmpty() && c[2].equals(prevPid);
        boolean fatal = line.contains(" F ") || line.contains(" DEBUG ") || line.contains("libc") || line.contains("FATAL") || line.contains("backtrace") || line.contains("Abort message");
        if ((mine && (c[4].equals("E") || c[4].equals("F") || c[4].equals("W"))) || (fatal && (mine || line.contains("pid: " + prevPid) || line.contains(" DEBUG ")))) { keep.add(line.length() > 220 ? line.substring(0, 220) : line); if (keep.size() > 45) keep.removeFirst(); }
      }
      lp.destroy();
      if (!keep.isEmpty()) r.append("\nJournal système :\n").append(android.text.TextUtils.join("\n", keep));
    } catch (Throwable ignored) {}
    String out = r.toString(); note(this, out.length() > 5000 ? out.substring(0, 5000) : out);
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
    abruptStopCheck();
    final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
    Thread.setDefaultUncaughtExceptionHandler((th, ex) -> {
      java.io.StringWriter sw = new java.io.StringWriter(); ex.printStackTrace(new java.io.PrintWriter(sw));
      String st = sw.toString(); note(this, "Arrêt de l'application (" + th.getName() + ") : " + st.substring(0, Math.min(1200, st.length())));
      if (prev != null) prev.uncaughtException(th, ex);
    });
    if (phone()) {
      // Téléphone : barres système visibles (heure, batterie), dessin bord à bord (Android 15+) avec marges = barres + encoche + clavier
      getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      web = new WebView(this); web.setBackgroundColor(0xFF0B0F0E);
      barsRoot = new android.widget.FrameLayout(this); barsRoot.setBackgroundColor(0xFF0B0F0E); barsRoot.addView(web, -1, -1); setContentView(barsRoot);
      if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
      if (Build.VERSION.SDK_INT >= 21 && Build.VERSION.SDK_INT < 35) { getWindow().setStatusBarColor(0); getWindow().setNavigationBarColor(0); }
      barsRoot.setOnApplyWindowInsetsListener((v, ins) -> {
        if (Build.VERSION.SDK_INT >= 30) {
          android.graphics.Insets i = ins.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
          v.setPadding(i.left, i.top, i.right, i.bottom);
        } else v.setPadding(ins.getSystemWindowInsetLeft(), ins.getSystemWindowInsetTop(), ins.getSystemWindowInsetRight(), ins.getSystemWindowInsetBottom());
        return ins;
      });
      setBarsLight(false);
    } else {
      getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);
      web = new WebView(this); web.setBackgroundColor(0xFF000000); setContentView(web); immersive();
    }
    // Retour (geste ou bouton) : Android 13+ passe par ce rappel ; la page décide (fermer un panneau…), sinon l'application se ferme
    if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> {
      if (diagOn) { diagRetry(); return; }
      if (web == null) { finish(); return; }
      web.evaluateJavascript("window.basirahBack?window.basirahBack():false", v -> { if (!"true".equals(v)) finish(); });
    });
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
      // Liens extérieurs (confidentialité, licences…) : navigateur du système ; la page de l'application reste en place
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
        android.net.Uri u = req.getUrl(); if (HOST.equals(u.getHost())) return false;
        String s = u.getScheme(); if (!"https".equals(s) && !"http".equals(s) && !"mailto".equals(s)) return true;
        try { startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, u).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) {}
        return true;
      }
      // La page a planté (mémoire) : on la recharge au lieu de fermer l'application
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
        String why = "L'affichage s'est arrêté" + (Build.VERSION.SDK_INT >= 26 && !d.didCrash() ? " (mémoire insuffisante)" : " (plantage)");
        long now = System.currentTimeMillis(); android.content.SharedPreferences sp = getSharedPreferences("diag", 0); long prev = sp.getLong("gone", 0); sp.edit().putLong("gone", now).apply();
        if (now - prev < 90000) { note(MainActivity.this, why + " deux fois de suite : affichage de secours."); try { ((android.view.ViewGroup) v.getParent()).removeView(v); v.destroy(); } catch (Throwable ignored) {} web = null; diagScreen(why + " deux fois de suite."); return true; }
        note(MainActivity.this, why + " et a été relancé."); web = null; recreate(); return true; }
      @Override public void onReceivedError(WebView v, WebResourceRequest req, android.webkit.WebResourceError e) { if (req.isForMainFrame() && Build.VERSION.SDK_INT >= 23) consoleErr("Chargement de la page impossible : " + e.getDescription()); }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage m) {
        if (m.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.ERROR) consoleErr(m.message() + " (ligne " + m.lineNumber() + ")");
        return super.onConsoleMessage(m);
      }
      @Override public void onPermissionRequest(PermissionRequest req) {
        runOnUiThread(() -> {
          if (Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) req.grant(req.getResources());
          else { pending = req; logInput("demande d'autorisation du micro affichée"); try { new Keys().hist("Demande d'autorisation du micro affichée (fenêtre d'Android)."); } catch (Throwable ignored) {}
            js("window.basirahPermAsk&&window.basirahPermAsk()"); requestPermissions(new String[]{ Manifest.permission.RECORD_AUDIO }, 7); }
        });
      }
    });
    // L'autorisation du micro n'est plus demandée au démarrage : la fenêtre d'Android peut être invisible sur des lunettes
    // et bloquer toutes les touches. Elle est demandée au premier « Écouter » (onPermissionRequest ci-dessus).
    WebView.setWebContentsDebuggingEnabled(true); // version d'essai : permet le test automatique sur émulateur
    llm = new Llm(this, web); web.addJavascriptInterface(llm, "BasirahLlm");
    asr = new KhutbahAsr(this, web); web.addJavascriptInterface(asr, "BasirahAsr");
    qn = new QuranNative(this, web); web.addJavascriptInterface(qn, "BasirahQuran");
    web.addJavascriptInterface(new Keys(), "BasirahKeys");
    link = new BtLink(this, web, !phone()); web.addJavascriptInterface(link, "BasirahLink");
    web.loadUrl(getString(R.string.start_url));
    pageReady = false; final WebView started = web;
    new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> { if (!pageReady && web == started && !isFinishing()) diagScreen("L'interface n'a pas démarré après 40 secondes."); }, 40000);
    // Sonde automatique : 15 s après le démarrage, l'écran montre-t-il vraiment quelque chose ? Sinon, écran de secours.
    new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(this::probeScreen, 15000);
  }
  static final String PROBE = "(function(){try{var o={},W=innerWidth,H=innerHeight;o.ua=navigator.userAgent;o.vue=W+'x'+H+' x'+devicePixelRatio;o.html=document.documentElement.className;o.body=document.body?document.body.className:'(pas de body)';var S=window.CSS&&CSS.supports;o.css={min:!!(S&&CSS.supports('width','min(1px,2px)')),clamp:!!(S&&CSS.supports('width','clamp(1px,2px,3px)')),dvh:!!(S&&CSS.supports('height','1dvh')),inset:!!(S&&CSS.supports('inset','0')),gap:!!(S&&CSS.supports('gap','1px')),aspect:!!(S&&CSS.supports('aspect-ratio','1'))};o.fn={key:typeof window.basirahKey,back:typeof window.basirahBack};var n=0,list=[],all=document.body?document.body.getElementsByTagName('*'):[];for(var i=0;i<all.length&&list.length<25;i++){var e=all[i],t='';for(var c=e.firstChild;c;c=c.nextSibling)if(c.nodeType===3)t+=c.nodeValue;t=t.replace(/\\s+/g,' ').trim();if(!t)continue;var r=e.getBoundingClientRect(),cs=getComputedStyle(e);var vis=r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<W&&r.top<H&&cs.visibility!=='hidden'&&cs.display!=='none'&&parseFloat(cs.opacity)>0.05;if(!vis)continue;var hidden=false;for(var p=e;p&&p!==document.body;p=p.parentElement){var ps=getComputedStyle(p);if(ps.display==='none'||ps.visibility==='hidden'||parseFloat(ps.opacity)<0.05){hidden=true;break}}if(hidden)continue;n+=t.length;list.push((e.id?'#'+e.id:e.tagName.toLowerCase()+(e.className&&e.className.baseVal===undefined?'.'+String(e.className).split(' ')[0]:''))+' ['+Math.round(r.left)+','+Math.round(r.top)+' '+Math.round(r.width)+'x'+Math.round(r.height)+' '+cs.color+' '+cs.fontSize+'] '+t.slice(0,50))}o.texteVisible=n;o.elements=list;return JSON.stringify(o)}catch(x){return 'ERREUR SONDE '+x}})()";
  volatile String probeText = ""; private final java.util.ArrayDeque<String> inputLog = new java.util.ArrayDeque<>();
  void logInput(String t) { synchronized (inputLog) { inputLog.add(new java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date()) + " " + t); if (inputLog.size() > 25) inputLog.removeFirst(); } }
  String screenDesc() { android.util.DisplayMetrics dm = new android.util.DisplayMetrics(); getWindowManager().getDefaultDisplay().getRealMetrics(dm); return dm.widthPixels + "×" + dm.heightPixels + " (" + dm.densityDpi + " dpi)"; }
  /** Petite image texte de ce que la vue dessine : 48 colonnes, une ligne par tranche. */
  String snapshot(View v) {
    try {
      int W = v.getWidth(), H = v.getHeight(); if (W <= 0 || H <= 0) return "(vue vide : " + W + "×" + H + ")";
      int cols = 48, rows = Math.max(6, Math.min(24, Math.round(cols * H / (float) W / 2f)));
      android.graphics.Bitmap b = android.graphics.Bitmap.createBitmap(cols * 4, rows * 8, android.graphics.Bitmap.Config.ARGB_8888);
      android.graphics.Canvas c = new android.graphics.Canvas(b); c.scale(cols * 4f / W, rows * 8f / H); v.draw(c);
      StringBuilder o = new StringBuilder(); int lit = 0;
      for (int r = 0; r < rows; r++) { for (int q = 0; q < cols; q++) { int m = 0; for (int y = r * 8; y < r * 8 + 8; y++) for (int x = q * 4; x < q * 4 + 4; x++) { int px = b.getPixel(x, y); m = Math.max(m, Math.max(android.graphics.Color.red(px), Math.max(android.graphics.Color.green(px), android.graphics.Color.blue(px)))); } char ch = m > 140 ? '#' : m > 60 ? '+' : m > 20 ? ':' : '.'; if (ch != '.') lit++; o.append(ch); } o.append('\n'); }
      b.recycle(); return o + "(" + lit + " cases allumées sur " + cols * rows + ")";
    } catch (Throwable t) { return "(capture impossible : " + t + ")"; }
  }
  void probeScreen() {
    if (web == null || diagOn || isFinishing()) return; final WebView w = web; final boolean[] answered = { false };
    w.evaluateJavascript(PROBE, v -> {
      answered[0] = true; String t = v == null ? "" : v;
      try { if (t.startsWith("\"")) t = new org.json.JSONTokener(t).nextValue().toString(); } catch (Throwable ignored) {}
      probeText = t + "\nTailles : écran " + screenDesc() + " · vue " + w.getWidth() + "×" + w.getHeight() + " · échelle page " + w.getScale() + "\nCe que l'application dessine (# = clair, . = sombre) :\n" + snapshot(w);
      try { new Keys().hist("Sonde de démarrage :\n" + probeText); } catch (Throwable ignored) {}
      int vis = -1; try { vis = new org.json.JSONObject(t).optInt("texteVisible", -1); } catch (Throwable ignored) {}
      if (inmo() && vis >= 4 && probeText.contains("(0 cases allumées")) diagScreen("L'interface a du texte mais rien n'est dessiné à l'écran (détection automatique).");
      else if (vis >= 0 && vis < 4) diagScreen("L'écran de l'interface reste vide (aucun texte visible après 15 s : détection automatique).");
      else if (vis < 0) diagScreen("L'interface ne répond pas correctement (sonde : " + (t.length() > 120 ? t.substring(0, 120) : t) + ").");
    });
    new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> { if (!answered[0] && web == w) diagScreen("L'interface est figée (pas de réponse en 5 s)."); }, 5000);
  }
  // ── Écran de secours, sans la page : montre pourquoi l'application ne démarre pas et permet d'envoyer le rapport ──
  volatile boolean pageReady = false; private final StringBuilder consoleErrs = new StringBuilder(); private String diagText = ""; private boolean diagOn = false;
  void consoleErr(String t) { synchronized (consoleErrs) { if (consoleErrs.length() < 3000) consoleErrs.append(t.length() > 400 ? t.substring(0, 400) : t).append('\n'); } }
  String diagReport(String why) {
    StringBuilder r = new StringBuilder("Basirah · rapport de démarrage\n").append(why).append("\n\n");
    try { r.append(new Keys().deviceSpecs()).append("\n"); } catch (Throwable ignored) {}
    synchronized (consoleErrs) { r.append("\nErreurs de la page :\n").append(consoleErrs.length() > 0 ? consoleErrs : "aucune\n"); }
    if (!probeText.isEmpty()) r.append("\nÉtat de l'écran (sonde) :\n").append(probeText.length() > 3000 ? probeText.substring(0, 3000) : probeText).append("\n");
    synchronized (inputLog) { r.append("\nBoutons et touchers reçus :\n").append(inputLog.isEmpty() ? "aucun\n" : android.text.TextUtils.join("\n", inputLog) + "\n"); }
    try { java.io.File h = new java.io.File(getFilesDir(), "crash-history.txt"); if (h.exists()) { String t = new String(readFile(h), "UTF-8"); r.append("\nIncidents :\n").append(t.length() > 2500 ? t.substring(0, 2500) : t); } } catch (Throwable ignored) {}
    return r.toString();
  }
  void diagScreen(String why) {
    runOnUiThread(() -> {
      if (diagOn) return; diagOn = true; diagAt = android.os.SystemClock.uptimeMillis(); diagText = why; final boolean asked = why.startsWith("Rapport demandé"); if (!asked) note(this, why);
      android.widget.LinearLayout col = new android.widget.LinearLayout(this); col.setOrientation(android.widget.LinearLayout.VERTICAL); col.setBackgroundColor(0xFF000000); col.setPadding(28, 20, 28, 20);
      android.widget.TextView hd = new android.widget.TextView(this); hd.setText(asked ? "Rapport Basirah" : "Basirah ne démarre pas"); hd.setTextColor(0xFFFFD27A); hd.setTextSize(20); col.addView(hd);
      android.widget.TextView hint = new android.widget.TextView(this); hint.setText("OK (toucher la branche) : envoyer ce rapport (WhatsApp, e-mail…) · Retour : réessayer · ou photographiez l'écran"); hint.setTextColor(0xFFFFD27A); hint.setTextSize(13); col.addView(hint);
      android.widget.ScrollView sv = new android.widget.ScrollView(this); android.widget.TextView body = new android.widget.TextView(this);
      body.setText("Préparation du rapport…\n\n" + why); body.setTextColor(0xFFFFFFFF);
      // le rapport (appareil, journaux) est assemblé hors du fil de l'écran : l'écran s'affiche tout de suite, même sur un appareil lent
      new Thread(() -> { final String full = diagReport(why); runOnUiThread(() -> { diagText = full; body.setText(full); }); }, "basirah-rapport").start(); body.setTextSize(11); body.setTypeface(android.graphics.Typeface.MONOSPACE); sv.addView(body);
      col.addView(sv, new android.widget.LinearLayout.LayoutParams(-1, 0, 1f));
      android.widget.LinearLayout row = new android.widget.LinearLayout(this);
      android.widget.Button send = new android.widget.Button(this); send.setText("Envoyer le rapport"); send.setOnClickListener(x -> diagShare()); row.addView(send);
      android.widget.Button retry = new android.widget.Button(this); retry.setText("Réessayer"); retry.setOnClickListener(x -> diagRetry()); row.addView(retry);
      col.addView(row); setContentView(col); send.requestFocus();
    });
  }
  private void diagShare() { if (!new Keys().share(diagText)) android.widget.Toast.makeText(this, "Aucune application pour l'envoyer : photographiez l'écran", android.widget.Toast.LENGTH_LONG).show(); }
  private void diagRetry() { getSharedPreferences("diag", 0).edit().putLong("gone", 0).apply(); diagOn = false; recreate(); }
  private static String mime(String p) {
    p = p.toLowerCase();
    if (p.endsWith(".html")) return "text/html"; if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
    if (p.endsWith(".wasm")) return "application/wasm"; if (p.endsWith(".json")) return "application/json"; if (p.endsWith(".txt")) return "text/plain";
    return "application/octet-stream";
  }
  @Override public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
    boolean ok = res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED; logInput("autorisation du micro : " + (ok ? "accordée" : "refusée"));
    try { new Keys().hist("Autorisation du micro " + (ok ? "accordée." : "refusée.")); } catch (Throwable ignored) {}
    if (pending != null) { if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) pending.grant(pending.getResources()); else pending.deny(); pending = null; }
  }
  private void immersive() {
    if (phone()) return;
    View dv = web != null ? web : getWindow().getDecorView(); dv.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
  }
  /** Icônes des barres système sombres (thème clair) ou claires (thème sombre). */
  void setBarsLight(boolean light) {
    if (Build.VERSION.SDK_INT >= 30) {
      android.view.WindowInsetsController c = getWindow().getInsetsController(); if (c == null) return;
      int m = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
      c.setSystemBarsAppearance(light ? m : 0, m);
    } else if (Build.VERSION.SDK_INT >= 23) {
      View d = getWindow().getDecorView(); int f = d.getSystemUiVisibility();
      d.setSystemUiVisibility(light ? (f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) : (f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR));
    }
  }
  @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) immersive(); }

  /** Anneau / pavé tactile / télécommande : chaque touche devient une commande de la page. Les touches inconnues sont signalées (Aide). */
  // INMO Air 2 : touches brutes envoyées à la page (apprentissage des boutons de l'anneau et du pavé) ; le volume reste au système
  private boolean inmo() { return getPackageName().endsWith(".inmo"); }
  /** Application téléphone (app.basirah.quran) : décidé par la page de départ, pas par le nom du paquet. */
  boolean phone() { return getString(R.string.start_url).contains("phone=1"); }
  private android.widget.FrameLayout barsRoot;
  private final java.util.Set<Integer> learned = java.util.Collections.synchronizedSet(new java.util.HashSet<>());
  final class Keys {
    @android.webkit.JavascriptInterface public boolean isPhone() { return phone(); }
    @android.webkit.JavascriptInterface public String appVersion() { try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return ""; } }
    /** Couleur de fond du thème (#rrggbb) derrière les barres système, et icônes adaptées (téléphone). */
    @android.webkit.JavascriptInterface public void setBars(String color, boolean light) {
      if (!phone()) return; final int c; try { c = android.graphics.Color.parseColor(color.trim()); } catch (Throwable e) { return; }
      runOnUiThread(() -> { if (barsRoot != null) barsRoot.setBackgroundColor(c); if (web != null) web.setBackgroundColor(c); setBarsLight(light); });
    }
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
    /** Fiche technique complète de l'appareil (texte), jointe à chaque rapport : de quoi adapter le code à ce matériel. */
    @android.webkit.JavascriptInterface public String deviceSpecs() {
      StringBuilder r = new StringBuilder();
      java.util.function.BiConsumer<String, Object> p = (k, v) -> r.append(k).append(" : ").append(v).append('\n');
      try {
        r.append("— Appareil —\n");
        p.accept("Fabricant / marque / modèle", Build.MANUFACTURER + " / " + Build.BRAND + " / " + Build.MODEL);
        p.accept("Appareil / produit / carte / matériel", Build.DEVICE + " / " + Build.PRODUCT + " / " + Build.BOARD + " / " + Build.HARDWARE);
        if (Build.VERSION.SDK_INT >= 31) p.accept("Puce (SoC)", Build.SOC_MANUFACTURER + " " + Build.SOC_MODEL);
        p.accept("Système", "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")" + (Build.VERSION.SDK_INT >= 23 ? " · correctif sécurité " + Build.VERSION.SECURITY_PATCH : ""));
        p.accept("Version du système", Build.DISPLAY + " · " + Build.VERSION.INCREMENTAL + " · " + Build.TYPE + "/" + Build.TAGS);
        p.accept("Empreinte", Build.FINGERPRINT);
        r.append("— Processeur —\n");
        p.accept("Architectures", android.text.TextUtils.join(", ", Build.SUPPORTED_ABIS) + " (32 bits : " + android.text.TextUtils.join(", ", Build.SUPPORTED_32_BIT_ABIS) + " · 64 bits : " + android.text.TextUtils.join(", ", Build.SUPPORTED_64_BIT_ABIS) + ")");
        p.accept("Application lancée en", (android.os.Process.is64Bit() ? "64" : "32") + " bits");
        int n = Runtime.getRuntime().availableProcessors(); StringBuilder f = new StringBuilder();
        for (int i = 0; i < n; i++) { try { f.append(Long.parseLong(new String(readFile(new java.io.File("/sys/devices/system/cpu/cpu" + i + "/cpufreq/cpuinfo_max_freq")), "UTF-8").trim()) / 1000).append(i < n - 1 ? "/" : ""); } catch (Throwable t) { f.append("?").append(i < n - 1 ? "/" : ""); } }
        p.accept("Cœurs / fréquences max (MHz)", n + " / " + f);
        try { String ci = new String(readFile(new java.io.File("/proc/cpuinfo")), "UTF-8"); for (String l : ci.split("\n")) { String k = l.split(":")[0].trim(); if (k.equals("Hardware") || k.equals("Processor") || k.equals("model name") || k.equals("Features") || k.equals("CPU part") || k.equals("CPU implementer")) { if (r.indexOf(k + " (cpuinfo)") < 0) p.accept(k + " (cpuinfo)", l.substring(l.indexOf(':') + 1).trim()); } } } catch (Throwable ignored) {}
        r.append("— Mémoire et stockage —\n");
        android.app.ActivityManager am = (android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE); android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo(); am.getMemoryInfo(mi);
        p.accept("RAM totale / libre / seuil bas", mi.totalMem / 1048576 + " / " + mi.availMem / 1048576 + " / " + mi.threshold / 1048576 + " Mo" + (mi.lowMemory ? " (MÉMOIRE BASSE)" : ""));
        p.accept("Mémoire par application (normale / grande)", am.getMemoryClass() + " / " + am.getLargeMemoryClass() + " Mo" + (am.isLowRamDevice() ? " · appareil « faible RAM »" : ""));
        Runtime rt = Runtime.getRuntime(); p.accept("Mémoire Java de l'application (utilisée / max)", (rt.totalMemory() - rt.freeMemory()) / 1048576 + " / " + rt.maxMemory() / 1048576 + " Mo");
        android.os.StatFs sf = new android.os.StatFs(getFilesDir().getPath()); p.accept("Stockage libre / total", sf.getAvailableBytes() / 1048576 + " / " + sf.getTotalBytes() / 1048576 + " Mo");
        r.append("— Écran —\n");
        android.util.DisplayMetrics dm = new android.util.DisplayMetrics(); getWindowManager().getDefaultDisplay().getRealMetrics(dm);
        p.accept("Résolution / densité", dm.widthPixels + "×" + dm.heightPixels + " px · " + dm.densityDpi + " dpi (×" + dm.density + ") · police ×" + getResources().getConfiguration().fontScale);
        p.accept("Rafraîchissement", getWindowManager().getDefaultDisplay().getRefreshRate() + " Hz");
        if (web != null) p.accept("Zone d'affichage de l'appli", web.getWidth() + "×" + web.getHeight() + " px");
        android.content.pm.ConfigurationInfo gl = am.getDeviceConfigurationInfo(); p.accept("OpenGL ES", gl.getGlEsVersion());
        r.append("— Affichage web (moteur de l'interface) —\n");
        android.content.pm.PackageInfo wv = Build.VERSION.SDK_INT >= 26 ? WebView.getCurrentWebViewPackage() : null; p.accept("WebView", wv == null ? "?" : wv.packageName + " " + wv.versionName);
        try { p.accept("Agent", WebSettings.getDefaultUserAgent(MainActivity.this)); } catch (Throwable ignored) {}
        r.append("— Son —\n");
        android.media.AudioManager au = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
        p.accept("Micro présent", getPackageManager().hasSystemFeature(PackageManager.FEATURE_MICROPHONE) + " · permission micro " + (Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED ? "accordée" : "NON accordée"));
        p.accept("Fréquence native / taille de tampon", au.getProperty(android.media.AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE) + " Hz / " + au.getProperty(android.media.AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER));
        if (Build.VERSION.SDK_INT >= 23) { StringBuilder mics = new StringBuilder(); for (android.media.AudioDeviceInfo d : au.getDevices(android.media.AudioManager.GET_DEVICES_INPUTS)) mics.append(d.getProductName()).append(" (type ").append(d.getType()).append(", ").append(java.util.Arrays.toString(d.getSampleRates())).append(" Hz) "); p.accept("Entrées audio", mics.length() > 0 ? mics : "aucune"); }
        p.accept("Volume musique", au.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) + "/" + au.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC));
        r.append("— Boutons, anneau et pavé tactile —\n");
        for (int id : android.view.InputDevice.getDeviceIds()) { android.view.InputDevice d = android.view.InputDevice.getDevice(id); if (d == null) continue; p.accept("Entrée « " + d.getName() + " »", "sources 0x" + Integer.toHexString(d.getSources()) + (d.isVirtual() ? " · virtuelle" : "") + " · clavier " + d.getKeyboardType() + (Build.VERSION.SDK_INT >= 29 ? (d.isExternal() ? " · externe" : " · interne") : "")); }
        r.append("— Bluetooth, réseau, capteurs —\n");
        android.bluetooth.BluetoothAdapter bt = android.bluetooth.BluetoothAdapter.getDefaultAdapter(); p.accept("Bluetooth", bt == null ? "absent" : (bt.isEnabled() ? "activé" : "désactivé") + " · BLE " + getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE));
        android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE); android.net.NetworkInfo ni = cm.getActiveNetworkInfo(); p.accept("Réseau", ni == null ? "aucun (hors ligne)" : ni.getTypeName() + (ni.isConnected() ? " connecté" : ""));
        android.hardware.SensorManager sm = (android.hardware.SensorManager) getSystemService(SENSOR_SERVICE); StringBuilder se = new StringBuilder(); for (android.hardware.Sensor x : sm.getSensorList(android.hardware.Sensor.TYPE_ALL)) se.append(x.getName()).append("; "); p.accept("Capteurs", se.length() > 0 ? se : "aucun");
        p.accept("Caméra", getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY));
        r.append("— État —\n");
        android.content.Intent bat = registerReceiver(null, new android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED));
        if (bat != null) p.accept("Batterie", bat.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1) * 100 / Math.max(1, bat.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, 100)) + " % · " + bat.getIntExtra(android.os.BatteryManager.EXTRA_TEMPERATURE, 0) / 10.0 + " °C" + (bat.getIntExtra(android.os.BatteryManager.EXTRA_PLUGGED, 0) != 0 ? " · en charge" : ""));
        if (Build.VERSION.SDK_INT >= 29) { android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE); p.accept("Chauffe (0 = normale)", pm.getCurrentThermalStatus()); }
        p.accept("Allumé depuis", android.os.SystemClock.elapsedRealtime() / 60000 + " min");
        p.accept("Langue / fuseau", java.util.Locale.getDefault() + " / " + java.util.TimeZone.getDefault().getID());
        r.append("— Application —\n");
        android.content.pm.PackageInfo me = getPackageManager().getPackageInfo(getPackageName(), 0); p.accept("Application", getPackageName() + " " + me.versionName + " (" + me.versionCode + ")");
        p.accept("Bibliothèques natives", android.text.TextUtils.join(", ", new java.io.File(getApplicationInfo().nativeLibraryDir).list() == null ? new String[0] : new java.io.File(getApplicationInfo().nativeLibraryDir).list()));
        p.accept("Interface reçue du téléphone", new java.io.File(getFilesDir(), "upd/app.html").exists() ? "oui" : "non");
      } catch (Throwable t) { r.append("(fiche incomplète : ").append(t).append(")\n"); }
      return r.toString();
    }
    /** Historique des incidents (conservé, les 8 derniers). */
    @android.webkit.JavascriptInterface public String crashHistory() { try { java.io.File f = new java.io.File(getFilesDir(), "crash-history.txt"); return f.exists() ? new String(readFile(f), "UTF-8") : ""; } catch (Throwable t) { return ""; } }
    /** Étape franchie (écoute, moteur, micro…) : gardée tant que l'écoute dure, pour savoir où un plantage s'est produit. */
    @android.webkit.JavascriptInterface public synchronized void mark(String step) {
      try { java.io.File f = new java.io.File(getFilesDir(), "running.txt"); String old = f.exists() ? new String(readFile(f), "UTF-8") : "";
        String body = old.startsWith("pid ") ? old.substring(old.indexOf('\n') + 1) : ""; String[] ls = body.split("\n");
        StringBuilder b = new StringBuilder(); for (int i = Math.max(0, ls.length - 14); i < ls.length; i++) if (!ls[i].isEmpty()) b.append(ls[i]).append('\n');
        b.append(new java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date())).append("  ").append(step).append('\n');
        try (java.io.FileOutputStream o = new java.io.FileOutputStream(f)) { o.write(("pid " + android.os.Process.myPid() + "\n" + b).getBytes("UTF-8")); }
      } catch (Exception ignored) {}
    }
    /** Écoute arrêtée normalement : plus d'étapes à surveiller. */
    @android.webkit.JavascriptInterface public void markClear() { new java.io.File(getFilesDir(), "running.txt").delete(); }
    /** Erreur de l'interface : ajoutée à l'historique sans l'afficher. */
    @android.webkit.JavascriptInterface public void hist(String t) {
      try { java.io.File h = new java.io.File(getFilesDir(), "crash-history.txt"); String old = h.exists() ? new String(readFile(h), "UTF-8") : "";
        String all = new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.ROOT).format(new java.util.Date()) + "  " + t + "\n\n" + old; if (all.length() > 12000) all = all.substring(0, 12000);
        try (java.io.FileOutputStream o = new java.io.FileOutputStream(h)) { o.write(all.getBytes("UTF-8")); } } catch (Exception ignored) {}
    }
    /** Envoyer un texte par WhatsApp, e-mail, SMS… (feuille de partage d'Android). */
    @android.webkit.JavascriptInterface public boolean share(String text) {
      try { android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_SEND); i.setType("text/plain"); i.putExtra(android.content.Intent.EXTRA_SUBJECT, "Basirah : rapport d'incident"); i.putExtra(android.content.Intent.EXTRA_TEXT, text);
        android.content.Intent c = android.content.Intent.createChooser(i, "Envoyer le rapport"); c.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
        if (i.resolveActivity(getPackageManager()) == null) return false; runOnUiThread(() -> startActivity(c)); return true; } catch (Throwable t) { return false; }
    }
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
    /** L'écran des lunettes (ou du téléphone) est affiché : pas besoin de l'écran de secours. */
    @android.webkit.JavascriptInterface public void ready() { pageReady = true; }
    /** L'interface a bien démarré : la mise à jour est confirmée. */
    @android.webkit.JavascriptInterface public void bootOk() { new java.io.File(getFilesDir(), "upd/boot.pending").delete(); }
    /** Revenir à la version intégrée à l'application. */
    @android.webkit.JavascriptInterface public void updRevert() { java.io.File d = new java.io.File(getFilesDir(), "upd"); new java.io.File(d, "app.html").delete(); new java.io.File(d, "build.txt").delete(); new java.io.File(d, "boot.pending").delete(); }
    @android.webkit.JavascriptInterface public boolean updActive() { return new java.io.File(getFilesDir(), "upd/app.html").exists(); }
    @android.webkit.JavascriptInterface public void setLearned(String csv) { learned.clear(); for (String x : csv.split(",")) try { learned.add(Integer.parseInt(x.trim())); } catch (Exception ignored) {} }
  }
  private long diagAt = 0;
  private boolean diagKey(android.view.KeyEvent e) {
    if (!diagOn) return false; int c = e.getKeyCode();
    if (android.os.SystemClock.uptimeMillis() - diagAt < 1200 && c != android.view.KeyEvent.KEYCODE_VOLUME_UP && c != android.view.KeyEvent.KEYCODE_VOLUME_DOWN) return true; // l'appui qui a ouvert l'écran ne l'envoie pas
    if (c == android.view.KeyEvent.KEYCODE_VOLUME_UP || c == android.view.KeyEvent.KEYCODE_VOLUME_DOWN) return false;
    if (e.getAction() == android.view.KeyEvent.ACTION_UP) { if (c == android.view.KeyEvent.KEYCODE_BACK || c == android.view.KeyEvent.KEYCODE_ESCAPE) diagRetry(); else if (c == android.view.KeyEvent.KEYCODE_DPAD_CENTER || c == android.view.KeyEvent.KEYCODE_ENTER) diagShare(); else return false; }
    return c == android.view.KeyEvent.KEYCODE_BACK || c == android.view.KeyEvent.KEYCODE_ESCAPE || c == android.view.KeyEvent.KEYCODE_DPAD_CENTER || c == android.view.KeyEvent.KEYCODE_ENTER;
  }
  private long[] taps = new long[6]; private int tapN = 0;
  /** 6 appuis en moins de 3 s : ouvrir le rapport (geste volontaire, jamais fait en usage normal). */
  private boolean tapBurst() { long now = android.os.SystemClock.uptimeMillis(); taps[tapN++ % 6] = now; return tapN >= 6 && now - taps[tapN % 6] < 3000; }
  /** Action envoyée à l'interface comme une touche (bague en mode souris, etc.). */
  private void sendAction(String a) {
    if (web == null) return;
    if (a.equals("back")) { web.evaluateJavascript("window.basirahBack?window.basirahBack():false", v -> { if (!"true".equals(v)) finish(); }); return; }
    js("window.basirahKey&&window.basirahKey('" + a + "')");
  }
  private long lastScroll = 0;
  // Bague INMO Ring 2 en « mode souris » (maintenir Retour sur la bague change de mode) : le clic OK arrive comme un
  // clic de souris, pas comme une touche. Clic = OK, clic droit = Retour, molette = haut/bas.
  private boolean mouseAsKeys(android.view.MotionEvent e) {
    if (diagOn || web == null || !e.isFromSource(android.view.InputDevice.SOURCE_MOUSE)) return false;
    int act = e.getActionMasked();
    if (act == android.view.MotionEvent.ACTION_DOWN) { boolean right = (e.getButtonState() & android.view.MotionEvent.BUTTON_SECONDARY) != 0; logInput("clic souris " + (right ? "droit" : "gauche")); if (!right && tapBurst()) { tapN = 0; diagScreen("Rapport demandé (6 clics rapides)."); return true; } sendAction(right ? "back" : "ok"); return true; }
    if (act == android.view.MotionEvent.ACTION_SCROLL) { long now = android.os.SystemClock.uptimeMillis(); if (now - lastScroll > 250) { lastScroll = now; float v = e.getAxisValue(android.view.MotionEvent.AXIS_VSCROLL); if (v != 0) sendAction(v > 0 ? "up" : "down"); } return true; }
    return act != android.view.MotionEvent.ACTION_HOVER_MOVE && act != android.view.MotionEvent.ACTION_HOVER_ENTER && act != android.view.MotionEvent.ACTION_HOVER_EXIT;
  }
  @Override public boolean dispatchTouchEvent(android.view.MotionEvent e) {
    if (mouseAsKeys(e)) return true;
    if (e.getActionMasked() == android.view.MotionEvent.ACTION_DOWN) { logInput("toucher " + Math.round(e.getX()) + "," + Math.round(e.getY()) + " source 0x" + Integer.toHexString(e.getSource())); if (!diagOn && tapBurst()) { tapN = 0; diagScreen("Rapport demandé (6 touchers rapides)."); return true; } }
    return super.dispatchTouchEvent(e);
  }
  @Override public boolean dispatchGenericMotionEvent(android.view.MotionEvent e) { if (e.getActionMasked() != android.view.MotionEvent.ACTION_HOVER_MOVE && mouseAsKeys(e)) return true; if (e.getActionMasked() == android.view.MotionEvent.ACTION_HOVER_MOVE) return super.dispatchGenericMotionEvent(e); logInput("mouvement " + android.view.MotionEvent.actionToString(e.getAction()) + " source 0x" + Integer.toHexString(e.getSource())); return super.dispatchGenericMotionEvent(e); }
  @Override public boolean dispatchKeyEvent(KeyEvent e) {
    if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) logInput("touche " + KeyEvent.keyCodeToString(e.getKeyCode()) + " (" + e.getKeyCode() + ") source 0x" + Integer.toHexString(e.getSource()));
    if (!diagOn && web != null && e.getAction() == KeyEvent.ACTION_DOWN) {
      boolean okKey = e.getKeyCode() == KeyEvent.KEYCODE_DPAD_CENTER || e.getKeyCode() == KeyEvent.KEYCODE_ENTER;
      if (okKey && e.getRepeatCount() == 0 && tapBurst()) { tapN = 0; diagScreen("Rapport demandé (6 appuis rapides sur OK)."); return true; }
      if (okKey && e.getRepeatCount() == 15) { diagScreen("Rapport demandé (bouton maintenu)."); return true; }
    }
    if (diagOn || web == null) return diagKey(e) || super.dispatchKeyEvent(e);
    int k = e.getKeyCode();
    if (k == KeyEvent.KEYCODE_POWER || k == KeyEvent.KEYCODE_HOME) return super.dispatchKeyEvent(e);
    if (phone() && (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN || k == KeyEvent.KEYCODE_VOLUME_MUTE)) return super.dispatchKeyEvent(e); // téléphone : volume normal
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
      // INMO Air 2, pavé tactile de la branche droite (doc INMO) : appui long 1 doigt = 289, appui long 2 doigts = 290
      case 289: a = "mode"; break;
    }
    if (k == 290 && e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) { diagScreen("Rapport demandé (appui long à deux doigts)."); return true; }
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
  private void js(String s) { if (web != null) web.evaluateJavascript(s, null); }
  @Override protected void onStop() { if (qn != null) qn.clearBusy(); super.onStop(); }
  @Override protected void onDestroy() { try { if (link != null) link.linkStop(); } catch (Exception ignored) {} try { if (qn != null) qn.clearBusy(); if (asr != null) asr.asrStop(); if (llm != null) llm.close(); if (web != null) web.destroy(); } catch (Exception ignored) {} super.onDestroy(); }
}
