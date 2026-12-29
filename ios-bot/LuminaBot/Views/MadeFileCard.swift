import QuickLook
import SwiftUI
import UIKit
import WebKit

/// A file the companion made, under its message: tap to open it, or share or
/// save it with the button beside its name.
struct MadeFileCard: View {
    let file: MadeFile
    /// Where it is, to keep a look picked here.
    var message = ""
    var thread = ""
    @Environment(ChatStore.self) private var chat
    @State private var url: URL?
    /// Open in Quick Look (PDFs)…
    @State private var preview: URL?
    /// …or in the app's own reader (everything else).
    @State private var reading = false

    var body: some View {
        HStack(spacing: 12) {
            Button(action: open) {
                HStack(spacing: 12) {
                    Image(systemName: icon)
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(.white)
                        .frame(width: 42, height: 42)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(color))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: file.name)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.text)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Text(verbatim: file.meta)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.muted)
                        if let n = file.info?.problems?.count {
                            Text(n == 1 ? "1 formula to check" : "\(n) formulas to check")
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.danger)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .accessibilityHint(Text("Opens the file"))
            if file.kind == .pdf, !thread.isEmpty { LookMenu(file: file) { chat.dress(file.id, in: message, companion: thread, $0, $1) } }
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
            url = await file.url()
            // Screenshot mode: the file opened, as a tap would.
            guard DemoMode.screen.hasPrefix("file-open"), file.id == DemoMode.openFile else { return }
            try? await Task.sleep(for: .seconds(1))
            open()
        }
    }

    private func open() {
        guard file.kind == .pdf else { reading = true; return }
        Task {
            url = await file.url()
            preview = url
        }
    }

    private var icon: String {
        switch file.ext {
        case "pdf", "docx": return "doc.text.fill"
        case "xlsx", "csv", "tsv": return "tablecells.fill"
        case "pptx": return "rectangle.on.rectangle.angled.fill"
        case "html", "htm": return "globe"
        case "txt", "md", "markdown", "log": return "doc.plaintext.fill"
        default: return "chevron.left.forwardslash.chevron.right"
        }
    }

    /// The colors people know these by, the same as on the website.
    private var color: Color {
        switch file.ext {
        case "docx": return Color(red: 0.169, green: 0.424, blue: 0.690)
        case "xlsx", "csv", "tsv": return Color(red: 0.114, green: 0.498, blue: 0.306)
        case "pptx": return Color(red: 0.761, green: 0.341, blue: 0.102)
        case "pdf": return Color(red: 0.773, green: 0.188, blue: 0.188)
        default: return Color(red: 0.392, green: 0.455, blue: 0.545)
        }
    }
}

/// A PDF's look, font and color, picked by hand: the same choices as in the
/// preview on the website (js/bot-files.js).
struct LookMenu: View {
    let file: MadeFile
    let pick: (String, String) -> Void

    var body: some View {
        let now = DocsJS.style(of: file.source)
        Menu {
            choices("Look", "look", DocsJS.menu.looks, now["look"])
            choices("Font", "font", DocsJS.menu.fonts, now["font"])
            choices("Color", "color", DocsJS.menu.colors, now["color"])
        } label: {
            Image(systemName: "paintpalette")
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Text("Change how \(file.name) looks"))
    }

    private func choices(_ title: LocalizedStringKey, _ key: String, _ list: [[String]], _ now: String?) -> some View {
        Picker(title, selection: Binding(get: { now ?? "" }, set: { pick(key, $0) })) {
            ForEach(list, id: \.first) { row in
                Label {
                    Text(LocalizedStringKey(row[1]))
                } icon: {
                    if row.count > 2 { Image(uiImage: Self.dot(row[2], many: row[0] == "rainbow")) }
                }
                .tag(row[0])
            }
        }
        .pickerStyle(.menu)
    }

    /// Menus draw symbols in one color, so a swatch is a picture.
    private static func dot(_ hex: String, many: Bool) -> UIImage {
        let n = UInt32(hex, radix: 16) ?? 0
        let color = UIColor(red: CGFloat(n >> 16 & 255) / 255, green: CGFloat(n >> 8 & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
        let image = many ? UIImage(systemName: "circle.hexagongrid.fill")?.applyingSymbolConfiguration(.preferringMulticolor())
                         : UIImage(systemName: "circle.fill")?.withTintColor(color, renderingMode: .alwaysOriginal)
        return image ?? UIImage()
    }
}

/// Word, Excel and PowerPoint as they look, spreadsheets, text, code and web pages. A web page runs shut in: what a model wrote can
/// use its own styles and scripts, but can't load or send anything.
struct MadeFileReader: View {
    let file: MadeFile
    @State var url: URL?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if ["html", "htm"].contains(file.ext) {
                    ClosedWebPage(html: file.source).ignoresSafeArea(edges: .bottom)
                } else if file.kind == .office, let html = file.html {
                    VStack(spacing: 0) {
                        if let bad = file.info?.problems {
                            Text(verbatim: bad.joined(separator: "\n"))
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.danger)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(14)
                        }
                        ClosedWebPage(html: html)
                    }
                    .background(Theme.background)
                    .ignoresSafeArea(edges: .bottom)
                } else if ["csv", "tsv"].contains(file.ext) {
                    CSVTable(file: file)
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
            .task { if url == nil { url = await file.url() } }
            .navigationTitle(Text(verbatim: file.name))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                if let url { ToolbarItem(placement: .primaryAction) { ShareLink(item: url) } }
            }
        }
    }
}

/// A spreadsheet as a table. (iOS's own preview shows one the size of a stamp.)
struct CSVTable: View {
    let file: MadeFile
    /// A longer one still has every row in the file itself.
    static let most = 300

    var body: some View {
        let all = Self.rows(file.source, separator: file.ext == "tsv" ? "\t" : ",")
        let rows = Array(all.prefix(Self.most))
        let columns = rows.map(\.count).max() ?? 0
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                ScrollView(.horizontal, showsIndicators: false) {
                    Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                        ForEach(rows.indices, id: \.self) { r in
                            GridRow {
                                ForEach(0..<columns, id: \.self) { c in
                                    Text(verbatim: c < rows[r].count ? rows[r][c] : "")
                                        .font(.system(size: 15, weight: r == 0 ? .semibold : .regular))
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 10)
                                        .frame(maxWidth: 280, maxHeight: .infinity, alignment: .leading)
                                        .background(r == 0 ? Theme.elevated : .clear)
                                }
                            }
                            if r < rows.count - 1 {
                                Rectangle().fill(Theme.edge).frame(height: 1).gridCellUnsizedAxes(.horizontal)
                            }
                        }
                    }
                    .card(radius: 14)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .padding(16)
                }
                if all.count > rows.count {
                    Text("The first \(rows.count) of \(all.count) rows. The file has them all.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.muted)
                        .padding(.horizontal, 18)
                }
            }
        }
        .foregroundStyle(Theme.text)
        .background(Theme.background)
    }

    /// Rows and cells, with "quoted, cells" and doubled quotes read right.
    static func rows(_ text: String, separator: Character = ",") -> [[String]] {
        var rows: [[String]] = [], row: [String] = [], cell = "", quoted = false
        var chars = Array(text)
        if chars.first == "\u{FEFF}" { chars.removeFirst() }
        var i = 0
        func endRow() {
            row.append(cell)
            if row.contains(where: { !$0.isEmpty }) { rows.append(row) }
            row = []
            cell = ""
        }
        while i < chars.count {
            let c = chars[i]
            if quoted {
                if c != "\"" { cell.append(c) }
                else if i + 1 < chars.count, chars[i + 1] == "\"" { cell.append(c); i += 1 }
                else { quoted = false }
            } else if c == "\"", cell.isEmpty { quoted = true }
            else if c == separator { row.append(cell); cell = "" }
            else if c.isNewline { endRow() }
            else { cell.append(c) }
            i += 1
        }
        endRow()
        return rows
    }
}

/// A web page shut in (see MadeFileReader).
struct ClosedWebPage: UIViewRepresentable {
    let html: String

    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> WKWebView { Self.view(html, delegate: context.coordinator) }
    func updateUIView(_ view: WKWebView, context: Context) {}

    /// One rule for each: WebKit's block rules have no "or" (a|b), and a list
    /// it can't read is no list at all.
    private static let rules: String = {
        let schemes: [String] = ["^https?://", "^wss?://", "^ftp://", "^file://"]
        let blocks: [String] = schemes.map { (scheme: String) -> String in
            #"{"trigger":{"url-filter":"\#(scheme)"},"action":{"type":"block"}}"#
        }
        let list: String = blocks.joined(separator: ",")
        return "[\(list)]"
    }()
    /// A page that doesn't say how wide it is would be shown tiny.
    private static let fit = """
        if (!document.querySelector('meta[name=viewport]')) {
          const m = document.createElement('meta'); m.name = 'viewport'; m.content = 'width=device-width, initial-scale=1';
          (document.head || document.documentElement).appendChild(m);
        }
        """

    static func view(_ html: String, delegate: Coordinator) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addUserScript(WKUserScript(source: fit, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = delegate
        // Without the rules in place the page isn't loaded.
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "closed", encodedContentRuleList: rules) { list, error in
            guard let list else { NSLog("Lumina web page rules: %@", String(describing: error)); return }
            view.configuration.userContentController.add(list)
            view.loadHTMLString(html, baseURL: nil)
        }
        return view
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        /// The page itself, and jumps inside it. Links and redirects go nowhere.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            action.request.url?.scheme == "about" ? .allow : .cancel
        }
    }
}
