import SwiftUI
import Combine

/// The Luminas, like the website's space switcher. Images is reached
/// from the sidebar and the switcher; the tab bar keeps the first four.
enum AppTab: String, CaseIterable, Identifiable {
    case chat, code, bot, tasks, images
    var id: Self { self }

    var label: LocalizedStringKey {
        switch self {
        case .chat: return "Chat"
        case .code: return "Code"
        case .bot: return "Bot"
        case .tasks: return "Schedule"
        case .images: return "Images"
        }
    }

    var name: String {
        switch self {
        case .chat: return "Lumina"
        case .code: return "Lumina Code"
        case .bot: return "Lumina Bot"
        case .tasks: return String(localized: "Scheduled")
        case .images: return String(localized: "Images")
        }
    }

    var summary: LocalizedStringKey {
        switch self {
        case .chat: return "Chat, search, photos and PDFs"
        case .code: return "Terminal for building and debugging"
        case .bot: return "Characters you text like people"
        case .tasks: return "Tasks that run on their own"
        case .images: return "Turn a description into a picture"
        }
    }

    var icon: String {
        switch self {
        case .chat: return "bubble.left"
        case .code: return "apple.terminal"
        case .bot: return "face.smiling"
        case .tasks: return "clock"
        case .images: return "photo.on.rectangle"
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

    var id: String {
        switch self {
        case .settings: return "settings"
        case .usage: return "usage"
        case .plans(let r): return "plans" + (r ?? "")
        case .changelog: return "changelog"
        case .taskRun(let id): return "run" + id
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

    func upgrade(_ reason: String? = nil) { sheet = .plans(reason) }
}

/// Signed-in shell, laid out like the mobile website: a glass top bar,
/// the open space, a glass tab bar, and the sidebar that slides in from
/// the left (tap ☰ or swipe right).
struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CodeStore.self) private var code
    @Environment(BotStore.self) private var bots
    @Environment(TasksService.self) private var tasks
    @Environment(ImagesStore.self) private var images
    @Environment(SyncService.self) private var sync
    @Environment(\.scenePhase) private var scenePhase

    @State private var router = AppRouter()
    @State private var drag: CGFloat = 0
    @State private var keyboardUp = false

    var body: some View {
        GeometryReader { geo in
            let width = min(300, geo.size.width * 0.82)
            let offset = drawerOffset(width: width)
            let progress = 1 + offset / width     // 0 closed … 1 open

            ZStack(alignment: .leading) {
                AmbientBackground()

                content
                    .safeAreaInset(edge: .top, spacing: 0) {
                        TopBar(title: title, usagePercent: showsUsage ? account.usedPercent : nil,
                               onMenu: { setDrawer(true) }, onNew: newItem)
                    }
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        if !keyboardUp {
                            TabBar()
                                .transition(.move(edge: .bottom).combined(with: .opacity))
                        }
                    }

                Color.black.opacity(0.5 * progress)
                    .ignoresSafeArea()
                    .allowsHitTesting(router.drawerOpen)
                    .onTapGesture { setDrawer(false) }

                DrawerView(onClose: { setDrawer(false) })
                    .frame(width: width)
                    .offset(x: offset)
                    .accessibilityHidden(!router.drawerOpen)
            }
            .simultaneousGesture(drawerSwipe(width: width, tabBarTop: keyboardUp ? .infinity : geo.size.height - 70))
        }
        .id(settings.theme + settings.accent)
        .environment(router)
        .animation(.easeOut(duration: 0.2), value: keyboardUp)
        .sheet(item: $router.sheet) { sheet in
            sheetView(sheet)
                .environment(auth)
                .environment(store)
                .environment(settings)
                .environment(account)
                .environment(code)
                .environment(bots)
                .environment(tasks)
                .environment(images)
                .environment(sync)
                .environment(router)
                .preferredColorScheme(Theme.scheme)
        }
        .task {
            await account.refresh(auth: auth)
            await sync.start(store: store, auth: auth)
            await tasks.load(auth: auth)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task {
                    await account.refresh(auth: auth)
                    await sync.sync()
                    await tasks.load(auth: auth)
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
        .onChange(of: router.tab) { _, tab in
            if tab == .tasks { Task { await tasks.load(auth: auth) } }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            keyboardUp = true
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            keyboardUp = false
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

    @ViewBuilder private var content: some View {
        switch router.tab {
        case .chat: ChatView()
        case .code: CodeView()
        case .bot: BotView()
        case .tasks: TasksView()
        case .images: ImagesView()
        }
    }

    @ViewBuilder private func sheetView(_ sheet: AppSheet) -> some View {
        switch sheet {
        case .settings: SettingsView()
        case .usage: UsageSheet()
        case .plans(let reason): PlansSheet(reason: reason)
        case .changelog: NavigationStack { ChangelogView() }
        case .taskRun(let id): TaskRunSheet(runID: id)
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
        case .bot, .tasks, .images:
            return router.tab.name
        }
    }

    /// ✎ in the top bar: a new chat, a new Code session, a new bot or task.
    private func newItem() {
        switch router.tab {
        case .chat, .bot, .tasks, .images:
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

// MARK: - Top bar

/// The glass capsule at the top: ☰, the space switcher (the open chat's
/// name and today's usage, with ⌄), ✎.
struct TopBar: View {
    @Environment(AppRouter.self) private var router
    @Environment(AccountState.self) private var account
    @Environment(TasksService.self) private var tasks
    let title: String
    let usagePercent: Int?
    let onMenu: () -> Void
    let onNew: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            Button(action: onMenu) {
                Image(systemName: "line.3.horizontal")
                    .font(.system(size: 19, weight: .regular))
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel("Open menu")

            spaceMenu

            Spacer(minLength: 4)

            Button(action: onNew) {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 19, weight: .regular))
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel(LocalizedStringKey(router.tab == .code ? "New session" : "New chat"))
        }
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 6)
        .frame(height: 54)
        .glass(Capsule())
        .padding(.horizontal, 10)
        .padding(.top, 2)
        .padding(.bottom, 4)
    }

    /// "Trip to Japan · 23% ⌄" — opens the Lumina / Code / Bot / Scheduled menu.
    private var spaceMenu: some View {
        Menu {
            ForEach(AppTab.allCases) { t in
                Button {
                    open(t)
                } label: {
                    Label {
                        Text(verbatim: t.name + (account.canUse(space: space(t)) ? "" : " 🔒"))
                    } icon: {
                        Image(systemName: router.tab == t ? "checkmark" : t.icon)
                    }
                }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: title)
                    .font(.system(size: 17, weight: .semibold))
                    .lineLimit(1)
                    .truncationMode(.tail)
                if let usagePercent {
                    Text(verbatim: "· \(usagePercent)%")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.muted)
                        .monospacedDigit()
                        .layoutPriority(1)
                }
                Image(systemName: "chevron.down")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.muted)
            }
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 6)
            .frame(height: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Switch Lumina")
    }

    private func open(_ t: AppTab) {
        if account.canUse(space: space(t)) {
            router.tab = t
        } else {
            router.upgrade(String(localized: "\(t.name) is included with Pro and above."))
        }
    }
}

func space(_ t: AppTab) -> String {
    switch t {
    case .chat: return "chat"
    case .code: return "code"
    case .bot: return "bot"
    case .tasks: return "tasks"
    case .images: return "images"
    }
}

// MARK: - Tab bar

/// Chat · Code · Bot · Schedule: a Liquid Glass capsule (iOS 26; frosted
/// glass before that) with a glass lens over the open space. Put your
/// thumb anywhere on the bar and slide: the lens follows the finger,
/// lifts while held, ticks as it crosses each space and snaps to the one
/// you let go on. A plain tap still just opens that space. Lock marks on
/// spaces the plan doesn't include, and the Scheduled badge.
struct TabBar: View {
    @Environment(AppRouter.self) private var router
    @Environment(AccountState.self) private var account
    @Environment(TasksService.self) private var tasks

    /// Finger x while touching the bar, nil when not.
    @State private var touchX: CGFloat? = nil
    /// True once the finger has slid, so a tap doesn't lift the lens.
    @State private var sliding = false
    /// The space under the finger, for the haptic tick and icon highlight.
    @State private var hovered: AppTab? = nil

    /// Images opens from the sidebar; the bar keeps four spaces.
    private let tabs: [AppTab] = [.chat, .code, .bot, .tasks]
    private let inset: CGFloat = 5
    private let height: CGFloat = 50

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width - inset * 2
            let slot = width / CGFloat(tabs.count)

            ZStack(alignment: .leading) {
                lens
                    .frame(width: slot, height: height)
                    .scaleEffect(sliding ? 1.14 : 1, anchor: .center)
                    // No lens while a space that isn't on the bar is open.
                    .opacity(sliding || tabs.contains(router.tab) ? 1 : 0)
                    .offset(x: lensCenter(slot: slot, width: width) - slot / 2)
                    .allowsHitTesting(false)

                HStack(spacing: 0) {
                    ForEach(tabs) { t in
                        item(t).frame(width: slot, height: height)
                    }
                }
            }
            .padding(inset)
            .contentShape(Capsule())
            .gesture(slide(slot: slot, width: width))
        }
        .frame(height: height + inset * 2)
        .modifier(BarGlass())
        .padding(.horizontal, 12)
        .padding(.bottom, 2)
        // Tick as the finger crosses into another space, and when one opens.
        .sensoryFeedback(.selection, trigger: hovered) { old, new in old != nil && new != nil }
        .sensoryFeedback(.selection, trigger: router.tab)
        .accessibilityElement(children: .contain)
    }

    // MARK: pieces

    private func item(_ t: AppTab) -> some View {
        let on = (hovered ?? router.tab) == t
        let locked = !account.canUse(space: space(t))
        return VStack(spacing: 3) {
            Image(systemName: t.icon)
                .font(.system(size: 19, weight: .regular))
                .scaleEffect(on ? 1.08 : 1)
                .overlay(alignment: .topTrailing) {
                    if locked {
                        Image(systemName: "lock.fill")
                            .font(.system(size: 8, weight: .bold))
                            .offset(x: 9, y: -3)
                    } else if t == .tasks && tasks.unseen > 0 {
                        Text(verbatim: tasks.unseen > 9 ? "9+" : "\(tasks.unseen)")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 4)
                            .frame(minWidth: 16, minHeight: 16)
                            .background(Capsule().fill(Theme.accent))
                            .offset(x: 11, y: -5)
                    }
                }
            Text(t.label)
                .font(.system(size: 12, weight: on ? .semibold : .medium))
        }
        .foregroundStyle(on ? Theme.text : Theme.muted)
        .animation(.easeOut(duration: 0.15), value: on)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(router.tab == t ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { select(t) }
    }

    /// The glass drop over the open space. At rest it's a soft fill; while
    /// you slide it lifts and turns into clear glass behind the icons.
    @ViewBuilder private var lens: some View {
        if #available(iOS 26.0, *) {
            Capsule()
                .fill(sliding ? Color.clear : Theme.hover)
                .glassEffect(sliding ? .clear.interactive() : .regular.tint(Theme.hover).interactive(),
                             in: Capsule())
        } else {
            Capsule()
                .fill(sliding ? AnyShapeStyle(.ultraThinMaterial) : AnyShapeStyle(Theme.hover))
                .overlay {
                    if sliding {
                        Capsule().strokeBorder(LinearGradient(colors: [Theme.rim, Theme.edge],
                                                              startPoint: .top, endPoint: .bottom),
                                               lineWidth: 1)
                    }
                }
                .shadow(color: .black.opacity(sliding ? 0.25 : 0), radius: 10, y: 4)
        }
    }

    // MARK: gesture

    private func lensCenter(slot: CGFloat, width: CGFloat) -> CGFloat {
        if sliding, let x = touchX {
            return min(max(x, slot / 2), width - slot / 2)
        }
        let i = CGFloat(tabs.firstIndex(of: router.tab) ?? 0)
        return slot * i + slot / 2
    }

    private func tab(at x: CGFloat, slot: CGFloat) -> AppTab {
        let i = Int((x / slot).rounded(.down))
        return tabs[min(max(i, 0), tabs.count - 1)]
    }

    /// Touch down anywhere on the bar; slide to move the lens; let go to
    /// open the space under it.
    private func slide(slot: CGFloat, width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { v in
                let x = v.location.x - inset
                if !sliding && abs(v.translation.width) > 6 {
                    withAnimation(.spring(response: 0.28, dampingFraction: 0.7)) { sliding = true }
                }
                if sliding {
                    // Follow the finger 1:1: no animation, or it lags.
                    var t = Transaction(); t.disablesAnimations = true
                    withTransaction(t) { touchX = x }
                }
                let over = tab(at: x, slot: slot)
                if over != hovered { hovered = over }
            }
            .onEnded { v in
                let target = tab(at: v.location.x - inset, slot: slot)
                withAnimation(.spring(response: 0.38, dampingFraction: 0.78)) {
                    sliding = false
                    touchX = nil
                    hovered = nil
                    select(target, animated: false)
                }
            }
    }

    private func select(_ t: AppTab, animated: Bool = true) {
        if !account.canUse(space: space(t)) {
            router.upgrade(String(localized: "\(t.name) is included with Pro and above."))
            return
        }
        guard router.tab != t else { return }
        if animated {
            withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { router.tab = t }
        } else {
            router.tab = t
        }
    }
}

/// The bar itself: real Liquid Glass on iOS 26, the app's frosted glass
/// on iOS 17–25.
private struct BarGlass: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: Capsule())
        } else {
            content.glass(Capsule(), tint: 0.82)
        }
    }
}

func hideKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}
