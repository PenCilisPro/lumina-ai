import SwiftUI
import UIKit
import WebKit

/// Lumina Creations: pages, code, documents and images Lumina made for you,
/// in one tab (where Lumina Bot used to be). Images live here now instead
/// of in the sidebar.
struct CreationsView: View {
    @Environment(ConversationStore.self) private var store
    @Environment(CodeStore.self) private var code
    @Environment(ImagesStore.self) private var images
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router

    enum Filter: String, CaseIterable, Identifiable {
        case all, page, code, document, image
        var id: Self { self }
        var label: LocalizedStringKey {
            switch self {
            case .all: return "All"
            case .page: return "Pages"
            case .code: return "Code"
            case .document: return "Documents"
            case .image: return "Images"
            }
        }
        var kind: Creation.Kind? {
            switch self {
            case .all: return nil
            case .page: return .page
            case .code: return .code
            case .document: return .document
            case .image: return .image
            }
        }
    }

    @State private var filter: Filter = DemoMode.screen == "creations-images" ? .image : .all
    @State private var items: [Creation] = []
    @State private var opened: Creation?
    @State private var openedImage: GeneratedImage?
    @Namespace private var chipHighlight
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    var body: some View {
        VStack(spacing: 0) {
            chips
            if filter == .image {
                imagesPane
            } else {
                grid
            }
        }
        .task(id: signature) {
            // Don't rebuild on every streamed token.
            guard !store.isStreaming, !code.generating else { return }
            items = CreationsIndex.build(chats: store.sorted, sessions: code.sorted, images: images.items)
            if opened == nil, DemoMode.screen == "creations-page" {
                opened = items.first { $0.kind == .page }
            } else if opened == nil, DemoMode.screen == "creations-doc" {
                opened = items.first { $0.kind == .document }
            }
        }
        .task { await playChipsDemo() }
        // A picture picked in Library or here: the Images composer takes it.
        .onAppear { if router.imageDraft != nil { filter = .image } }
        .onChange(of: router.imageDraft) { _, d in if d != nil { filter = .image } }
        .sheet(item: $opened) { item in
            CreationDetailSheet(creation: item, onOpenSource: { openSource(item) })
                .themedSheet()
        }
        .sheet(item: $openedImage) { img in
            ImageDetailSheet(item: img,
                             onAgain: { router.imageDraftRun = true; router.imageDraft = img },
                             onEdit: { router.imageDraft = img })
                .environment(images)
                .themedSheet()
        }
    }

    /// Changes when a chat, a session or the image library does.
    private var signature: String {
        let c = store.conversations.reduce(Int64(0)) { $0 &+ $1.updatedAt }
        let s = code.sessions.reduce(Int64(0)) { $0 &+ $1.updatedAt }
        return "\(store.conversations.count)-\(c)-\(code.sessions.count)-\(s)-\(images.items.count)-\(store.isStreaming)-\(code.generating)"
    }

    private var shown: [Creation] {
        guard let k = filter.kind else { return items }
        return items.filter { $0.kind == k }
    }

    // MARK: pieces

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(Filter.allCases) { f in
                    Button { pick(f) } label: {
                        Text(f.label)
                            .font(.system(size: 14, weight: .semibold))
                            .padding(.horizontal, 14)
                            .frame(height: 34)
                            .foregroundStyle(filter == f ? Theme.onText : Theme.textSecondary)
                            .overlay(Capsule().strokeBorder(Theme.edge, lineWidth: 1).opacity(filter == f ? 0 : 1))
                            .background {
                                // One highlight that slides to the chosen chip. With Reduce
                                // Motion each chip has its own, so it fades instead.
                                if filter == f {
                                    Capsule().fill(Theme.text)
                                        .matchedGeometryEffect(id: reduceMotion ? "chip-\(f.rawValue)" : "chip",
                                                               in: chipHighlight)
                                }
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(filter == f ? .isSelected : [])
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
    }

    private func pick(_ f: Filter) {
        withAnimation(Motion.pick(Motion.slide, reduceMotion: reduceMotion)) { filter = f }
    }

    /// Screen recordings (ios/scripts/animations.sh): step through the chips.
    private func playChipsDemo() async {
        guard DemoMode.screen == "anim-chips" else { return }
        try? await Task.sleep(for: .seconds(2.5))
        for f in Array(Filter.allCases.dropFirst()) + Array(Filter.allCases.reversed().dropFirst()) {
            pick(f)
            try? await Task.sleep(for: .seconds(1.0))
        }
    }

    private var grid: some View {
        ScrollView {
            if shown.isEmpty {
                empty
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 158), spacing: 12)], spacing: 12) {
                    ForEach(shown) { item in
                        Button { open(item) } label: { CreationCard(item: item) }
                            .buttonStyle(.plain)
                            .contextMenu { menu(item) }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 24)
                Text("Pages, code and documents come from Lumina's replies in your chats. Delete the chat and they go too.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 32)
                    .padding(.bottom, 28)
            }
        }
        .scrollIndicators(.hidden)
    }

    @ViewBuilder private var imagesPane: some View {
        if account.canUse(space: "images") {
            ImagesView()
        } else {
            VStack(spacing: 14) {
                Icon("photo.on.rectangle", size: 34).foregroundStyle(Theme.muted)
                Text("Make images with Pro").font(.system(size: 19, weight: .semibold))
                Text("Describe a picture and Lumina makes it. Images come with Pro and above.")
                    .font(.system(size: 15)).foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                Button("See plans") {
                    router.upgrade(String(localized: "Images is included with Pro and above."))
                }
                .buttonStyle(.borderedProminent)
                .tint(Theme.accent)
            }
            .foregroundStyle(Theme.text)
            .padding(32)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var empty: some View {
        VStack(spacing: 12) {
            Icon("square.on.circle", size: 38)
                .foregroundStyle(Theme.muted)
                .padding(.bottom, 4)
            Text(emptyTitle)
                .font(.system(size: 19, weight: .semibold))
            Text("Ask Lumina for a web page, a script or a write-up, and it shows up here, ready to open, copy or share.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
            Button {
                router.tab = .chat
                router.chatID = nil
            } label: {
                Text("Start a chat").font(.system(size: 15, weight: .semibold))
                    .padding(.horizontal, 18).frame(height: 40)
                    .foregroundStyle(Theme.onText)
                    .background(Capsule().fill(Theme.text))
            }
            .buttonStyle(.plain)
            .padding(.top, 6)
        }
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 36)
        .padding(.top, 90)
        .frame(maxWidth: .infinity)
    }

    private var emptyTitle: LocalizedStringKey {
        switch filter {
        case .page: return "No pages yet"
        case .code: return "No code yet"
        case .document: return "No documents yet"
        default: return "Nothing here yet"
        }
    }

    @ViewBuilder private func menu(_ item: Creation) -> some View {
        if item.kind != .image {
            Button { UIPasteboard.general.string = item.body } label: { Label("Copy", systemImage: "doc.on.doc") }
            ShareLink(item: item.body) { Label("Share", systemImage: "square.and.arrow.up") }
        }
        if item.source != .images {
            Button { openSource(item) } label: {
                Label(LocalizedStringKey(isSession(item) ? "Open session" : "Open chat"), systemImage: "bubble.left")
            }
        }
    }

    private func isSession(_ item: Creation) -> Bool {
        if case .code = item.source { return true }
        return false
    }

    private func open(_ item: Creation) {
        if item.kind == .image {
            openedImage = images.items.first { $0.id == item.imageID }
        } else {
            opened = item
        }
    }

    private func openSource(_ item: Creation) {
        opened = nil
        switch item.source {
        case .chat(let id):
            router.chatID = id
            router.tab = .chat
        case .code(let id):
            code.open(id)
            router.tab = .code
        case .images:
            filter = .image
        }
    }
}

// MARK: - Card

struct CreationCard: View {
    @Environment(ImagesStore.self) private var images
    let item: Creation

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            preview
                .frame(height: 118)
                .frame(maxWidth: .infinity)
                .clipped()
                .overlay(alignment: .bottom) { Rectangle().fill(Theme.edge).frame(height: 1) }
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: item.title)
                    .font(.system(size: 14, weight: .semibold))
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 5) {
                    Icon(Self.icon(item.kind), size: 13)
                    Text(verbatim: item.kind == .image ? item.date.formatted(.relative(presentation: .named)) : item.detail)
                        .lineLimit(1)
                }
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxHeight: .infinity, alignment: .top)
        }
        .frame(height: 190)
        .foregroundStyle(Theme.text)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.edge, lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    static func icon(_ k: Creation.Kind) -> String {
        switch k {
        case .page: return "macwindow"
        case .code: return "chevron.left.forwardslash.chevron.right"
        case .document: return "doc.text"
        case .image: return "photo"
        }
    }

    @ViewBuilder private var preview: some View {
        switch item.kind {
        case .image:
            if let id = item.imageID, let g = images.items.first(where: { $0.id == id }), let ui = images.image(g) {
                Image(uiImage: ui).resizable().scaledToFill()
            } else {
                Theme.codeBackground
            }
        case .page:
            pagePreview
        case .code:
            Text(verbatim: snippet(item.body, lines: 7))
                .font(.system(size: 9.5, design: .monospaced))
                .foregroundStyle(Theme.textSecondary)
                .lineSpacing(2)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(10)
                .background(Theme.codeBackground)
        case .document:
            Text(verbatim: plain(item.body))
                .font(.system(size: 10.5))
                .foregroundStyle(Theme.textSecondary)
                .lineSpacing(2)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(12)
                .background(Theme.raised.opacity(0.5))
        }
    }

    /// A small browser window with the page's colours and headline, cheap
    /// enough for a grid (no web view per card).
    private var pagePreview: some View {
        let accent = Self.firstColor(item.body) ?? Theme.accent
        return VStack(spacing: 0) {
            HStack(spacing: 4) {
                ForEach(0..<3, id: \.self) { _ in Circle().fill(Theme.muted.opacity(0.5)).frame(width: 5, height: 5) }
                Spacer()
            }
            .padding(.horizontal, 8)
            .frame(height: 16)
            .background(Theme.raised.opacity(0.6))
            VStack(alignment: .leading, spacing: 6) {
                RoundedRectangle(cornerRadius: 3).fill(accent).frame(width: 46, height: 6)
                Text(verbatim: Self.headline(item.body) ?? item.title)
                    .font(.system(size: 13, weight: .bold))
                    .lineLimit(2)
                    .foregroundStyle(Theme.text)
                RoundedRectangle(cornerRadius: 2).fill(Theme.muted.opacity(0.35)).frame(height: 4)
                RoundedRectangle(cornerRadius: 2).fill(Theme.muted.opacity(0.35)).frame(width: 90, height: 4)
                RoundedRectangle(cornerRadius: 6).fill(accent.opacity(0.85)).frame(width: 54, height: 14)
            }
            .padding(10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .background(Theme.background)
    }

    private func snippet(_ s: String, lines: Int) -> String {
        s.components(separatedBy: "\n").prefix(lines).joined(separator: "\n")
    }

    private func plain(_ md: String) -> String {
        md.replacingOccurrences(of: #"[#*_`>]+"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\n{2,}"#, with: "\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func headline(_ html: String) -> String? {
        guard let r = html.range(of: #"<h1[^>]*>(.*?)</h1>"#, options: [.regularExpression, .caseInsensitive]) else { return nil }
        let t = html[r].replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }

    /// The first #rrggbb in the page's CSS, as its accent.
    static func firstColor(_ html: String) -> Color? {
        guard let re = try? NSRegularExpression(pattern: #"#([0-9a-fA-F]{6})\b"#) else { return nil }
        let ns = html as NSString
        for m in re.matches(in: html, range: NSRange(location: 0, length: ns.length)) {
            guard let v = UInt32(ns.substring(with: m.range(at: 1)), radix: 16) else { continue }
            // Skip near-white and near-black, which read as background or text.
            let red = (v >> 16) & 0xff, green = (v >> 8) & 0xff, blue = v & 0xff
            let lum = (red * 299 + green * 587 + blue * 114) / 1000
            if lum >= 60 && lum <= 225 { return Color(hex: v) }
        }
        return nil
    }
}

// MARK: - Detail

struct CreationDetailSheet: View {
    @Environment(\.dismiss) private var dismiss
    let creation: Creation
    let onOpenSource: () -> Void

    @State private var showCode = false
    @State private var copied = false

    var body: some View {
        NavigationStack {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.background)
                .navigationTitle(Text(verbatim: creation.title))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { dismiss() } label: { Icon("xmark", size: 17) }
                            .accessibilityLabel("Close")
                    }
                    if creation.kind == .page {
                        ToolbarItem(placement: .principal) {
                            Picker("View", selection: $showCode) {
                                Text("Preview").tag(false)
                                Text("Code").tag(true)
                            }
                            .pickerStyle(.segmented)
                            .frame(width: 180)
                        }
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Button {
                                UIPasteboard.general.string = creation.body
                                copied = true
                            } label: { Label("Copy", systemImage: "doc.on.doc") }
                            ShareLink(item: creation.body) { Label("Share", systemImage: "square.and.arrow.up") }
                            Button { onOpenSource() } label: { Label("Open chat", systemImage: "bubble.left") }
                        } label: {
                            Icon(copied ? "checkmark" : "square.and.arrow.up", size: 19)
                        }
                        .accessibilityLabel("Share")
                    }
                }
        }
        .tint(Theme.accent)
        .preferredColorScheme(Theme.scheme)
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(1.6))
            copied = false
        }
    }

    @ViewBuilder private var content: some View {
        switch creation.kind {
        case .page:
            if showCode {
                ScrollView { CodeBlockView(language: creation.language, code: creation.body).padding(16) }
            } else {
                HTMLPreview(html: creation.body).ignoresSafeArea(edges: .bottom)
            }
        case .code:
            ScrollView { CodeBlockView(language: creation.language, code: creation.body).padding(16) }
        case .document:
            ScrollView {
                MarkdownText(creation.body)
                    .foregroundStyle(Theme.text)
                    .padding(20)
                    .frame(maxWidth: 720, alignment: .leading)
                    .frame(maxWidth: .infinity)
            }
        case .image:
            EmptyView()
        }
    }
}

/// Shows a page Lumina wrote. It runs in its own throwaway web view: no
/// cookies or storage kept, no access to the app, and links open in Safari
/// instead of inside the preview.
struct HTMLPreview: UIViewRepresentable {
    let html: String

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .white
        view.loadHTMLString(html, baseURL: nil)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            if action.navigationType == .linkActivated, let url = action.request.url,
               ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
                await UIApplication.shared.open(url)
                return .cancel
            }
            let scheme = action.request.url?.scheme?.lowercased() ?? "about"
            return scheme == "about" || action.targetFrame?.isMainFrame == false ? .allow : .cancel
        }
    }
}
