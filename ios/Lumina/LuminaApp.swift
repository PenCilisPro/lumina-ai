import SwiftUI
import WebKit

/// Lumina for iOS is the Lumina web app, full screen, so it looks and
/// works exactly like the mobile website (Chat, Lumina Code, Lumina Bot,
/// languages, settings): one design, kept in one place.
@main
struct LuminaApp: App {
    var body: some Scene {
        WindowGroup {
            WebAppScreen()
        }
    }
}

enum WebApp {
    /// Where the app lives. index.html sends signed-out users to sign in.
    static let start = URL(string: "https://lumina-ai-sooty-nine.vercel.app/index.html")!
    static var host: String { start.host() ?? "" }

    /// The web app's own background (#212121 dark, white light), shown
    /// behind the page so there is no white flash while it loads.
    static let background = Color(uiColor: UIColor { t in
        t.userInterfaceStyle == .dark
            ? UIColor(red: 0x21 / 255, green: 0x21 / 255, blue: 0x21 / 255, alpha: 1)
            : .white
    })
}

struct WebAppScreen: View {
    @State private var model = WebModel()

    var body: some View {
        ZStack {
            WebApp.background.ignoresSafeArea()
            WebView(webView: model.webView)
                .ignoresSafeArea()           // the page handles notch, home bar and keyboard itself
                .opacity(model.hasLoaded ? 1 : 0)
            if model.failed {
                VStack(spacing: 14) {
                    Image(systemName: "wifi.exclamationmark")
                        .font(.system(size: 34))
                        .foregroundStyle(.secondary)
                    Text("Couldn't reach Lumina. Please try again.")
                        .multilineTextAlignment(.center)
                    Button("Try again") { model.retry() }
                        .buttonStyle(.borderedProminent)
                }
                .padding(32)
            } else if !model.hasLoaded {
                ProgressView()
            }
        }
        .animation(.easeOut(duration: 0.2), value: model.hasLoaded)
    }
}

/// Hands the one long-lived WKWebView to SwiftUI.
struct WebView: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

@MainActor @Observable
final class WebModel: NSObject, WKNavigationDelegate, WKUIDelegate {
    let webView: WKWebView
    var hasLoaded = false
    var failed = false

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()          // keeps sign-in, chats and settings between launches
        config.allowsInlineMediaPlayback = true
        // "LuminaApp" lets the page know it runs inside the app (js/pwa.js
        // then treats it as installed and hides "Install app").
        config.applicationNameForUserAgent = "Mobile/15E148 Safari/604.1 LuminaApp/1.95"

        webView = WKWebView(frame: .zero, configuration: config)
        super.init()

        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        // edge to edge: the page's CSS uses env(safe-area-inset-*) like the home-screen web app
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        // the page's own swipes (sidebar drawer, Settings back) must not fight a browser back gesture
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        if #available(iOS 16.4, *) { webView.isInspectable = true }   // Safari › Develop, for debugging

        webView.load(URLRequest(url: WebApp.start))
    }

    func retry() {
        failed = false
        if webView.url == nil { webView.load(URLRequest(url: WebApp.start)) } else { webView.reload() }
    }

    // MARK: navigation

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        hasLoaded = true
        failed = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail(error)
    }

    private func fail(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        if !hasLoaded { failed = true }
    }

    /// iOS can stop the page's process in the background; bring it back.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    /// Lumina's own pages open in the app; any other site opens in Safari.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        let scheme = url.scheme?.lowercased() ?? ""
        if ["about", "blob", "data"].contains(scheme) || url.host() == WebApp.host {
            return decisionHandler(.allow)
        }
        // pages loaded inside frames (embeds) stay; only top-level jumps leave the app
        if action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
        UIApplication.shared.open(url)
        decisionHandler(.cancel)
    }

    /// target="_blank" and window.open
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if url.host() == WebApp.host { webView.load(action.request) } else { UIApplication.shared.open(url) }
        }
        return nil
    }

    // MARK: alert() and confirm() from the page

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in completionHandler() })
        present(alert) { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in completionHandler(true) })
        present(alert) { completionHandler(false) }
    }

    /// Shows a dialog over whatever is on screen; calls `unable` if nothing can present it,
    /// because WebKit requires every completion handler to be called.
    private func present(_ alert: UIAlertController, unable: () -> Void) {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        guard var top = scene?.keyWindow?.rootViewController else { return unable() }
        while let next = top.presentedViewController { top = next }
        top.present(alert, animated: true)
    }
}
