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
}

/// Three tabs: your companion, your list, and you (settings).
struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CompanionStore.self) private var companions
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(DeviceStore.self) private var device
    @Environment(\.scenePhase) private var scenePhase

    /// Kept above the theme rebuild, so changing the theme leaves you where you were.
    @Environment(NavState.self) private var nav
    /// The bar hides while typing, so the message box sits on the keyboard.
    @State private var keyboardUp = false

    /// A to-do's chat has its message box where the bar would be; the back
    /// button leads to the bar again.
    private var inTaskChat: Bool { nav.tab == .tasks && !nav.taskPath.isEmpty }

    init() {
        // BotTabBar replaces the system bar on every screen, pushed pages too.
        UITabBar.appearance().isHidden = true
    }

    var body: some View {
        @Bindable var nav = nav
        // The system tab bar is hidden: an icon-only bar sits on top
        // instead (BotTabBar), like Claude Duet's.
        TabView(selection: $nav.tab) {
            HomeView()
                .modifier(BarRoom(hidden: keyboardUp))
                .tag(BotTab.bot)
            TasksView()
                .modifier(BarRoom(hidden: keyboardUp || inTaskChat))
                .tag(BotTab.tasks)
            SettingsView()
                .modifier(BarRoom(hidden: keyboardUp))
                .tag(BotTab.you)
        }
        .overlay(alignment: .bottom) {
            if !keyboardUp && !inTaskChat { BarFade() }
        }
        .overlay(alignment: .bottom) {
            if !keyboardUp && !inTaskChat {
                BotTabBar(selected: nav.tab, badge: { $0 == .tasks ? todos.dueNow : 0 }) { nav.tab = $0 }
                    .padding(.bottom, 2)
                    .transition(.opacity.combined(with: .offset(y: 12)))
            }
        }
        .animation(.easeOut(duration: 0.2), value: keyboardUp)
        .animation(.easeOut(duration: 0.2), value: inTaskChat)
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
        #if DEBUG
        .task {
            guard DemoMode.screen == "anim-tabs" else { return }
            try? await Task.sleep(for: .seconds(3))
            let meter = TabMeter()
            for _ in 0..<Measure.rounds {
                for t in [BotTab.tasks, .you, .tasks, .bot, .you, .bot] {
                    await meter.measure("\(t)") { nav.tab = t }
                    try? await Task.sleep(for: .milliseconds(Measure.pause))
                }
            }
            meter.save()
        }
        #endif
        .task {
            chat.device = device
            #if DEBUG
            if ["task-demo", "task-selftest", "file-selftest", "work-selftest", "file-writing", "phone-selftest"].contains(DemoMode.screen)
                || DemoMode.screen.hasPrefix("phone-live") {
                let stores = TaskTalkTest.Stores(chat: chat, todos: todos, companions: companions,
                                                 settings: settings, auth: auth, account: account)
                switch DemoMode.screen {
                case "task-demo": await TaskTalkTest.demo(stores)
                case "file-writing": FileTest.writing(stores)
                case "file-selftest": await FileTest.run(stores)
                case "work-selftest": await WorkTest.run(stores)
                case "phone-selftest": await PhoneTest.run(stores)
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

/// Hides the system tab bar and keeps room at the bottom for BotTabBar, so
/// lists and the message box end above it.
private struct BarRoom: ViewModifier {
    let hidden: Bool
    func body(content: Content) -> some View {
        content
            .toolbar(.hidden, for: .tabBar)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Color.clear
                    .frame(height: hidden ? 0 : BotTabBar.height + 8)
                    .allowsHitTesting(false)
            }
    }
}

/// The tab bar: three icons, no text, in one solid capsule, with a lighter
/// lens under the chosen tab that slides across. Icons are in the text color
/// (white in dark themes, near-black in Light); the chosen one is filled and
/// full strength, the others dimmed. VoiceOver reads each tab's name.
struct BotTabBar: View {
    let selected: BotTab
    let badge: (BotTab) -> Int
    let onSelect: (BotTab) -> Void

    @Environment(BotSettings.self) private var settings
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var lens

    static let height = BarMetrics.height
    private static let slot = BarMetrics.slot
    private static let inset = BarMetrics.inset
    private let tabs: [BotTab] = [.bot, .tasks, .you]

    var body: some View {
        HStack(spacing: 0) {
            ForEach(tabs, id: \.self) { t in item(t) }
        }
        .padding(.horizontal, Self.inset)
        .frame(height: Self.height)
        .barSurface()
        .animation(reduceMotion ? .easeInOut(duration: 0.15) : .spring(duration: 0.4, bounce: 0.28), value: selected)
        .sensoryFeedback(trigger: selected) { _, _ in settings.haptics ? .selection : nil }
        .accessibilityElement(children: .contain)
    }

    private func item(_ t: BotTab) -> some View {
        let active = t == selected
        let count = badge(t)
        return Button { onSelect(t) } label: {
            ZStack {
                if active {
                    Capsule(style: .continuous)
                        .fill(Theme.text.opacity(Theme.isDark ? 0.12 : 0.07))
                        .overlay(Capsule(style: .continuous).strokeBorder(rim, lineWidth: 0.75))
                        .padding(.vertical, Self.inset)
                        .matchedGeometryEffect(id: "lens", in: lens)
                }
                Image(systemName: icon(t, active: active))
                    .font(.system(size: 21, weight: active ? .semibold : .regular))
                    .foregroundStyle(Theme.text.opacity(active ? 1 : 0.62))
                    .overlay(alignment: .topTrailing) {
                        if count > 0 {
                            Text(verbatim: count > 99 ? "99+" : "\(count)")
                                .font(.system(size: 11, weight: .bold))
                                .monospacedDigit()
                                .foregroundStyle(.white)
                                .padding(.horizontal, 5)
                                .frame(minWidth: 17, minHeight: 17)
                                .background(Capsule().fill(Theme.danger))
                                .offset(x: 12, y: -9)
                        }
                    }
            }
            .frame(width: Self.slot, height: Self.height)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(name(t)))
        .accessibilityValue(count > 0 ? Text(verbatim: "\(count)") : Text(verbatim: ""))
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    private func icon(_ t: BotTab, active: Bool) -> String {
        switch t {
        case .bot: return "sparkles"
        case .tasks: return active ? "checklist.checked" : "checklist"
        case .you: return active ? "person.crop.circle.fill" : "person.crop.circle"
        }
    }

    private func name(_ t: BotTab) -> LocalizedStringKey {
        switch t {
        case .bot: return "Bot"
        case .tasks: return "Tasks"
        case .you: return "You"
        }
    }

    private var rim: LinearGradient {
        LinearGradient(colors: Theme.isDark
                       ? [.white.opacity(0.18), .white.opacity(0.04)]
                       : [.white.opacity(0.95), .black.opacity(0.07)],
                       startPoint: .top, endPoint: .bottom)
    }
}
