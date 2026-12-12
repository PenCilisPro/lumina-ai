import SwiftUI

enum BotTab: Hashable { case bot, tasks, you }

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

    @State private var tab: BotTab = {
        switch DemoMode.screen {
        case "tasks", "todo-edit": return .tasks
        case "settings", "settings-bottom", "settings-device", "settings-siri", "settings-sound": return .you
        default: return .bot
        }
    }()

    var body: some View {
        TabView(selection: $tab) {
            HomeView()
                .tabItem { Label("Bot", systemImage: "sparkles") }
                .tag(BotTab.bot)
            TasksView()
                .tabItem { Label("Tasks", systemImage: "checklist") }
                .badge(todos.dueNow)
                .tag(BotTab.tasks)
            SettingsView()
                .tabItem { Label("You", systemImage: "person.crop.circle") }
                .tag(BotTab.you)
        }
        .tint(Theme.accent)
        // A tap anywhere outside a text box hides the keyboard, on every tab and sheet.
        .dismissesKeyboardOnTap()
        .task {
            chat.device = device
            guard !DemoMode.isOn else { return }
            await device.refresh()
            await account.refresh(auth: auth)
            if settings.morningOn || settings.eveningOn {
                if await Notifier.requestPermission() {
                    Notifier.scheduleCheckIns(settings: settings, companion: companions.active)
                }
            }
            if let kind = AppDelegate.pendingCheckIn { runCheckIn(kind) }
            askLumiIfPending()
        }
        // Usage is counted on the server per account, so the main Lumina app
        // spends the same daily limit. Read it again whenever we come back.
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active, !DemoMode.isOn else { return }
            Task {
                await device.refresh()
                await account.refresh(auth: auth)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: AppDelegate.openCheckIn)) { note in
            if let kind = note.object as? String { runCheckIn(kind) }
        }
        .onReceive(NotificationCenter.default.publisher(for: AppDelegate.openTasks)) { _ in
            tab = .tasks
        }
        .onReceive(NotificationCenter.default.publisher(for: LumiCallBridge.startCall)) { _ in
            tab = .bot
        }
        .onReceive(NotificationCenter.default.publisher(for: LumiAskBridge.ask)) { _ in
            askLumiIfPending()
        }
        .onChange(of: chat.generating) { _, busy in
            if !busy { askLumiIfPending() }
        }
    }

    /// A message from the "Ask Lumi" shortcut or Siri: send it to the active
    /// companion. If a reply is still coming, it waits for the next one.
    private func askLumiIfPending() {
        guard let text = LumiAskBridge.pending, !DemoMode.isOn else { return }
        tab = .bot
        guard !chat.generating else { return }
        LumiAskBridge.pending = nil
        chat.send(text, companion: companions.active, settings: settings, todos: todos, auth: auth, account: account)
    }

    private func runCheckIn(_ kind: String) {
        AppDelegate.pendingCheckIn = nil
        tab = .bot
        chat.checkIn(kind, companion: companions.active, settings: settings, todos: todos, auth: auth, account: account)
    }
}
