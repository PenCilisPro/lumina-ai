import UIKit
import WebKit

/// A page from DocsJS as an A4 PDF: real text, tables and charts, with page
/// numbers when there's more than one. Drawn by a web view that runs no
/// scripts and goes nowhere, so what a model wrote stays words on paper.
@MainActor
final class DocPDF: NSObject, WKNavigationDelegate {
    private var loaded: CheckedContinuation<Bool, Never>?

    /// nil when it couldn't be drawn (PDFMaker is the way back).
    static func draw(_ page: String) async -> Data? {
        // iOS's own font keeps Thai readable for search and copying in the
        // PDF; with others its letters look right but come out as nonsense.
        // A page with a look of its own brings its fonts along, and those read back fine.
        let html = page.contains("@font-face{font-family:\"Lumina ") ? page : page.replacingOccurrences(of: "</head>", with: "<style>body{font-family:-apple-system,'Helvetica Neue',sans-serif}</style></head>")
        let wide = html.contains("@page{size:A4 landscape")
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let r = Paper(wide: wide)
        let view = WKWebView(frame: r.printableRect, configuration: config)
        let me = DocPDF()
        view.navigationDelegate = me
        let ok = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            me.loaded = c
            view.loadHTMLString(html, baseURL: nil)
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(15))
                me.finish(false)
            }
        }
        guard ok else { return nil }
        // Ours to run, though the page itself may not: its fonts are ready.
        _ = try? await view.callAsyncJavaScript("await document.fonts.ready; return 1", contentWorld: .defaultClient)
        r.addPrintFormatter(view.viewPrintFormatter(), startingAtPageAt: 0)
        r.count = min(r.numberOfPages, PDFMaker.maxPages)
        guard r.count > 0 else { return nil }
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, r.paperRect, nil)
        r.prepare(forDrawingPages: NSRange(location: 0, length: r.count))
        for i in 0..<r.count {
            UIGraphicsBeginPDFPage()
            r.drawPage(at: i, in: UIGraphicsGetPDFContextBounds())
        }
        UIGraphicsEndPDFContext()
        return data as Data
    }

    private func finish(_ ok: Bool) {
        loaded?.resume(returning: ok)
        loaded = nil
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(true) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(false) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(false) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(false) }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        action.request.url?.scheme == "about" ? .allow : .cancel
    }

    private final class Paper: UIPrintPageRenderer {
        let wide: Bool
        var count = 1
        init(wide: Bool) {
            self.wide = wide
            super.init()
            footerHeight = 30
        }
        override var paperRect: CGRect { wide ? CGRect(x: 0, y: 0, width: 841.8, height: 595.2) : CGRect(x: 0, y: 0, width: 595.2, height: 841.8) }
        override var printableRect: CGRect { CGRect(x: 62, y: 62, width: paperRect.width - 124, height: paperRect.height - 94) }
        override func drawFooterForPage(at pageIndex: Int, in footerRect: CGRect) {
            guard count > 1 else { return }
            let s = NSAttributedString(string: "\(pageIndex + 1) / \(count)", attributes: [
                .font: UIFont.systemFont(ofSize: 9), .foregroundColor: UIColor(red: 0.37, green: 0.42, blue: 0.48, alpha: 1)])
            let size = s.size()
            s.draw(at: CGPoint(x: footerRect.midX - size.width / 2, y: footerRect.maxY - size.height))
        }
    }
}
