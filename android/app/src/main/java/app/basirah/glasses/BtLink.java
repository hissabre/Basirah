package app.basirah.glasses;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * « BasirahLink » : liaison Bluetooth entre l'application des lunettes et celle du téléphone (sans internet, sans Wi-Fi).
 * Lunettes = serveur qui attend le téléphone ; téléphone = client qui se connecte aux lunettes choisies (appareils déjà appairés).
 * Messages : une ligne JSON par message. Les lunettes gardent leur propre micro (le téléphone n'écoute pas l'imam).
 */
@SuppressLint("MissingPermission")
public final class BtLink {
  static final UUID ID = UUID.fromString("6b1f3c2e-8a4d-4f61-9c2b-b45152a7e901");
  private final Activity act; private final WebView web; private final boolean server;
  private volatile boolean on = false; private volatile String state = "off", peer = "", err = "";
  private volatile BluetoothSocket sock; private volatile BluetoothServerSocket ss; private volatile OutputStream out;
  private Thread th;
  BtLink(Activity a, WebView w, boolean isGlasses) { act = a; web = w; server = isGlasses; }

  private BluetoothAdapter ad() { try { return BluetoothAdapter.getDefaultAdapter(); } catch (Throwable t) { return null; } }
  private boolean perm() {
    if (Build.VERSION.SDK_INT < 31) return true;
    return act.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
  }
  private void js(String fn, String arg) { act.runOnUiThread(() -> { try { web.evaluateJavascript("window." + fn + "&&window." + fn + "(" + JSONObject.quote(arg) + ")", null); } catch (Exception ignored) {} }); }
  private void set(String s, String e) { state = s; if (e != null) err = e; js("__linkState", stateJson()); }
  private String stateJson() {
    JSONObject o = new JSONObject();
    try { BluetoothAdapter a = ad(); o.put("role", server ? "glasses" : "phone"); o.put("state", state); o.put("peer", peer); o.put("err", err);
      o.put("bt", a == null ? "none" : (a.isEnabled() ? "on" : "off")); o.put("perm", perm()); } catch (Exception ignored) {}
    return o.toString();
  }

  @JavascriptInterface public String linkState() { return stateJson(); }

  /** Appareils appairés (côté téléphone, pour choisir ses lunettes). */
  @JavascriptInterface public String linkDevices() {
    JSONArray r = new JSONArray(); BluetoothAdapter a = ad();
    if (a == null || !perm()) return r.toString();
    try { for (BluetoothDevice d : a.getBondedDevices()) { JSONObject o = new JSONObject(); o.put("name", d.getName() == null ? d.getAddress() : d.getName()); o.put("addr", d.getAddress()); r.put(o); } } catch (Throwable ignored) {}
    return r.toString();
  }

  /** Démarre la liaison : lunettes → attendre ; téléphone → se connecter à addr (et réessayer tant que c'est activé). */
  @JavascriptInterface public void linkStart(final String addr) {
    if (Build.VERSION.SDK_INT >= 31 && !perm()) { act.runOnUiThread(() -> act.requestPermissions(new String[]{ Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN }, 9)); set("off", "autorisation Bluetooth demandée : réessayez après avoir accepté"); return; }
    final BluetoothAdapter a = ad(); if (a == null) { set("off", "pas de Bluetooth sur cet appareil"); return; }
    if (!a.isEnabled()) { set("off", "Bluetooth désactivé"); return; }
    linkStop(); on = true;
    th = new Thread(() -> {
      while (on) {
        try {
          BluetoothSocket s;
          if (server) {
            set("waiting", ""); ss = a.listenUsingInsecureRfcommWithServiceRecord("Basirah", ID); s = ss.accept(); try { ss.close(); } catch (Exception ignored) {}
          } else {
            BluetoothDevice d = a.getRemoteDevice(addr); peer = d.getName() == null ? addr : d.getName(); set("connecting", "");
            try { a.cancelDiscovery(); } catch (Throwable ignored) {}
            s = d.createInsecureRfcommSocketToServiceRecord(ID); s.connect();
          }
          sock = s; out = s.getOutputStream();
          BluetoothDevice rd = s.getRemoteDevice(); peer = rd.getName() == null ? rd.getAddress() : rd.getName();
          set("connected", "");
          BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
          String line; while (on && (line = in.readLine()) != null) js("__linkMsg", line);
        } catch (Throwable t) { if (on) set(server ? "waiting" : "retry", String.valueOf(t.getMessage())); }
        closeSock();
        if (on) { try { Thread.sleep(server ? 500 : 4000); } catch (InterruptedException e) { break; } }
      }
    }, "basirah-link");
    th.start();
  }
  private void closeSock() { try { if (sock != null) sock.close(); } catch (Exception ignored) {} sock = null; out = null; }
  @JavascriptInterface public void linkStop() {
    on = false; try { if (ss != null) ss.close(); } catch (Exception ignored) {} closeSock();
    if (th != null) th.interrupt(); th = null; if (!"off".equals(state)) set("off", null);
  }
  /** Envoie un message (une ligne JSON). */
  @JavascriptInterface public boolean linkSend(String json) {
    OutputStream o = out; if (o == null) return false;
    try { synchronized (this) { o.write((json.replace('\n', ' ') + "\n").getBytes(StandardCharsets.UTF_8)); o.flush(); } return true; }
    catch (Throwable t) { closeSock(); return false; }
  }
}
