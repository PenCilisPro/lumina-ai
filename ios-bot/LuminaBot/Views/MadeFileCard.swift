import QuickLook
import SwiftUI
import UIKit
import WebKit

/// A file the companion made, under its message: tap to open it, or share or
/// save it with the button beside its name.
struct MadeFileCard: View {
    let file: MadeFile
    @State private var url: URL?
    /// Open in Quick Look (PDFs and spreadsheets)…
    @State private var preview: URL?
    /// …or in the app's own reader (everything else).
    @State private var reading = false

    var body: some View {
        HStack(spacing: 12) {
            Button(action: open) {
                HStack(spacing: 12) {
                    Image(systemName: icon)
                        .font(.system(size: 19, weight: .medium))
                        .foregroundStyle(Theme.accent)
                        .frame(width: 42, height: 42)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.accent.opacity(0.14)))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: file.name)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.text)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Text(verbatim: file.meta)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.muted)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .accessibilityHint(Text("Opens the file"))
            if let url {
                ShareLink(item: url) {
                    Image(systemName: "square.and.arrow.up")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(Theme.textSecondary)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("Share or save \(file.name)"))
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 6)
        .padding(.vertical, 10)
        .frame(maxWidth: 360)
        .card(radius: 18)
        .quickLookPreview($preview)
        .sheet(isPresented: $reading) { MadeFileReader(file: file, url: url).themedSheet() }
        .task(id: file.id) {
            url = file.url()
            // Screenshot mode: the file opened, as a tap would.
            guard DemoMode.screen.hasPrefix("file-open"), file.id == DemoMode.openFile else { return }
            try? await Task.sleep(for: .seconds(1))
            open()
        }
    }

    private func open() {
        url = file.url()
        if file.kind == .pdf || file.ext == "csv" { preview = url } else { reading = true }
    }

    private var icon: String {
        switch file.ext {
        case "pdf": return "doc.richtext"
        case "csv", "tsv": return "tablecells"
        case "html", "htm": return "globe"
        case "txt", "md", "markdown", "log": return "doc.text"
        default: return "chevron.left.forwardslash.chevron.right"
        }
    }
}

/// Text, code and web pages. A web page runs shut in: what a model wrote can
/// use its own styles and scripts, but can't load or send anything.
struct MadeFileReader: View {
    let file: MadeFile
    let url: URL?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if ["html", "htm"].contains(file.ext) {
                    ClosedWebPage(html: file.source).ignoresSafeArea(edges: .bottom)
                } else {
                    ScrollView {
                        Text(verbatim: file.source)
                            .font(["txt", "md", "markdown"].contains(file.ext) ? .system(size: 16) : .system(size: 14, design: .monospaced))
                            .foregroundStyle(Theme.text)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(18)
                    }
                    .background(Theme.background)
                }
            }
            .navigationTitle(Text(verbatim: file.name))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                if let url { ToolbarItem(placement: .primaryAction) { ShareLink(item: url) } }
            }
        }
    }
}

private struct ClosedWebPage: UIViewRepresentable {
    let html: String

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        let html = html
        // Nothing is shown until the rules are in place.
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "closed", encodedContentRuleList: #"[{"trigger":{"url-filter":"^(https?|wss?|ftp)://"},"action":{"type":"block"}}]"#
        ) { rules, _ in
            guard let rules else { return }
            view.configuration.userContentController.add(rules)
            view.loadHTMLString(html, baseURL: nil)
        }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        /// The page itself, and jumps inside it. Links and redirects go nowhere.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            action.request.url?.scheme == "about" ? .allow : .cancel
        }
    }
}
