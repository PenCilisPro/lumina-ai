import SwiftUI
import UIKit

/// Replies that go on without the app: what happens when it leaves the
/// screen, comes back, gets its connection back, or is opened from a
/// notification. RootView adds this once.
struct ReplyLifecycle: ViewModifier {
    let router: AppRouter
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store
    @Environment(AccountState.self) private var account
    @Environment(ImagesStore.self) private var images
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .task {
                Connectivity.shared.onBack = { store.resume(auth: auth, account: account, images: images) }
                store.resume(auth: auth, account: account, images: images)
                ReplyNotes.registerIfAllowed()
                if let id = AppDelegate.tappedChat { open(id) }
                #if DEBUG
                if let text = UserDefaults.standard.string(forKey: "LuminaLiveSend") {
                    router.chatID = store.send(text: text, attachments: [], to: nil,
                                               options: .init(model: LuminaModel.named("lumina-flash").name, effort: .low, webSearch: false,
                                                              deepThink: false, systemPrompt: ""), auth: auth, account: account)
                }
                #endif
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { store.resume(auth: auth, account: account, images: images) }
                if phase != .active { store.leave(auth: auth) }
            }
            .onReceive(NotificationCenter.default.publisher(for: ReplyNotes.open)) { note in
                if let id = note.object as? String { open(id) }
            }
            .onReceive(NotificationCenter.default.publisher(for: AppDelegate.pushToken)) { note in
                if let token = note.object as? Data { ReplyNotes.save(token: token, app: "chat", auth: auth) }
            }
    }

    private func open(_ id: String) {
        AppDelegate.tappedChat = nil
        guard store.conversation(id) != nil else { return }
        router.sheet = nil
        router.tab = .chat
        router.chatID = id
    }
}

extension AppDelegate {
    static let pushToken = Notification.Name("lumina.pushToken")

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

/// Under a reply that isn't finished and isn't streaming on this screen.
struct PendingReplyNote: View {
    let message: ChatMessage
    @Environment(ConversationStore.self) private var store
    @Environment(AuthService.self) private var auth

    var body: some View {
        let mine = store.isWaitingHere(message)
        VStack(alignment: .leading, spacing: 10) {
            if message.pending == "sent" && message.content.isEmpty {
                StatusPulse(text: String(localized: "Getting this reply…"), note: nil)
            } else {
                Text(text(mine: mine))
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if message.pending == "queued" && mine {
                button("Don't send") { store.cancelQueued(message.id, auth: auth) }
            } else if message.pending == "sent" {
                button("Stop") { store.stopPending(message.id, auth: auth) }
            }
        }
    }

    private func text(mine: Bool) -> String {
        if message.pending == "sent" { return String(localized: "Lumina is still writing this. You can close the app.") }
        if !mine { return String(localized: "Waiting to be sent from your other device.") }
        return Connectivity.shared.isOnline
            ? String(localized: "Waiting to send. Lumina keeps trying by itself.")
            : String(localized: "No connection. This sends by itself when you're back online.")
    }

    private func button(_ title: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 14)
                .frame(minHeight: 34)
                .background(Capsule().fill(Theme.surface))
        }
        .buttonStyle(.plain)
    }
}
