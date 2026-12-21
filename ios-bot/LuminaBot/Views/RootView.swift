import SwiftUI

enum BotTab: Hashable { case bot, tasks, jobs, you }

/// Where you are in the app. It lives above the screen that rebuilds when
/// the theme changes (theme colours are static), so a new theme or accent
/// keeps you on the same tab and the same part of Settings.
@MainActor
@Observable
final class NavState {
    var tab: BotTab = {
        switch DemoMode.screen {
        case "tasks", "todo-edit": return .tasks
        case "jobs", "job-new", "job-detail", "artifact": return .jobs
        case "settings", "settings-bottom", "settings-device", "settings-siri", "settings-sound", "settings-voices",
             "settings-look", "theme-demo": return .you
        default: return .bot
        }
    }()
    /// A Settings section to scroll back to once the screen rebuilds.
    var settingsAnchor: String? = nil
}

/// Four tabs: your companion, your list, background jobs, and you (settings).
struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CompanionStore.self) private var companions
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(DeviceStore.self) private var device
    @Environment(JobStore.self) private var jobs
    @Environment(\.scenePhase) private var scenePhase

    /// Kept above the theme rebuild, so changing the theme leaves you where you were.
    @Environment(NavState.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        TabView(selection: $nav.tab) {
            HomeView()
                .tabItem { Label("Bot", systemImage: "sparkles") }
                .tag(BotTab.bot)
            TasksView()
                .tabItem { Label("Tasks", systemImage: "checklist") }
                .badge(todos.dueNow)
                .tag(BotTab.tasks)
            JobsView()
                .tabItem { Label("Jobs", systemImage: "briefcase") }
                .badge(jobs.waiting.count)
                .tag(BotTab.jobs)
            SettingsView()
                .tabItem { Label("You", systemImage: "person.crop.circle") }
                .tag(BotTab.you)
        }
        .tint(Theme.accent)
        // A tap anywhere outside a text box hides the keyboard, on every tab and sheet.
        .dismissesKeyboardOnTap()
        .task {
            chat.device = device
            chat.jobs = jobs
            AppDelegate.auth = auth
            guard !DemoMode.isOn else { return }
            await device.refresh()
            await account.refresh(auth: auth)
            if settings.morningOn || settings.eveningOn || settings.nudgesOn {
                if await Notifier.requestPermission() {
                    Notifier.scheduleCheckIns(settings: settings, companion: companions.active)
                }
            }
            Notifier.scheduleEventNudges(device.events, on: settings.nudgesOn, companion: companions.active)
            // Without the Push Notifications capability this fails quietly
            // (AppDelegate), and the phone checks on jobs itself.
            UIApplication.shared.registerForRemoteNotifications()
            jobs.startPolling(auth: auth)
            if let kind = AppDelegate.pendingCheckIn { runCheckIn(kind) }
            askLumiIfPending()
        }
        // Usage is counted on the server per account, so the main Lumina app
        // spends the same daily limit. Read it again whenever we come back.
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                chat.flush()
                jobs.stopPolling()
            }
            // Voices downloaded in iPhone Settings show up on return.
            if phase == .active { VoiceCatalog.refresh() }
            guard phase == .active, !DemoMode.isOn else { return }
            Task {
                await device.refresh()
                await account.refresh(auth: auth)
                Notifier.scheduleEventNudges(device.events, on: settings.nudgesOn, companion: companions.active)
            }
            jobs.startPolling(auth: auth)
        }
        .onReceive(NotificationCenter.default.publisher(for: AppDelegate.openJob)) { _ in
            nav.tab = .jobs
        }
        .onReceive(NotificationCenter.default.publisher(for: AppDelegate.openCheckIn)) { note in
            if let kind = note.object as? String { runCheckIn(kind) }
        }
        .onReceive(NotificationCenter.default.publisher(for: AppDelegate.openTasks)) { _ in
            nav.tab = .tasks
        }
        .onReceive(NotificationCenter.default.publisher(for: LumiCallBridge.startCall)) { _ in
            nav.tab = .bot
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
        nav.tab = .bot
        guard !chat.generating else { return }
        LumiAskBridge.pending = nil
        chat.send(text, companion: companions.active, settings: settings, todos: todos, auth: auth, account: account)
    }

    private func runCheckIn(_ kind: String) {
        AppDelegate.pendingCheckIn = nil
        nav.tab = .bot
        chat.checkIn(kind, companion: companions.active, settings: settings, todos: todos, auth: auth, account: account)
    }
}
