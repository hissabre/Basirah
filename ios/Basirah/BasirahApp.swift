// Basirah pour iPhone / iPad : la même interface que l'application Android (app.html?phone=1), servie depuis
// l'application par le schéma basirah:// (les Workers et WebAssembly du moteur exigent une vraie origine, pas file://).
// Reconnaissance : moteur WebAssembly (ONNX Runtime Web), entièrement sur l'appareil.
import SwiftUI
import WebKit
import AVFoundation
import UniformTypeIdentifiers

@main
struct BasirahApp: App {
  var body: some Scene { WindowGroup { WebScreen().ignoresSafeArea().background(Color(red: 0.043, green: 0.059, blue: 0.055)) } }
}

struct WebScreen: UIViewRepresentable {
  func makeCoordinator() -> Coordinator { Coordinator() }
  func makeUIView(context: Context) -> WKWebView {
    let cfg = WKWebViewConfiguration()
    cfg.setURLSchemeHandler(LocalFiles(), forURLScheme: "basirah")
    cfg.allowsInlineMediaPlayback = true
    cfg.mediaTypesRequiringUserActionForPlayback = []
    cfg.preferences.javaScriptCanOpenWindowsAutomatically = false
    let web = WKWebView(frame: .zero, configuration: cfg)
    web.isOpaque = false
    web.backgroundColor = UIColor(red: 0.043, green: 0.059, blue: 0.055, alpha: 1)
    web.scrollView.contentInsetAdjustmentBehavior = .never // la page gère les marges (env(safe-area-inset-*))
    web.scrollView.bounces = false
    // journal de la page (erreurs, état du moteur) → journal système : diagnostic et vérification automatique (CI)
    cfg.userContentController.add(context.coordinator, name: "basirahLog")
    let probe = """
    (function(){var L=function(m){try{window.webkit.messageHandlers.basirahLog.postMessage(String(m).slice(0,600))}catch(e){}};
     window.addEventListener('error',function(e){L('ERREUR '+(e.message||e))});
     window.addEventListener('unhandledrejection',function(e){L('ERREUR (promesse) '+((e.reason&&e.reason.message)||e.reason))});
     var last='';setInterval(function(){var s=document.getElementById('ts'),t=document.querySelector('.st,#st');var v=(s?s.textContent:'')+' | '+(t?t.textContent:'');if(v!==last){last=v;L('ETAT '+v)}},1000);})();
    """
    cfg.userContentController.addUserScript(WKUserScript(source: probe, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    web.uiDelegate = context.coordinator
    web.navigationDelegate = context.coordinator
    #if DEBUG
    if #available(iOS 16.4, *) { web.isInspectable = true }
    #endif
    // l'écran reste allumé pendant l'utilisation (prière, récitation)
    UIApplication.shared.isIdleTimerDisabled = true
    try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .allowBluetooth])
    web.load(URLRequest(url: URL(string: "basirah://app/app.html?phone=1&ios=1")!))
    return web
  }
  func updateUIView(_ v: WKWebView, context: Context) {}

  final class Coordinator: NSObject, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { NSLog("BasirahPage %@", String(describing: m.body)) }
    // micro : la page le demande (getUserMedia) ; iOS affiche sa propre autorisation (NSMicrophoneUsageDescription)
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
      decisionHandler(type == .microphone ? .grant : .deny)
    }
    // liens extérieurs (confidentialité, licences) : Safari ; la page de l'application reste en place
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
      guard let u = action.request.url else { return decisionHandler(.cancel) }
      if u.scheme == "basirah" || u.scheme == "about" || u.scheme == "blob" || u.scheme == "data" { return decisionHandler(.allow) }
      if ["http", "https", "mailto"].contains(u.scheme ?? "") { UIApplication.shared.open(u) }
      decisionHandler(.cancel)
    }
    func webView(_ webView: WKWebView, createWebViewWith c: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
      if let u = action.request.url, u.scheme != "basirah" { UIApplication.shared.open(u) }
      return nil
    }
    // la page a planté (mémoire) : on la recharge plutôt que de laisser un écran vide
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
  }
}

/// Sert les fichiers du dossier « www » de l'application sous basirah://app/…
final class LocalFiles: NSObject, WKURLSchemeHandler {
  let root = Bundle.main.resourceURL!.appendingPathComponent("www")
  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url else { return }
    let path = url.path.removingPercentEncoding ?? url.path
    let file = root.appendingPathComponent(path.hasPrefix("/") ? String(path.dropFirst()) : path).standardizedFileURL
    guard file.path.hasPrefix(root.standardizedFileURL.path), let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
      let r = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!
      task.didReceive(r); task.didReceive(Data("introuvable".utf8)); task.didFinish(); return
    }
    let ext = file.pathExtension.lowercased()
    let mime = ext == "wasm" ? "application/wasm" : ext == "mjs" ? "text/javascript" : ext == "onnx" || ext.hasPrefix("part") ? "application/octet-stream"
      : (UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream")
    let r = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                            headerFields: ["Content-Type": mime, "Content-Length": String(data.count), "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"])!
    task.didReceive(r); task.didReceive(data); task.didFinish()
  }
  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
