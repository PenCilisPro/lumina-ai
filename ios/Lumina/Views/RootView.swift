import SwiftUI
import Combine

/// The Luminas: the tabs of the system tab bar and the space switcher.
/// Lumina Bot is its own app now (ios-bot/), so it isn't a tab here.
enum AppTab: String, CaseIterable, Identifiable {
    case chat, code, creations, tasks
    var id: Self { self }

    var label: LocalizedStringKey {
        switch self {
        case .chat: return "Chat"
        case .code: return "Code"
        case .creations: return "Creations"
        case .tasks: return "Schedule"
        }
    }

    var name: String {
        switch self {
        case .chat: return "Lumina"
        case .code: return "Lumina Code"
        case .creations: return "Lumina Creations"
        case .tasks: return String(localized: "Scheduled")
        }
    }

    var summary: LocalizedStringKey {
        switch self {
        case .chat: return "Chat, search, photos and PDFs"
        case .code: return "Terminal for building and debugging"
        case .creations: return "Pages, code, documents and images Lumina made"
        case .tasks: return "Tasks that run on their own"
        }
    }

    var icon: String {
        switch self {
        case .chat: return "bubble.left"
        case .code: return "apple.terminal"
        case .creations: return "square.on.circle"
        case .tasks: return "clock"
        }
    }
}

/// Sheets opened from anywhere (account menu, upgrade prompts, links).
enum AppSheet: Identifiable {
    case settings
    case usage
    case plans(String?)
    case changelog
    case taskRun(String)
    case library
    case plugins
    case getBot

    var id: String {
        switch self {
        case .settings: return "settings"
        case .usage: return "usage"
        case .plans(let r): return "plans" + (r ?? "")
        case .changelog: return "changelog"
        case .taskRun(let id): return "run" + id
        case .library: return "library"
        case .plugins: return "plugins"
        case .getBot: return "getBot"
        }
    }
}

/// Shared navigation: any view can switch spaces or open a sheet.
@MainActor
@Observable
final class AppRouter {
    var tab: AppTab = .chat
    var sheet: AppSheet? = nil
    var drawerOpen = false
    /// A finger is dragging, or did just now. The sidebar moves with the finger,
    /// so without this swiping it away would also open the chat under it.
    var swiping = false
    /// A call with Lumi is on: the screen stays awake.
    var inCall = false
    /// The same in Lumina Code. One talk at a time: this one ends the chat's.
    var codeTalk = false
    /// Open chat (nil = new chat).
    var chatID: String? = nil
    /// A picture to make again or change, picked from Library or Creations;
    /// the Images composer takes its prompt and clears this.
    var imageDraft: GeneratedImage? = nil
    /// With imageDraft: generate it again right away instead of just filling in.
    var imageDraftRun = false

    init() {
        // Screenshot mode opens the screen being captured.
        switch DemoMode.screen {
        case "chat", "chat-waiting", "read-aloud", "chat-memory", "attach", "attach-more", "attach-skills", "attach-ultra", "slash", "models", "models-effort", "models-more", "chat-typing", "anim-ultra": chatID = DemoMode.chatID
        case let s where s.hasPrefix("context") || s.hasPrefix("chat-activity") || s.hasPrefix("chat-file") || s == "chat-command" || s.hasPrefix("chat-jobs") || s.hasPrefix("call"):
            chatID = DemoMode.chatID
        case "drawer": chatID = DemoMode.chatID; drawerOpen = true
        case let s where s.hasPrefix("settings"): sheet = .settings
        case let s where s.hasPrefix("tasks"): tab = .tasks
        case let s where s.hasPrefix("creations"): tab = .creations
        case let s where s.hasPrefix("library"): sheet = .library
        case let s where s.hasPrefix("plugins"): sheet = .plugins
        case "get-bot": sheet = .getBot
        case "anim-copy", "anim-tabs": chatID = DemoMode.chatID
        case "anim-chips": tab = .creations
        case let s where s.hasPrefix("code"): tab = .code
        default: break
        }
    }

    func upgrade(_ reason: String? = nil) { sheet = .plans(reason) }
}

/// Signed-in shell: the four spaces side by side, each a NavigationStack
/// with a toolbar (☰, the space switcher, ✎). Picking a space in Lumina's
/// tab bar (LiquidTabBar) shows it at once, as in Lumina Bot. Lumina's
/// sidebar slides in from the left (tap ☰ or swipe right).
struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CodeStore.self) private var code
    @Environment(TasksService.self) private var tasks
    @Environment(ImagesStore.self) private var images
    @Environment(SyncService.self) private var sync
    @Environment(MemoryStore.self) private var memory
    @Environment(SkillStore.self) private var skills
    @Environment(ConnectorStore.self) private var connectors
    @Environment(\.scenePhase) private var scenePhase

    @State private var router = AppRouter()
    @State private var drag: CGFloat = 0
    /// The tab bar steps aside while the keyboard is up, as the system's did.
    @State private var keyboardUp = false
    @GestureState private var fingerMoving = false
    /// And while photos or the camera are open in the keyboard's place.
    private var barAway: Bool { keyboardUp || AttachDock.shared.isOpen }
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private var reduceMotion: Bool { systemReduceMotion || settings.reduceMotion }

    var body: some View {
        GeometryReader { geo in
            let width = min(300, geo.size.width * 0.82)
            let offset = drawerOffset(width: width)
            let progress = 1 + offset / width     // 0 closed … 1 open

            ZStack(alignment: .leading) {
                pager

                Color.black.opacity(0.5 * progress)
                    .ignoresSafeArea()
                    .allowsHitTesting(router.drawerOpen)
                    .onTapGesture { setDrawer(false) }

                // the drawer's shadow, gone once it's closed: at the edge of
                // the screen it would show as a grey strip
                Theme.app
                    .frame(width: width)
                    .shadow(color: .black.opacity((Theme.isDark ? 0.35 : 0.1) * progress), radius: 18, x: 6)
                    .offset(x: offset)
                    .ignoresSafeArea()
                    .allowsHitTesting(false)

                DrawerView(onClose: { setDrawer(false) })
                    .frame(width: width)
                    .offset(x: offset)
                    .accessibilityHidden(!router.drawerOpen)
            }
            // Drags that start on the tab bar belong to it.
            .simultaneousGesture(drawerSwipe(width: width, tabBarTop: geo.size.height - 90))
            // Also when scrolling takes the finger over, and the drag never ends.
            .onChange(of: fingerMoving) { _, moving in
                guard !moving else { return }
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(120))
                    if !fingerMoving { router.swiping = false }
                }
            }
        }
        .environment(router)
        .sheet(item: $router.sheet) { sheet in
            sheetView(sheet)
                .environment(auth)
                .environment(store)
                .environment(settings)
                .environment(account)
                .environment(code)
                .environment(skills)
                .environment(connectors)
                .environment(tasks)
                .environment(images)
                .environment(sync)
                .environment(memory)
                .environment(router)
                .themedSheet()
        }
        .modifier(ReplyLifecycle(router: router))
        .task { await playTabsDemo() }
        .task {
            #if DEBUG
            if DemoMode.screen == "selftest" { await SelfTest.run() }
            #endif
            guard DemoMode.screen == "icon-live" else { return }
            try? await Task.sleep(for: .seconds(1.5))
            try? await UIApplication.shared.setAlternateIconName("AppIcon-Lumi")
        }
        .task {
            // Read aloud uses the natural voices, for signed-in people.
            let auth = auth
            ReadAloud.shared.token = { try? await auth.validAccessToken() }
            await account.refresh(auth: auth)
            await sync.start(store: store, auth: auth)
            await tasks.load(auth: auth)
            await images.startSync(auth: auth)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task {
                    await account.refresh(auth: auth)
                    await sync.sync()
                    await tasks.load(auth: auth)
                    await images.syncNow()
                }
            } else if phase == .background {
                sync.flush()
            }
        }
        .onChange(of: store.isStreaming) { _, streaming in
            if !streaming { Task { await account.refresh(auth: auth) } }
        }
        .onChange(of: code.generating) { _, on in
            if !on { Task { await account.refresh(auth: auth) } }
        }
        // Settings › General › Keep screen on while replying.
        .onChange(of: router.inCall || router.codeTalk || settings.keepAwake && (store.isStreaming || code.generating), initial: true) { _, awake in
            UIApplication.shared.isIdleTimerDisabled = awake
        }
        .onChange(of: router.tab) { _, tab in
            AttachDock.shared.close()
            if tab == .tasks { Task { await tasks.load(auth: auth) } }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            // On the keyboard's own curve, so the message box travels with it.
            withAnimation(MenuLook.keyboard(reduceMotion)) { keyboardUp = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            withAnimation(MenuLook.keyboard(reduceMotion)) { keyboardUp = false }
        }
        .onReceive(NotificationCenter.default.publisher(for: AppDelegate.openRun)) { note in
            if let id = note.object as? String {
                router.tab = .tasks
                router.sheet = .taskRun(id)
            }
        }
        // iPad / hardware keyboard shortcuts, as on the website.
        .background {
            Group {
                Button("") { newItem() }.keyboardShortcut("o", modifiers: [.command, .shift])
                Button("") { router.sheet = .settings }.keyboardShortcut(",", modifiers: .command)
                Button("") { setDrawer(!router.drawerOpen) }.keyboardShortcut("s", modifiers: [.command, .shift])
                Button("") { router.tab = router.tab == .code ? .chat : .code }.keyboardShortcut("j", modifiers: .command)
            }
            .opacity(0)
            .accessibilityHidden(true)
        }
    }

    // MARK: tabs

    /// The tab bar's height with the space around it.
    private static let barSpace: CGFloat = BarMetrics.height + 8

    /// The spaces side by side. Only the one showing takes touches and is
    /// read by VoiceOver; the others wait off screen, keeping their place,
    /// as the system tab view did. Switching is instant, like Lumina Bot's:
    /// sliding four whole screens across made the bar feel heavy.
    private var pager: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let index = CGFloat(AppTab.allCases.firstIndex(of: router.tab) ?? 0)
            HStack(spacing: 0) {
                ForEach(AppTab.allCases) { t in
                    NavigationStack {
                        screen(t)
                            // Room for the tab bar, so the composer and lists end above it.
                            .safeAreaInset(edge: .bottom, spacing: 0) {
                                Color.clear
                                    .frame(height: barAway ? 0 : Self.barSpace)
                                    .allowsHitTesting(false)
                            }
                            .keyboardCoversPanel()
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background { AmbientBackground() }
                            .navigationBarTitleDisplayMode(.inline)
                            .toolbar { toolbar(t) }
                            .toolbarColorScheme(t == .code ? .dark : nil, for: .navigationBar)
                    }
                    .frame(width: w)
                    .allowsHitTesting(t == router.tab)
                    .accessibilityHidden(t != router.tab)
                }
            }
            .frame(width: w, alignment: .leading)
            // Never slides, whatever animation the change came in with.
            .animation(nil) { $0.offset(x: -index * w) }
        }
        .background { AmbientBackground() }
        .overlay(alignment: .bottom) {
            if !barAway { BarFade() }
        }
        .overlay(alignment: .bottom) {
            if !barAway {
                LiquidTabBar(items: barItems, selected: router.tab, onSelect: { open($0) })
                    .padding(.horizontal, 14)
                    .padding(.top, 6)
                    .padding(.bottom, 2)
                    .transition(.opacity.combined(with: .offset(y: 12)))
            }
        }
        .tint(Theme.accent)
    }

    private var barItems: [BarItem<AppTab>] {
        AppTab.allCases.map { t in
            BarItem(tab: t, label: t.label, icon: t.icon, badge: t == .tasks ? tasks.unseen : 0,
                    locked: !account.canUse(space: space(t)))
        }
    }

    @ViewBuilder private func screen(_ t: AppTab) -> some View {
        switch t {
        case .chat: ChatView()
        case .code: CodeView()
        case .creations: CreationsView()
        case .tasks: TasksView()
        }
    }

    /// Screen recordings (ios/scripts/animations.sh): visit every tab and back,
    /// so the tab bar's sliding highlight shows.
    private func playTabsDemo() async {
        guard DemoMode.screen == "anim-tabs" else { return }
        try? await Task.sleep(for: .seconds(2.5))
        for t in [AppTab.code, .creations, .tasks, .creations, .code, .chat] {
            router.tab = t   // as a tap does: the bar animates its own lens
            try? await Task.sleep(for: .seconds(1.1))
        }
    }

    // MARK: navigation bar

    /// ☰ · "Trip to Japan · 23% ⌄" · ✎ — on iOS 26 the buttons sit in
    /// the system's glass, like Mail or Notes. Lumina Code's is its
    /// terminal's title row, with the VM's screen beside ✎.
    @ToolbarContentBuilder private func toolbar(_ t: AppTab) -> some ToolbarContent {
        // The terminal is dark in every theme, and it reaches up behind this bar.
        let ink = t == .code ? Color(hex: 0xe8e8ec) : Theme.text
        ToolbarItem(placement: .topBarLeading) {
            Button { setDrawer(true) } label: {
                Icon("line.3.horizontal", size: 22)
                    .foregroundStyle(ink)
            }
            .accessibilityLabel("Open menu")
        }
        ToolbarItem(placement: .principal) {
            if t == .code { CodeTitle() } else { spaceMenu(t) }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            if t == .code && code.usesVM {
                Button { code.command("/screen", settings: settings, auth: auth) } label: {
                    Icon("display", size: 21)
                        .foregroundStyle(code.showScreen ? Theme.accent : ink)
                }
                .accessibilityLabel("Show Lumina's screen")
            }
            Button(action: newItem) {
                Icon("square.and.pencil", size: 21)
                    .foregroundStyle(ink)
                    .opacity(t == .code && code.generating ? 0.4 : 1)
            }
            // A new session would cut off the reply being written.
            .disabled(t == .code && code.generating)
            .accessibilityLabel(LocalizedStringKey(t == .code ? "New session" : "New chat"))
        }
    }

    /// The open chat's name and today's usage, with ⌄: switches between
    /// Lumina, Code, Creations and Scheduled.
    private func spaceMenu(_ page: AppTab) -> some View {
        Menu {
            ForEach(AppTab.allCases) { t in
                Button {
                    open(t)
                } label: {
                    Label {
                        Text(verbatim: t.name + (account.canUse(space: space(t)) ? "" : " 🔒"))
                    } icon: {
                        page == t ? Icons.image("checkmark") : Icons.image(t.icon)
                    }
                }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: title(page))
                    .font(.headline)
                    .lineLimit(1)
                    .truncationMode(.tail)
                if showsUsage(page), let pct = account.usedPercent {
                    Text(verbatim: "· \(pct)%")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Theme.muted)
                        .monospacedDigit()
                        .layoutPriority(1)
                }
                Icon("chevron.down", size: 15)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }
                    .foregroundStyle(Theme.muted)
            }
            .foregroundStyle(Theme.text)
            .frame(maxWidth: 240)
        }
        .accessibilityLabel("Switch Lumina")
    }

    private func open(_ t: AppTab) {
        guard account.canUse(space: space(t)) else {
            router.upgrade(String(localized: "\(t.name) is included with Pro and above."))
            return
        }
        router.tab = t
    }

    @ViewBuilder private func sheetView(_ sheet: AppSheet) -> some View {
        switch sheet {
        case .settings: SettingsView()
        case .usage: UsageSheet()
        case .plans(let reason): PlansSheet(reason: reason)
        case .changelog: NavigationStack { ChangelogView() }
        case .taskRun(let id): TaskRunSheet(runID: id)
        case .library: LibrarySheet()
        case .plugins: PluginsView()
        case .getBot: GetBotSheet()
        }
    }

    private func showsUsage(_ t: AppTab) -> Bool { t == .chat }

    private func title(_ t: AppTab) -> String {
        switch t {
        case .chat:
            if let c = store.conversation(router.chatID), !c.messages.isEmpty { return c.displayTitle }
            return String(localized: "New chat")
        case .code, .creations, .tasks:
            return t.name
        }
    }

    /// ✎ in the navigation bar: a new chat, or a new Code session.
    private func newItem() {
        switch router.tab {
        case .chat, .creations, .tasks:
            if router.tab != .chat { router.tab = .chat }
            router.chatID = nil
        case .code:
            code.newSession()
        }
        setDrawer(false)
    }

    // MARK: drawer

    private func drawerOffset(width: CGFloat) -> CGFloat {
        router.drawerOpen ? min(0, max(-width, drag)) : -width + max(0, min(width, drag))
    }

    private func setDrawer(_ open: Bool) {
        if open { hideKeyboard(); AttachDock.shared.close() }
        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) {
            router.drawerOpen = open
            drag = 0
        }
    }

    /// Swipe right anywhere to pull the sidebar out, left to push it away.
    /// Drags that start on the tab bar (below `tabBarTop`) belong to it.
    private func drawerSwipe(width: CGFloat, tabBarTop: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 18)
            .updating($fingerMoving) { _, moving, _ in moving = true }
            .onChanged { v in
                router.swiping = true
                guard v.startLocation.y < tabBarTop, !EffortLook.held else { return }
                guard abs(v.translation.width) > abs(v.translation.height) * 1.4 else { return }
                if router.drawerOpen ? v.translation.width < 0 : v.translation.width > 0 {
                    drag = v.translation.width
                }
            }
            .onEnded { v in
                guard drag != 0 else { return }
                let projected = v.predictedEndTranslation.width
                if router.drawerOpen {
                    setDrawer(!(projected < -width / 2))
                } else {
                    setDrawer(projected > width / 2)
                }
            }
    }
}

func space(_ t: AppTab) -> String {
    switch t {
    case .chat: return "chat"
    case .code: return "code"
    // Everyone can see what Lumina made; making images is still Pro.
    case .creations: return "chat"
    case .tasks: return "tasks"
    }
}

func hideKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}
