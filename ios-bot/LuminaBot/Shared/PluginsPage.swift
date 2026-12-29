import SafariServices
import SwiftUI

// The Plugins page: connectors and skills in one place. Both iPhone apps
// carry this file and it must be the same in both (test/ios-shared.test.js).
// What's on it, and what the buttons do, comes from each app's PluginsView.

/// Something you can add: a connector or a skill.
struct PluginItem: Identifiable {
    enum Mark { case connector(ConnectorInfo), line(String) }
    enum State {
        /// The button's words, and whether it can be pressed.
        case add(LocalizedStringKey, ready: Bool = true)
        /// You have it: its word, and what its menu offers.
        case on(LocalizedStringKey, [PluginAction])
        case busy
    }

    /// "connector:notion", "skill:quiz"
    let id: String
    let name: String
    let summary: String
    /// A quieter line under it: "Skill · Lumina".
    var detail: String? = nil
    let mark: Mark
    /// A PluginTopic's id, or "" for none.
    let topic: String
    let state: State
    var act: () -> Void = {}

    var isConnector: Bool { if case .connector = mark { return true } else { return false } }
    var isOn: Bool { if case .on = state { return true } else { return false } }
}

struct PluginAction: Identifiable {
    let title: LocalizedStringKey
    var destructive = false
    let run: () -> Void
    let id = UUID()
}

/// What plugins are for: the website marketplace's topics (js/market-page.js).
struct PluginTopic: Identifiable {
    let id: String
    let title: LocalizedStringKey
    /// The icon of a skill in it.
    let icon: String

    static let all: [PluginTopic] = [
        PluginTopic(id: "files", title: "Files & notes", icon: "doc.text"),
        PluginTopic(id: "comms", title: "Messages & meetings", icon: "bubble.left"),
        PluginTopic(id: "pm", title: "Tasks & projects", icon: "checklist"),
        PluginTopic(id: "learn", title: "Studying", icon: "book.closed"),
        PluginTopic(id: "write", title: "Writing", icon: "pencil"),
        PluginTopic(id: "design", title: "Design & media", icon: "photo"),
        PluginTopic(id: "code", title: "Code", icon: "chevron.left.forwardslash.chevron.right"),
        PluginTopic(id: "think", title: "Thinking & planning", icon: "brain"),
        PluginTopic(id: "search", title: "Search & research", icon: "magnifyingglass"),
        PluginTopic(id: "data", title: "Data & forms", icon: "square.on.circle"),
        PluginTopic(id: "business", title: "Business", icon: "laptopcomputer")
    ]

    static func icon(_ id: String) -> String { all.first { $0.id == id }?.icon ?? "sparkles" }

    /// The connector catalog's own groups that go by another name here.
    static func of(connector cat: String) -> String {
        switch cat {
        case "dev": return "code"
        case "productivity": return "files"
        default: return cat
        }
    }
}

struct PluginsPage<Extra: View>: View {
    let items: [PluginItem]
    /// Why nothing can be connected right now, if so.
    var note: String? = nil
    let onClose: () -> Void
    /// Under the connected list: each app's own switches and links.
    @ViewBuilder let extra: () -> Extra

    /// "all", "connected", "start" or a topic's id.
    @State private var tab = DemoMode.screen.hasSuffix("plugins-connected") ? "connected" : "all"
    @State private var query = DemoMode.screen.hasSuffix("plugins-search") ? "design" : ""
    @FocusState private var searching: Bool

    private static var start: [String] {
        ["connector:google", "skill:translate", "connector:notion", "skill:quiz", "connector:canva", "connector:github",
         "skill:writing", "connector:linear", "skill:study", "connector:context7"]
    }
    private static var perGroup: Int { 6 }
    private static var side: CGFloat { 18 }

    private var words: String { query.trimmingCharacters(in: .whitespaces).lowercased() }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if words.isEmpty {
                    PluginsTitle()
                    PluginChips(items: items) { query = $0.name }
                        .padding(.bottom, 16)
                    tabs
                    listing
                } else {
                    results
                }
            }
            .padding(.top, 6)
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.immediately)
        .safeAreaInset(edge: .top, spacing: 0) { top }
        .safeAreaInset(edge: .bottom, spacing: 0) { search }
        .background(Theme.background.ignoresSafeArea())
        .foregroundStyle(Theme.text)
    }

    // MARK: top and bottom

    private var top: some View {
        let on = items.filter { $0.isConnector && $0.isOn }
        return HStack {
            Button(action: onClose) {
                Icon("xmark", size: 21)
                    .frame(width: 46, height: 46)
                    .quietGlass(Circle(), fill: Theme.surface, interactive: true)
                    .contentShape(Circle())
            }
            .accessibilityLabel(Text("Close"))
            Spacer()
            Button { choose("connected") } label: {
                HStack(spacing: 7) {
                    ForEach(on.prefix(3)) { PluginMark(item: $0, size: 22) }
                    (Text(verbatim: "\(on.count)").fontWeight(.bold) + Text(verbatim: " ") + Text("connected"))
                        .font(.system(size: 16))
                        .padding(.leading, on.isEmpty ? 0 : 3)
                }
                .padding(.horizontal, 16)
                .frame(height: 46)
                .quietGlass(Capsule(), fill: Theme.surface, interactive: true)
                .contentShape(Capsule())
            }
        }
        .buttonStyle(PressableStyle())
        .padding(.horizontal, Self.side)
        .padding(.top, 12)
        .padding(.bottom, 8)
    }

    private var search: some View {
        HStack(spacing: 12) {
            Icon("magnifyingglass", size: 20).foregroundStyle(Theme.textSecondary)
            TextField("Search \(items.count) plugins", text: $query, prompt: .hint("Search \(items.count) plugins"))
                .font(.system(size: 17))
                .submitLabel(.search)
                .autocorrectionDisabled()
                .focused($searching)
            if !query.isEmpty {
                Button { query = ""; searching = false } label: {
                    Icon("xmark", size: 18).foregroundStyle(Theme.textSecondary)
                        .frame(width: 30, height: 30)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("Clear search"))
            }
        }
        .padding(.horizontal, 20)
        .frame(height: 56)
        .quietGlass(Capsule(), fill: Theme.surface)
        .contentShape(Capsule())
        .onTapGesture { searching = true }
        .padding(.horizontal, Self.side)
        .padding(.bottom, 8)
    }

    // MARK: tabs

    private func choose(_ id: String) {
        query = ""
        searching = false
        withAnimation(.snappy(duration: 0.25)) { tab = id }
    }

    /// Topics with something in them.
    private var topics: [PluginTopic] { PluginTopic.all.filter { t in items.contains { $0.topic == t.id } } }

    private var tabs: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    tabButton("all", "All")
                    tabButton("connected", "Connected")
                    ForEach(topics) { tabButton($0.id, $0.title) }
                }
                .padding(.horizontal, Self.side)
            }
            .onChange(of: tab) { _, id in withAnimation(.snappy(duration: 0.25)) { proxy.scrollTo(id, anchor: .center) } }
        }
        .padding(.bottom, 18)
    }

    private func tabButton(_ id: String, _ title: LocalizedStringKey) -> some View {
        let on = tab == id
        return Button { choose(id) } label: {
            Text(title)
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(on ? Theme.onText : Theme.textSecondary)
                .padding(.horizontal, 15)
                .frame(height: 38)
                .background { if on { Capsule().fill(Theme.text) } }
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .id(id)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    // MARK: lists

    @ViewBuilder private var listing: some View {
        if let note {
            Text(verbatim: note)
                .font(.system(size: 14))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, Self.side)
                .padding(.bottom, 16)
        }
        switch tab {
        case "all":
            group("Start here", Array(starters.prefix(Self.perGroup)), to: "start")
            ForEach(topics) { t in
                let here = items.filter { $0.topic == t.id }
                group(t.title, Array(here.prefix(Self.perGroup)), to: t.id)
            }
        case "start":
            group("Start here", starters)
        case "connected":
            connected
        default:
            rows(items.filter { $0.topic == tab })
        }
    }

    private var starters: [PluginItem] { Self.start.compactMap { id in items.first { $0.id == id } } }

    @ViewBuilder private var connected: some View {
        let apps = items.filter { $0.isConnector && $0.isOn }
        let skills = items.filter { !$0.isConnector && $0.isOn }
        if apps.isEmpty {
            Text("No apps connected yet.")
                .font(.system(size: 16))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, Self.side)
                .padding(.bottom, 20)
        } else {
            rows(apps).padding(.bottom, 20)
        }
        if !skills.isEmpty { group("Skills", skills) }
        extra().padding(.horizontal, Self.side)
    }

    @ViewBuilder private var results: some View {
        let found = items.filter { ($0.name + " " + $0.summary).lowercased().contains(words) }
        // A match in the name comes before one in the text.
        let named = found.filter { $0.name.lowercased().contains(words) }
        let rest = found.filter { !$0.name.lowercased().contains(words) }
        if found.isEmpty {
            Text("Nothing matches “\(query)”.")
                .font(.system(size: 16))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, Self.side)
                .padding(.top, 20)
        } else {
            rows(named + rest).padding(.top, 8)
        }
    }

    /// A heading and its rows; the heading opens the whole list.
    @ViewBuilder private func group(_ title: LocalizedStringKey, _ list: [PluginItem], to: String? = nil) -> some View {
        if !list.isEmpty {
            Button { if let to { choose(to) } } label: {
                HStack(spacing: 6) {
                    Text(title).font(.system(size: 17, weight: .medium))
                    if to != nil { Icon("chevron.right", size: 15).foregroundStyle(Theme.muted) }
                }
                .frame(height: 34)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .allowsHitTesting(to != nil)
            .padding(.horizontal, Self.side)
            rows(list).padding(.bottom, 22)
        }
    }

    private func rows(_ list: [PluginItem]) -> some View {
        ForEach(Array(list.enumerated()), id: \.element.id) { i, item in
            PluginRow(item: item, last: i == list.count - 1)
                .padding(.horizontal, 18)
        }
    }
}

/// A plugin in the list: its mark, what it does, and its button.
private struct PluginRow: View {
    let item: PluginItem
    let last: Bool

    var body: some View {
        HStack(spacing: 14) {
            PluginMark(item: item, size: 44)
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: item.name)
                        .font(.system(size: 17, weight: .medium))
                        .lineLimit(1)
                    Text(verbatim: item.summary)
                        .font(.system(size: 14.5))
                        .foregroundStyle(Theme.textSecondary)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    if let detail = item.detail {
                        Text(verbatim: detail).font(.system(size: 14)).foregroundStyle(Theme.muted).lineLimit(1)
                    }
                }
                .layoutPriority(1)
                Spacer(minLength: 4)
                button
            }
            .padding(.vertical, 13)
            .frame(minHeight: 76)
            .overlay(alignment: .bottom) {
                if !last { Rectangle().fill(Theme.edge).frame(height: 0.75) }
            }
        }
    }

    @ViewBuilder private var button: some View {
        switch item.state {
        case .busy:
            ProgressView().frame(width: 72, height: 34)
        case .add(let title, let ready):
            Button(action: item.act) { capsule(Text(title)) }
                .buttonStyle(PressableStyle())
                .disabled(!ready)
                .opacity(ready ? 1 : 0.45)
                .accessibilityLabel(Text(title) + Text(verbatim: " " + item.name))
        case .on(let title, let actions):
            Menu {
                ForEach(actions) { a in
                    Button(role: a.destructive ? .destructive : nil, action: a.run) { Text(a.title) }
                }
            } label: {
                HStack(spacing: 5) {
                    Icon("checkmark", size: 16)
                    Text(title).font(.system(size: 15, weight: .medium)).lineLimit(1)
                }
                .fixedSize()
                .foregroundStyle(Theme.accent)
                .frame(height: 34)
                .contentShape(Rectangle())
            }
            .accessibilityLabel(Text(verbatim: item.name + ", ") + Text(title))
        }
    }

    private func capsule(_ title: Text) -> some View {
        title
            .font(.system(size: 15.5, weight: .semibold))
            .foregroundStyle(Theme.text)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 15)
            .frame(height: 35)
            .overlay { Capsule().strokeBorder(Theme.borderStrong, lineWidth: 1) }
            .contentShape(Capsule())
    }
}

/// A connector's logo on white, or a skill's line icon on grey.
struct PluginMark: View {
    let item: PluginItem
    let size: CGFloat

    var body: some View {
        switch item.mark {
        case .connector(let info):
            ConnectorLogo(info: info, size: size)
        case .line(let icon):
            RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                .fill(Theme.hover)
                .overlay { Icon(icon, size: size * 0.52).foregroundStyle(Theme.text) }
                .frame(width: size, height: size)
                .accessibilityHidden(true)
        }
    }
}

// MARK: - The moving chips

/// Whether the chips move, and which ones are up. The title's two buttons
/// and the chips share it.
@MainActor
@Observable
final class PluginDrift {
    static let shared = PluginDrift()
    /// nil until you press pause or play: then it follows Reduce Motion.
    private(set) var asked: Bool?
    private(set) var seed: UInt64 = 7

    func moving(_ still: Bool) -> Bool { asked ?? !still }
    func toggle(_ still: Bool) { asked = !moving(still) }
    func shuffle() { seed = UInt64.random(in: 1...UInt64.max) }
}

private struct PluginsTitle: View {
    @Environment(\.accessibilityReduceMotion) private var systemStill

    var body: some View {
        let still = MenuLook.still(systemStill)
        let drift = PluginDrift.shared
        let moving = drift.moving(still)
        HStack {
            Text("Plugins")
                .font(.system(size: 26, weight: .semibold))
                .accessibilityAddTraits(.isHeader)
            Spacer()
            HStack(spacing: 0) {
                Button { drift.toggle(still) } label: { icon(moving ? "pause" : "play") }
                    .accessibilityLabel(Text(moving ? "Pause" : "Play"))
                Rectangle().fill(Theme.edge).frame(width: 1, height: 20)
                Button { withAnimation(.easeInOut(duration: 0.3)) { drift.shuffle() } } label: { icon("shuffle") }
                    .accessibilityLabel(Text("Shuffle"))
            }
            .buttonStyle(.plain)
            .quietGlass(Capsule(), fill: Theme.surface)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
    }

    private func icon(_ name: String) -> some View {
        Icon(name, size: 19)
            .foregroundStyle(Theme.text)
            .frame(width: 47, height: 42)
            .contentShape(Rectangle())
    }
}

/// Three rows of chips that drift past each other. Each can be dragged and flicked.
private struct PluginChips: View {
    let items: [PluginItem]
    let onPick: (PluginItem) -> Void

    /// Enough to fill the widest iPhone and then some.
    private static let perRow = 10

    private func row(_ n: Int, seed: UInt64) -> [PluginItem] {
        var dice = Dice(state: seed)
        let mixed = items.shuffled(using: &dice)
        return mixed.enumerated().filter { $0.offset % 3 == n }.prefix(Self.perRow).map { $0.element }
    }

    var body: some View {
        let seed = PluginDrift.shared.seed
        VStack(spacing: 9) {
            PluginStrip(items: row(0, seed: seed), speed: 16, onPick: onPick)
            PluginStrip(items: row(1, seed: seed), speed: -12, onPick: onPick)
            PluginStrip(items: row(2, seed: seed), speed: 19, onPick: onPick)
        }
        .id(seed)
        .transition(.opacity)
    }

    /// The same mix for the same seed, so redrawing doesn't reshuffle.
    private struct Dice: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }
}

/// One row: its chips twice over, so it can go round and round.
private struct PluginStrip: View {
    let items: [PluginItem]
    /// Points a second; negative goes right.
    let speed: Double
    let onPick: (PluginItem) -> Void

    @Environment(\.accessibilityReduceMotion) private var systemStill

    var body: some View {
        let moving = PluginDrift.shared.moving(MenuLook.still(systemStill))
        LoopingRow(speed: speed, moving: moving, chips: AnyView(strip))
            .frame(height: 44)
    }

    private var strip: some View {
        HStack(spacing: 0) {
            half
            half.accessibilityHidden(true)
        }
        .fixedSize()
    }

    private var half: some View {
        HStack(spacing: 9) {
            ForEach(items) { item in
                Button { onPick(item) } label: {
                    HStack(spacing: 9) {
                        PluginMark(item: item, size: 23)
                        Text(verbatim: item.name).font(.system(size: 16.5)).lineLimit(1)
                    }
                    .padding(.leading, 11)
                    .padding(.trailing, 16)
                    .frame(height: 44)
                    .background(Capsule().fill(Theme.surface))
                    .overlay { Capsule().strokeBorder(Theme.edge, lineWidth: 1) }
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.trailing, 9)
    }
}

/// Drifts by itself and scrolls under a finger the way any iPhone list does:
/// drag it, flick it, and it picks the drift up again once it has slowed.
private struct LoopingRow: UIViewRepresentable {
    let speed: Double
    let moving: Bool
    let chips: AnyView

    func makeUIView(context: Context) -> LoopingScroll { LoopingScroll(chips) }

    func updateUIView(_ view: LoopingScroll, context: Context) {
        view.speed = speed
        view.moving = moving
        view.show(chips)
    }

    static func dismantleUIView(_ view: LoopingScroll, coordinator: ()) { view.stop() }
}

private final class LoopingScroll: UIScrollView {
    var speed: Double = 0
    var moving = false

    private let host: UIHostingController<AnyView>
    private var clock: CADisplayLink?
    /// How far along the drift is. The scroll view only stops on whole
    /// pixels, which would make so slow a drift stutter; `host` carries the rest.
    private var along: Double = 0
    /// 0 to 1: the drift starts gently after a flick.
    private var pace: Double = 1
    /// Room before the first chip, so a flick to the right never meets an edge.
    private let slack: CGFloat = 120

    init(_ chips: AnyView) {
        host = UIHostingController(rootView: chips)
        super.init(frame: .zero)
        host.safeAreaRegions = []
        host.view.backgroundColor = .clear
        addSubview(host.view)
        backgroundColor = .clear
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        bounces = false
        scrollsToTop = false
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func show(_ chips: AnyView) {
        host.rootView = chips
        let far = CGFloat.greatestFiniteMagnitude
        let size = host.sizeThatFits(in: CGSize(width: far, height: far))
        guard size.width > 1, size != contentSize else { return }
        host.view.transform = .identity
        host.view.frame = CGRect(origin: .zero, size: size)
        contentSize = size
        // Start among the first half's chips: VoiceOver skips the second's.
        contentOffset.x = slack + size.width / 8
    }

    /// Both halves look the same, so jumping by one of them can't be seen.
    override func layoutSubviews() {
        super.layoutSubviews()
        let half = contentSize.width / 2
        guard half > bounds.width + slack else { return }
        let x = contentOffset.x
        if x < slack { contentOffset.x = x + half } else if x >= slack + half { contentOffset.x = x - half }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        stop()
        guard window != nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        clock = link
    }

    func stop() {
        clock?.invalidate()
        clock = nil
    }

    @objc private func tick(_ link: CADisplayLink) {
        let held = isTracking || isDragging || isDecelerating
        guard moving, !held, !UIAccessibility.isVoiceOverRunning else {
            pace = 0
            return
        }
        // Someone else moved it, or it went round: carry on from there.
        if abs(along - Double(contentOffset.x)) > 1 { along = Double(contentOffset.x) }
        let dt = min(0.05, link.targetTimestamp - link.timestamp)
        pace = min(1, pace + dt / 0.6)
        along += speed * pace * dt
        contentOffset.x = CGFloat(along)
        host.view.transform = CGAffineTransform(translationX: contentOffset.x - CGFloat(along), y: 0)
    }
}

// MARK: - Connectors

/// A connector's logo on a white tile, so dark marks (GitHub, Notion,
/// Vercel) read on every theme. Services with no bundled mark get a
/// coloured letter.
struct ConnectorLogo: View {
    let info: ConnectorInfo
    var size: CGFloat = 32

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
        shape.fill(Color.white)
            .overlay {
                if info.id == "google" {
                    Image("GoogleG").resizable().scaledToFit().padding(size * 0.2)
                } else if info.hasLogo {
                    Image("Connectors/\(info.id)").resizable().scaledToFit().padding(size * 0.2)
                } else {
                    Text(verbatim: String(info.label.prefix(1)).uppercased())
                        .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
                        .foregroundStyle(Color(hex: UInt32(info.color.dropFirst(), radix: 16) ?? 0x6366F1))
                }
            }
            .overlay(shape.stroke(Color.black.opacity(0.08), lineWidth: 0.5))
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

/// The connectors as plugins, and what goes with connecting one: Safari for
/// the sign-in, the question before disconnecting, and what went wrong.
extension ConnectorStore {
    /// `pro`: opens the plans when yours has no connectors; nil when it has.
    func plugins(auth: AuthService, pro: (() -> Void)?, disconnect: @escaping (ConnectedRow) -> Void) -> [PluginItem] {
        let listed = ConnectorInfo.catalog.map { info in plugin(info, row: row(for: info), auth: auth, pro: pro, disconnect: disconnect) }
        let own = custom.map { r in
            plugin(ConnectorInfo(id: r.id, kind: "mcp", label: r.label, summary: r.url ?? "", url: r.url ?? "",
                                 color: "#6366F1", hasLogo: false),
                   row: r, auth: auth, pro: pro, disconnect: disconnect)
        }
        return own + listed
    }

    private func plugin(_ info: ConnectorInfo, row: ConnectedRow?, auth: AuthService, pro: (() -> Void)?,
                        disconnect: @escaping (ConnectedRow) -> Void) -> PluginItem {
        let state: PluginItem.State
        var act: () -> Void = {}
        if busy == info.id || (row != nil && busy == row?.id) {
            state = .busy
        } else if let row {
            state = .on("Connected", [PluginAction(title: "Disconnect", destructive: true) { disconnect(row) }])
        } else if let pro {
            state = .add("Pro")
            act = pro
        } else if needsSetup(info) {
            // GitHub, Google and a few services need an app made on the
            // website first; the phone opens that page instead of failing.
            state = .add("Set up", ready: serverReady)
            act = { self.signInURL = ConnectorStore.setupURL }
        } else {
            state = .add("Connect", ready: serverReady)
            act = { Task { await self.connect(info, auth: auth) } }
        }
        let account = (row?.account).flatMap { $0.isEmpty ? nil : $0 }
        return PluginItem(id: "connector:" + info.id, name: info.label, summary: info.summary, detail: account,
                          mark: .connector(info), topic: PluginTopic.of(connector: info.cat), state: state, act: act)
    }
}

struct ConnectorPrompts: ViewModifier {
    @Bindable var store: ConnectorStore
    let auth: AuthService
    @Binding var disconnecting: ConnectedRow?

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: Binding(get: { store.signInURL != nil },
                                        set: { if !$0 { store.signInURL = nil; Task { await store.load(auth: auth) } } })) {
                if let u = store.signInURL { SafariView(url: u).ignoresSafeArea() }
            }
            .confirmationDialog(Text(verbatim: disconnecting.map { String(localized: "Disconnect \($0.label)?") } ?? ""),
                                isPresented: Binding(get: { disconnecting != nil }, set: { if !$0 { disconnecting = nil } }),
                                titleVisibility: .visible) {
                Button("Disconnect", role: .destructive) {
                    if let c = disconnecting { Task { await store.disconnect(c, auth: auth) } }
                    disconnecting = nil
                }
            } message: {
                Text("It's removed from Lumina on every device.")
            }
    }
}
