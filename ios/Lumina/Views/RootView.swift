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
    case getBot

    var id: String {
        switch self {
        case .settings: return "settings"
        case .usage: return "usage"
        case .plans(let r): return "plans" + (r ?? "")
        case .changelog: return "changelog"
        case .taskRun(let id): return "run" + id
        case .library: return "library"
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
        case "chat", "attach", "models": chatID = DemoMode.chatID
        case "drawer": chatID = DemoMode.chatID; drawerOpen = true
        case let s where s.hasPrefix("settings"): sheet = .settings
        case let s where s.hasPrefix("tasks"): tab = .tasks
        case let s where s.hasPrefix("creations"): tab = .creations
        case let s where s.hasPrefix("library"): sheet = .library
        case "get-bot": sheet = .getBot
        case "anim-copy": chatID = DemoMode.chatID
        case "anim-chips": tab = .creations
        case let s where s.hasPrefix("code"): tab = .code
        default: break
        }
    }

    func upgrade(_ reason: String? = nil) { sheet = .plans(reason) }
}

/// Signed-in shell, built from the system's own pieces so it looks and
/// behaves like every other iPhone app: a TabView (Liquid Glass tab bar
/// on iOS 26, the standard bar before), a NavigationStack per space with
/// a toolbar (☰, the space switcher, ✎), and Lumina's sidebar that
/// slides in from the left (tap ☰ or swipe right).
struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CodeStore.self) private var code
    @Environment(TasksService.self) private var tasks
    @Environment(ImagesStore.self) private var images
    @Environment(SyncService.self) private var sync
    @Environment(SkillStore.self) private var skills
    @Environment(ConnectorStore.self) private var connectors
    @Environment(\.scenePhase) private var scenePhase

    @State private var router = AppRouter()
    @State private var drag: CGFloat = 0

    var body: some View {
        GeometryReader { geo in
            let width = min(300, geo.size.width * 0.82)
            let offset = drawerOffset(width: width)
            let progress = 1 + offset / width     // 0 closed … 1 open

            ZStack(alignment: .leading) {
                tabView

                Color.black.opacity(0.5 * progress)
                    .ignoresSafeArea()
                    .allowsHitTesting(router.drawerOpen)
                    .onTapGesture { setDrawer(false) }

                DrawerView(onClose: { setDrawer(false) })
                    .frame(width: width)
                    .offset(x: offset)
                    .accessibilityHidden(!router.drawerOpen)
            }
            // Drags that start on the tab bar belong to it.
            .simultaneousGesture(drawerSwipe(width: width, tabBarTop: geo.size.height - 90))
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
                .environment(router)
                .themedSheet()
        }
        .task { await playTabsDemo() }
        .task {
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
        .onChange(of: settings.keepAwake && (store.isStreaming || code.generating), initial: true) { _, awake in
            UIApplication.shared.isIdleTimerDisabled = awake
        }
        .onChange(of: router.tab) { _, tab in
            if tab == .tasks { Task { await tasks.load(auth: auth) } }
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

    /// The system tab bar. Spaces the plan doesn't include show a lock and
    /// open the plans sheet instead of switching.
    private var tabView: some View {
        TabView(selection: tabSelection) {
            ForEach(AppTab.allCases) { t in
                NavigationStack {
                    screen(t)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background { AmbientBackground() }
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar { toolbar }
                }
                .tabItem {
                    Label { Text(t.label) } icon: {
                        account.canUse(space: space(t)) ? Icons.image(t.icon) : Image(systemName: "lock")
                    }
                }
                .badge(t == .tasks ? tasks.unseen : 0)
                .tag(t)
            }
        }
        .tint(Theme.accent)
        .modifier(MinimizeTabBarOnScroll())
    }

    private var tabSelection: Binding<AppTab> {
        Binding(
            get: { router.tab },
            set: { t in open(t) }
        )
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
            withAnimation(.spring(duration: 0.32, bounce: 0.2)) { router.tab = t }
            try? await Task.sleep(for: .seconds(1.1))
        }
    }

    // MARK: navigation bar

    /// ☰ · "Trip to Japan · 23% ⌄" · ✎ — on iOS 26 the buttons sit in
    /// the system's glass, like Mail or Notes.
    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button { setDrawer(true) } label: {
                Icon("line.3.horizontal", size: 22)
                    .foregroundStyle(Theme.text)
            }
            .accessibilityLabel("Open menu")
        }
        ToolbarItem(placement: .principal) {
            spaceMenu
        }
        ToolbarItem(placement: .topBarTrailing) {
            Button(action: newItem) {
                Icon("square.and.pencil", size: 21)
                    .foregroundStyle(Theme.text)
            }
            .accessibilityLabel(LocalizedStringKey(router.tab == .code ? "New session" : "New chat"))
        }
    }

    /// The open chat's name and today's usage, with ⌄: switches between
    /// Lumina, Code, Creations and Scheduled.
    private var spaceMenu: some View {
        Menu {
            ForEach(AppTab.allCases) { t in
                Button {
                    open(t)
                } label: {
                    Label {
                        Text(verbatim: t.name + (account.canUse(space: space(t)) ? "" : " 🔒"))
                    } icon: {
                        router.tab == t ? Icons.image("checkmark") : Icons.image(t.icon)
                    }
                }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: title)
                    .font(.headline)
                    .lineLimit(1)
                    .truncationMode(.tail)
                if showsUsage, let pct = account.usedPercent {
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
        case .getBot: GetBotSheet()
        }
    }

    private var showsUsage: Bool { router.tab == .chat || router.tab == .code }

    private var title: String {
        switch router.tab {
        case .chat:
            if let c = store.conversation(router.chatID), !c.messages.isEmpty { return c.displayTitle }
            return String(localized: "New chat")
        case .code:
            return code.current.messages.isEmpty ? String(localized: "New session") : code.current.title
        case .creations, .tasks:
            return router.tab.name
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
        if open { hideKeyboard() }
        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) {
            router.drawerOpen = open
            drag = 0
        }
    }

    /// Swipe right anywhere to pull the sidebar out, left to push it away.
    /// Drags that start on the tab bar (below `tabBarTop`) belong to it.
    private func drawerSwipe(width: CGFloat, tabBarTop: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 18)
            .onChanged { v in
                guard v.startLocation.y < tabBarTop else { return }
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

/// iOS 26: the tab bar shrinks while you scroll down and comes back when
/// you scroll up, as in Music and News.
private struct MinimizeTabBarOnScroll: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.tabBarMinimizeBehavior(.onScrollDown)
        } else {
            content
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
