import SwiftUI
import WebKit

// The VM's live screen (runner/public/desktop.html), shared by Lumina and
// Lumina Bot (a copy lives in ios-bot/LuminaBot/Views; keep the two in step).
// The page itself shows Lumina's cursor and has "Take control" / "Hand back":
// while the person has control, Lumina's VM calls wait (RunnerClient.run).

/// A sheet with the VM's screen. `load` asks the runner for a viewer link.
/// `footer` sits under the screen, e.g. an Allow / Deny bar for Lumina's
/// next step, so a question never hides behind the sheet.
struct VMScreenSheet<Footer: View>: View {
    let note: String
    let load: () async throws -> RunnerScreen
    @ViewBuilder var footer: () -> Footer

    @Environment(\.dismiss) private var dismiss
    @State private var url: URL?
    @State private var problem: String?

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "display")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.85))
                VStack(alignment: .leading, spacing: 1) {
                    Text("Your VM's screen")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white)
                    if !note.isEmpty {
                        Text(verbatim: note)
                            .font(.system(size: 12))
                            .foregroundStyle(.white.opacity(0.6))
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(.white.opacity(0.8))
                        .frame(width: 30, height: 30)
                        .background(Color.white.opacity(0.1), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close the screen")
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            ZStack {
                Color(hex: 0x0b0b10)
                if DemoMode.isOn {
                    VMScreenWeb(url: nil, demoHTML: VMScreenDemo.html)
                } else if let url {
                    VMScreenWeb(url: url, demoHTML: nil)
                } else if let problem {
                    Text(verbatim: problem)
                        .font(.system(size: 14))
                        .foregroundStyle(.white.opacity(0.7))
                        .multilineTextAlignment(.center)
                        .padding(24)
                } else {
                    VStack(spacing: 10) {
                        ProgressView().tint(.white)
                        Text("Starting your VM's screen…")
                            .font(.system(size: 13))
                            .foregroundStyle(.white.opacity(0.6))
                    }
                }
            }
            footer()
        }
        .background(Color(hex: 0x0b0b10).ignoresSafeArea())
        .environment(\.colorScheme, .dark)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .task {
            guard !DemoMode.isOn, url == nil else { return }
            do { url = try await load().url } catch {
                let s = APIError.describe(error)
                problem = s.contains("404")
                    ? String(localized: "This VM's runner is too old for a screen. Update it with runner/setup.sh, then try again.")
                    : s
            }
        }
    }
}

/// The viewer page in a web view. Only the runner's own pages load here;
/// any other link opens in Safari.
struct VMScreenWeb: UIViewRepresentable {
    let url: URL?
    let demoHTML: String?

    func makeCoordinator() -> Coordinator { Coordinator(home: url) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.allowsInlineMediaPlayback = true
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = UIColor(red: 0.043, green: 0.043, blue: 0.063, alpha: 1)
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        if let demoHTML { view.loadHTMLString(demoHTML, baseURL: nil) }
        else if let url { view.load(URLRequest(url: url)) }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        // Leaving the page closes its connections, which hands control back.
        view.stopLoading()
        view.loadHTMLString("", baseURL: nil)
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        let home: URL?
        init(home: URL?) { self.home = home }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let u = action.request.url else { return .cancel }
            let scheme = u.scheme?.lowercased() ?? ""
            if scheme == "about" { return .allow }
            if let home, u.host == home.host, u.port == home.port, scheme == home.scheme { return .allow }
            if action.navigationType == .linkActivated, ["http", "https"].contains(scheme) {
                await UIApplication.shared.open(u)
            }
            return .cancel
        }
    }
}

/// Screenshot mode: a still of the viewer, drawn without a VM.
enum VMScreenDemo {
    static let html = """
    <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>
    *{box-sizing:border-box}html,body{margin:0;height:100%;background:#0b0b10;font:13px -apple-system,system-ui;color:#e8e8ec}
    .bar{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid #222}
    .dot{width:8px;height:8px;border-radius:50%;background:#22c55e}
    .bar b{font-weight:600}.sp{flex:1}
    .btn{border:1px solid #3a3a44;border-radius:999px;padding:6px 12px;color:#fff;background:#1c1c24;font-weight:600}
    .stage{position:relative;margin:14px 10px;aspect-ratio:16/10;border-radius:8px;overflow:hidden;background:#15151c;border:1px solid #26262e}
    .tabs{height:11%;background:#2a2a33;display:flex;align-items:flex-end;padding:0 3%}
    .tab{background:#3a3a46;height:70%;width:38%;border-radius:6px 6px 0 0;font-size:9px;padding:4px 6px;color:#ddd}
    .url{height:9%;background:#33333d;display:flex;align-items:center;padding:0 3%}
    .url i{display:block;height:60%;width:100%;border-radius:99px;background:#22222a;font-style:normal;font-size:9px;color:#aaa;padding:2px 8px}
    .page{position:absolute;top:20%;left:0;right:0;bottom:7%;background:#fafafa;color:#222;padding:5% 6%}
    .h{height:10px;width:45%;background:#ccc;border-radius:3px;margin-bottom:10px}.l{height:7px;background:#e3e3e3;border-radius:3px;margin:7px 0}
    .card{margin-top:14px;display:flex;gap:8px}.card div{flex:1;height:52px;border-radius:6px;background:#e9e9ef}
    .card div.hi{background:#dcd6ff;outline:2px solid #8b5cf6}
    .task{position:absolute;bottom:0;left:0;right:0;height:7%;background:#1d1d24}
    .cur{position:absolute;left:58%;top:62%;display:flex;align-items:flex-start;gap:4px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.4))}
    .cur span{margin-top:14px;background:linear-gradient(135deg,#3b82f6,#8b5cf6);color:#fff;font-size:10px;font-weight:700;padding:2px 7px;border-radius:99px}
    .ring{position:absolute;left:calc(58% - 12px);top:calc(62% - 12px);width:26px;height:26px;border-radius:50%;border:2px solid #8b5cf6;opacity:.6}
    .note{margin:0 12px;padding:10px 12px;border-radius:10px;background:#16161d;color:#b5b5c0;line-height:1.4}
    </style></head><body>
    <div class="bar"><span class="dot"></span><b>Watching</b><span style="color:#8a8a93">· Lumina is clicking</span><span class="sp"></span><span class="btn">Take control</span></div>
    <div class="stage">
      <div class="tabs"><div class="tab">Flights · Bangkok → Tokyo</div></div>
      <div class="url"><i>https://www.google.com/travel/flights</i></div>
      <div class="page"><div class="h"></div><div class="l"></div><div class="l" style="width:70%"></div>
        <div class="card"><div></div><div class="hi"></div><div></div></div>
        <div class="l" style="margin-top:14px"></div><div class="l" style="width:55%"></div></div>
      <div class="task"></div>
      <div class="ring"></div>
      <div class="cur"><svg width="22" height="22" viewBox="0 0 24 24"><path d="M5.38 3.32 L18.12 10.88 Q19.5 11.7 17.95 12.08 L13.87 13.06 Q12.9 13.3 13.38 14.18 L16.22 19.35 Q16.8 20.4 15.74 20.96 L14.86 21.44 Q13.8 22 13.23 20.94 L10.38 15.68 Q9.9 14.8 9.12 15.42 L5.25 18.5 Q4 19.5 4 17.9 L4 4.1 Q4 2.5 5.38 3.32Z" fill="#7c6cff" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg><span>Lumina</span></div>
    </div>
    <div class="note">Lumina's cursor shows here as it works. Take control to use the mouse and keyboard yourself; Lumina waits until you hand it back.</div>
    </body></html>
    """
}
