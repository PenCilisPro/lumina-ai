import SwiftUI
import UIKit

enum BotTab: Hashable { case bot, tasks, you }

/// Where you are in the app. It lives above the screen that rebuilds when
/// the theme changes (theme colours are static), so a new theme or accent
/// keeps you on the same tab and the same part of Settings.
@MainActor
@Observable
final class NavState {
    var tab: BotTab = {
        switch DemoMode.screen {
        case "tasks", "todo-edit": return .tasks
        case "settings", "settings-bottom", "settings-device", "settings-siri", "settings-sound", "settings-voices",
             "settings-look", "theme-demo", "settings-checkin", "settings-memory",
             "settings-model", "settings-about", "settings-lock": return .you
        case let s where s.hasPrefix("task-"): return .tasks
        default: return .bot
        }
    }()
    /// The open pages of You (Settings), so a theme change keeps you on Appearance.
    var settingsPath: [SettingsPage] = SettingsPage.demoPath
    /// The to-do whose chat is open on Tasks.
    var taskPath: [String] = DemoMode.taskPath

    /// The companions panel over the chat: swipe right to bring it out.
    private(set) var companionsOpen = ["companions", "group-edit"].contains(DemoMode.screen) || DemoMode.screen.hasPrefix("companion-")
    /// How far a finger has moved it.
    var companionsDrag: CGFloat = 0
    /// A finger is dragging, or did just now. The panel moves with the finger,
    /// so without this a swipe would also press the card it started on.
    var swiping = false
    /// It's drawn only while it's out or on its way.
    private(set) var companionsShown = ["companions", "group-edit"].contains(DemoMode.screen) || DemoMode.screen.hasPrefix("companion-")

    func showCompanions(_ open: Bool) {
        if open { AttachDock.shared.close() }
        guard companionsShown || open else { return }
        let still = MenuLook.still(UIAccessibility.isReduceMotionEnabled)
        // Drawn first, off screen, so it has somewhere to slide in from.
        let wait = companionsShown ? 0 : 30
        companionsShown = true
        Task { @MainActor in
            if wait > 0 { try? await Task.sleep(for: .milliseconds(wait)) }
            withAnimation(still ? .easeOut(duration: 0.2) : .spring(response: 0.34, dampingFraction: 0.88)) {
                self.companionsOpen = open
                self.companionsDrag = 0
            } completion: {
                if !self.companionsOpen && self.companionsDrag == 0 { self.companionsShown = false }
            }
        }
    }

    /// A finger starts pulling it out.
    func pullCompanions(_ dx: CGFloat) {
        companionsShown = true
        companionsDrag = dx
    }
}

/// Three tabs: your companion, your list, and Settings. Swiping right on the
/// chat brings out the companions.
struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CompanionStore.self) private var companions
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(DeviceStore.self) private var device
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Kept above the theme rebuild, so changing the theme leaves you where you were.
    @Environment(NavState.self) private var nav
    /// The bar hides while typing, so the message box sits on the keyboard.
    @State private var keyboardUp = false
    @GestureState private var fingerMoving = false
    /// The whole screen, for the companions panel.
    @State private var screen: CGSize = .zero
    /// And while photos or the camera are open in the keyboard's place.
    private var barAway: Bool { keyboardUp || AttachDock.shared.isOpen }

    /// A to-do's chat has its message box where the bar would be; the back
    /// button leads to the bar again.
    private var inTaskChat: Bool { nav.tab == .tasks && !nav.taskPath.isEmpty }

    init() {
        // LiquidTabBar replaces the system bar on every screen, pushed pages too.
        UITabBar.appearance().isHidden = true
    }

    private var barItems: [BarItem<BotTab>] {
        [BarItem(tab: .bot, label: "Bot", icon: "sparkles"),
         BarItem(tab: .tasks, label: "Tasks", icon: "checklist", badge: todos.dueNow),
         BarItem(tab: .you, label: "Settings", icon: "gearshape")]
    }

    // MARK: companions

    private var panelWidth: CGFloat { min(350, max(280, (screen.width > 0 ? screen.width : 390) * 0.88)) }

    /// 0 put away … 1 out, wherever a finger holds it.
    private var panelOut: CGFloat {
        let w = panelWidth
        let x: CGFloat = nav.companionsOpen ? min(0, max(-w, nav.companionsDrag)) : -w + max(0, min(w, nav.companionsDrag))
        return 1 + x / w
    }

    /// The companions, sliding in from the left over the chat, like the main
    /// app's sidebar.
    @ViewBuilder private var companionsPanel: some View {
        if nav.companionsShown {
            let w = panelWidth
            ZStack(alignment: .leading) {
                Color.black.opacity(0.5 * panelOut)
                    .ignoresSafeArea()
                    .onTapGesture { nav.showCompanions(false) }
                    .accessibilityHidden(true)
                CompanionsView(onClose: { nav.showCompanions(false) }, swiping: { nav.swiping })
                    .frame(width: w)
                    .background {
                        Theme.background
                            .shadow(color: .black.opacity((Theme.isDark ? 0.35 : 0.1) * panelOut), radius: 18, x: 6)
                            .ignoresSafeArea()
                    }
                    .offset(x: (panelOut - 1) * w)
                    .accessibilityAddTraits(.isModal)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }

    /// Swipe right anywhere on the chat to bring the companions out, left to
    /// put them away. The tab bar, the message box and the effort slider keep
    /// the drags that start on them.
    private var companionsSwipe: some Gesture {
        DragGesture(minimumDistance: 18, coordinateSpace: .global)
            .updating($fingerMoving) { _, moving, _ in moving = true }
            .onChanged { v in
                nav.swiping = true
                guard nav.tab == .bot, !EffortLook.held, v.startLocation.y < swipeFloor else { return }
                let dx = v.translation.width
                guard nav.companionsDrag != 0 || abs(dx) > abs(v.translation.height) * 1.4 else { return }
                guard nav.companionsOpen ? dx < 0 : dx > 0 else { return }
                if nav.companionsDrag == 0 {
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                }
                nav.pullCompanions(dx)
            }
            .onEnded { v in
                guard nav.companionsDrag != 0 else { return }
                let along = v.predictedEndTranslation.width
                nav.showCompanions(nav.companionsOpen ? along > -panelWidth / 2 : along > panelWidth / 2)
            }
    }

    /// Where the message box starts, or the tab bar.
    private var swipeFloor: CGFloat {
        if nav.companionsOpen { return .infinity }
        let bar: CGFloat = (screen.height > 0 ? screen.height : 844) - 110
        return min(bar, KeyboardDismisser.shared.keepAreas["composer"]?.minY ?? bar)
    }

    // MARK: tabs

    /// The tabs, their bar, and the companions over them.
    private var shell: some View {
        @Bindable var nav = nav
        // The system tab bar is hidden: an icon-only bar sits on top
        // instead (LiquidTabBar, the main app's).
        return TabView(selection: $nav.tab) {
            HomeView()
                .modifier(BarRoom(hidden: barAway))
                .keyboardCoversPanel()
                .tag(BotTab.bot)
            TasksView()
                .modifier(BarRoom(hidden: keyboardUp || inTaskChat))
                .tag(BotTab.tasks)
            SettingsView()
                .modifier(BarRoom(hidden: keyboardUp))
                .tag(BotTab.you)
        }
        .overlay(alignment: .bottom) {
            if !barAway && !inTaskChat { BarFade() }
        }
        .overlay(alignment: .bottom) {
            if !barAway && !inTaskChat {
                LiquidTabBar(items: barItems, selected: nav.tab) { nav.tab = $0 }
                    .padding(.horizontal, 14)
                    .padding(.top, 6)
                    .padding(.bottom, 2)
                    .transition(.opacity.combined(with: .offset(y: 12)))
            }
        }
        // On the keyboard's own curve, so the message box travels with it.
        .animation(MenuLook.keyboard(MenuLook.still(reduceMotion)), value: keyboardUp)
        .animation(.easeOut(duration: 0.2), value: inTaskChat)
        .overlay { companionsPanel }
        .simultaneousGesture(companionsSwipe)
        // Also when scrolling takes the finger over, and the drag never ends.
        .onChange(of: fingerMoving) { _, moving in
            guard !moving else { return }
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(120))
                if !fingerMoving { nav.swiping = false }
            }
        }
        .background {
            GeometryReader { g in
                Color.clear
                    .onAppear { screen = g.size }
                    .onChange(of: g.size) { _, now in screen = now }
            }
            .ignoresSafeArea()
        }
    }

    var body: some View {
        shell
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            keyboardUp = true
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            keyboardUp = false
        }
        .tint(Theme.accent)
        // A deleted to-do takes its chat with it, however it was deleted.
        .onChange(of: todos.items.map(\.id)) { old, new in
            let gone = Set(old).subtracting(new)
            if !gone.isEmpty { chat.forgetTasks(gone) }
        }
        // A tap anywhere outside a text box hides the keyboard, on every tab and sheet.
        .dismissesKeyboardOnTap()
        // Replies and messages that go on without the app.
        .modifier(ReplyLifecycle())
        .task {
            chat.device = device
            #if DEBUG
            if ["task-demo", "task-selftest", "file-selftest", "work-selftest", "file-writing", "phone-selftest", "jobs-selftest"].contains(DemoMode.screen)
                || DemoMode.screen.hasPrefix("phone-live") {
                let stores = TaskTalkTest.Stores(chat: chat, todos: todos, companions: companions,
                                                 settings: settings, auth: auth, account: account)
                switch DemoMode.screen {
                case "task-demo": await TaskTalkTest.demo(stores)
                case "file-writing": FileTest.writing(stores)
                case "file-selftest": await FileTest.run(stores)
                case "work-selftest": await WorkTest.run(stores)
                case "phone-selftest": await PhoneTest.run(stores)
                case "jobs-selftest": await JobsTest.run(stores)
                case let s where s.hasPrefix("phone-live"): await PhoneTest.live(stores)
                default: await TaskTalkTest.run(stores)
                }
            }
            #endif
            guard !DemoMode.isOn else { return }
            ComputerWork.shared.look(auth: auth)
            ComputerWork.shared.catchUp(chat: chat, auth: auth)
            await device.refresh()
            await account.refresh(auth: auth)
            if settings.checkInOn { _ = await Notifier.requestPermission() }
            if let kind = AppDelegate.pendingCheckIn { runCheckIn(kind) }
            await DailyCheckIn.appOpened(settings: settings, companions: companions, todos: todos,
                                         chat: chat, device: device, auth: auth)
            askLumiIfPending()
        }
        // Usage is counted on the server per account, so the main Lumina app
        // spends the same daily limit. Read it again whenever we come back.
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { chat.flush() }
            // Voices downloaded in iPhone Settings show up on return.
            if phase == .active { VoiceCatalog.refresh() }
            guard phase == .active, !DemoMode.isOn else { return }
            ComputerWork.shared.look(auth: auth)
            ComputerWork.shared.catchUp(chat: chat, auth: auth)
            Task {
                await device.refresh()
                await account.refresh(auth: auth)
                await DailyCheckIn.appOpened(settings: settings, companions: companions, todos: todos,
                                             chat: chat, device: device, auth: auth)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: AppDelegate.openCheckIn)) { note in
            if let kind = note.object as? String { runCheckIn(kind) }
        }
        .onReceive(NotificationCenter.default.publisher(for: AppDelegate.openTasks)) { _ in
            nav.tab = .tasks
            nav.taskPath = []
        }
        .onReceive(NotificationCenter.default.publisher(for: LumiCallBridge.startCall)) { _ in
            nav.tab = .bot
        }
        .onReceive(NotificationCenter.default.publisher(for: LumiAskBridge.ask)) { _ in
            askLumiIfPending()
        }
        .onChange(of: AppLock.shared.locked) { _, locked in
            if !locked { askLumiIfPending() }
        }
        .onChange(of: chat.generating) { _, busy in
            if busy { DailyCheckIn.userChatted() }
            if !busy { askLumiIfPending() }
        }
    }

    /// A message from the "Ask Lumi" shortcut or Siri: send it to the active
    /// companion. If a reply is still coming, it waits for the next one.
    private func askLumiIfPending() {
        guard let text = LumiAskBridge.pending, !DemoMode.isOn else { return }
        nav.tab = .bot
        // Behind the Face ID lock it waits too: sent once you've unlocked.
        guard !chat.generating, !AppLock.shared.locked else { return }
        LumiAskBridge.pending = nil
        chat.send(text, companion: companions.active, settings: settings, todos: todos, auth: auth, account: account)
    }

    private func runCheckIn(_ kind: String) {
        AppDelegate.pendingCheckIn = nil
        nav.tab = .bot
        // The daily check-in is already written: put it in the chat.
        if kind == DailyCheckIn.kind {
            let n = AppDelegate.pendingCheckInInfo
            AppDelegate.pendingCheckInInfo = nil
            DailyCheckIn.tapped(text: n?.text, slot: n?.slot, companionID: n?.companion, chat: chat)
            return
        }
        chat.checkIn(kind, companion: companions.active, settings: settings, todos: todos, auth: auth, account: account)
    }
}

/// Hides the system tab bar and keeps room at the bottom for LiquidTabBar, so
/// lists and the message box end above it.
private struct BarRoom: ViewModifier {
    let hidden: Bool
    func body(content: Content) -> some View {
        content
            .toolbar(.hidden, for: .tabBar)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Color.clear
                    .frame(height: hidden ? 0 : BarMetrics.height + 8)
                    .allowsHitTesting(false)
            }
    }
}
