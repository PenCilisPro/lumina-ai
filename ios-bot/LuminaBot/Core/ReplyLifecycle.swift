import SwiftUI
import UIKit

/// Replies that go on without the app: what happens when it leaves the
/// screen, comes back, gets its connection back, or is opened from a
/// notification. RootView adds this once.
struct ReplyLifecycle: ViewModifier {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CompanionStore.self) private var companions
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(NavState.self) private var nav
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .task {
                Connectivity.shared.onBack = { resume() }
                resume()
                ReplyNotes.registerIfAllowed()
                if let id = AppDelegate.tappedChat { open(id) }
                #if DEBUG
                if let text = UserDefaults.standard.string(forKey: "LuminaLiveSend") {     // tools/offline-check.js
                    chat.send(text, companion: companions.active, settings: settings, todos: todos, auth: auth, account: account)
                }
                #endif
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { resume() }
                if phase != .active { chat.leave() }
            }
            .onReceive(NotificationCenter.default.publisher(for: ReplyNotes.open)) { note in
                if let id = note.object as? String { open(id) }
            }
            .onReceive(NotificationCenter.default.publisher(for: AppDelegate.pushToken)) { note in
                if let token = note.object as? Data { ReplyNotes.save(token: token, app: "bot", auth: auth) }
            }
    }

    private func resume() {
        chat.resume(.init(companions: companions, settings: settings, todos: todos, auth: auth, account: account))
    }

    private func open(_ id: String) {
        AppDelegate.tappedChat = nil
        if let todo = todos.items.first(where: { TaskTalk.thread($0.id) == id }) {
            nav.tab = .tasks
            nav.taskPath = [todo.id]
            return
        }
        guard companions.all.contains(where: { $0.id == id }) else { return }
        companions.activeGroupID = nil
        companions.activeID = id
        nav.tab = .bot
    }
}

extension AppDelegate {
    static let pushToken = Notification.Name("luminabot.pushToken")

    @objc(application:handleEventsForBackgroundURLSession:completionHandler:)
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        guard identifier == BackgroundReplies.identifier else { completionHandler(); return }
        BackgroundReplies.shared.completion = completionHandler
        BackgroundReplies.shared.wake()
    }

    @objc(application:didRegisterForRemoteNotificationsWithDeviceToken:)
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: Self.pushToken, object: deviceToken)
    }
}

/// Under your last message while it waits for a connection.
struct HeldMessageNote: View {
    let thread: String
    @Environment(ChatStore.self) private var chat

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            Label(Connectivity.shared.isOnline
                      ? String(localized: "Waiting to send. Lumina keeps trying by itself.")
                      : String(localized: "No connection. This sends by itself when you're back online."),
                  systemImage: "clock")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.trailing)
            Button("Don't send") { chat.letGo(thread) }
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.text)
                .buttonStyle(.plain)
                .frame(minHeight: 32)
                .contentShape(Rectangle())
        }
    }
}
