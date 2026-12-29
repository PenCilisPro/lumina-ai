import SwiftUI
import UIKit
import UserNotifications

@main
struct LuminaBotApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var auth = AuthService()
    @State private var settings = BotSettings()
    @State private var account = AccountState()
    @State private var companions = CompanionStore()
    @State private var todos = TodoStore()
    @State private var chat = ChatStore()
    @State private var device = DeviceStore()
    /// What your companions remember about you (the account's memory).
    @State private var memory = MemoryStore()
    @State private var nav = NavState()
    /// Lumi waking up after the launch screen, once per cold start.
    @State private var showSplash = LaunchSplash.shouldShow

    init() {
        // A call's Dynamic Island left behind by a call that's gone.
        LiveCall.shared.cleanUp()
        // Load the phone's voice list now, off the main thread, so the
        // Voice row and the first call don't wait for it.
        VoiceCatalog.warm()
        // Only when it's switched on.
        if !DemoMode.isOn { NewerSpeech.shared.getReady() }
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if DemoMode.screen == "live-activity" {
                    LumiIslandPreview()
                } else if DemoMode.screen.hasPrefix("looks-") {
                    LooksCheck()
                } else if auth.isSignedIn {
                    RootView()
                } else {
                    AuthView()
                }
            }
            .environment(auth)
            .environment(settings)
            .environment(account)
            .environment(companions)
            .environment(todos)
            .environment(chat)
            .environment(device)
            .environment(memory)
            .environment(nav)
            // Theme colours are static: rebuild the screen when they change.
            .id(settings.theme + "/" + settings.accent)
            // signed out is always night (SignIn.swift), so the clock stays white
            .preferredColorScheme(settings.theme == "light" && auth.isSignedIn ? .light : .dark)
            .animation(.default, value: auth.isSignedIn)
            // The Shortcuts app reporting back on a shortcut Lumi ran.
            .onOpenURL { url in chat.shortcutCallback(url) }
            .overlay {
                if showSplash {
                    LaunchSplash { showSplash = false }
                }
            }
        }
    }
}

/// Shows notifications while the app is open, and routes a tap: the daily
/// check-in opens the chat with the companion's message, a reminder opens Tasks.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let openCheckIn = Notification.Name("luminabot.openCheckIn")
    static let openTasks = Notification.Name("luminabot.openTasks")
    /// A chat opened from a reply's notification (Core/ReplyLifecycle.swift).
    @MainActor static var tappedChat: String? = nil
    /// A tap that arrived before the screen was listening (cold start).
    @MainActor static var pendingCheckIn: String? = nil
    /// The daily check-in's words, from its notification.
    @MainActor static var pendingCheckInInfo: (text: String, slot: Date, companion: String)? = nil

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        ErrorReporter.start()
        AppLock.shared.start()
        DailyCheckIn.registerBackgroundTask()
        return true
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // A finished reply is already in its chat.
        let reply = notification.request.content.userInfo["lumina"] != nil
        completionHandler(reply ? [] : [.banner, .sound, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let kind = info[Notifier.checkInKey] as? String
        let isTodo = info[Notifier.todoKey] != nil
        let text = info["text"] as? String
        let slot = (info["slot"] as? Double).map { Date(timeIntervalSince1970: $0) }
        let companion = info["companion"] as? String
        let chat = (info["lumina"] as? [String: Any])?["conversation"] as? String
        DispatchQueue.main.async {
            if let chat {
                AppDelegate.tappedChat = chat
                NotificationCenter.default.post(name: ReplyNotes.open, object: chat)
            }
            if let kind {
                if let text, let slot, let companion {
                    AppDelegate.pendingCheckInInfo = (text, slot, companion)
                }
                AppDelegate.pendingCheckIn = kind
                NotificationCenter.default.post(name: AppDelegate.openCheckIn, object: kind)
            } else if isTodo {
                NotificationCenter.default.post(name: AppDelegate.openTasks, object: nil)
            }
        }
        completionHandler()
    }
}
