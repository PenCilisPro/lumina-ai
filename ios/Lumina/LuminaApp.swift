import SwiftUI
import UIKit
import UserNotifications

@main
struct LuminaApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    /// First, so the picked language is in place before any text is made.
    @State private var language = AppLanguage()
    @State private var auth = AuthService()
    @State private var store = ConversationStore()
    @State private var settings = AppSettings.shared
    @State private var account = AccountState()
    @State private var code = CodeStore()
    @State private var tasks = TasksService()
    @State private var images = ImagesStore()
    @State private var sync = SyncService()
    @State private var memory = MemoryStore()
    @State private var skills = SkillStore()
    @State private var connectors = ConnectorStore()
    /// The branded splash after the launch screen, once per cold start.
    @State private var showSplash = LaunchSplash.shouldShow

    var body: some Scene {
        WindowGroup {
            Group {
                if auth.isSignedIn {
                    RootView()
                } else {
                    AuthView()
                }
            }
            .environment(auth)
            .environment(store)
            .environment(settings)
            .environment(account)
            .environment(code)
            .environment(tasks)
            .environment(images)
            .environment(sync)
            .environment(memory)
            .environment(skills)
            .environment(connectors)
            .environment(language)
            .environment(\.locale, language.locale)
            // A new language rebuilds the interface, like the website reloading.
            .id(language.current)
            // signed out is always night (SignIn.swift), so the clock stays white
            .preferredColorScheme(settings.theme == "light" && auth.isSignedIn ? .light : .dark)
            .animation(.default, value: auth.isSignedIn)
            .overlay {
                if showSplash {
                    LaunchSplash { showSplash = false }
                }
            }
        }
    }
}

/// Shows task notifications while the app is open, and opens the result
/// when one is tapped.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let openRun = Notification.Name("lumina.openTaskRun")
    /// A chat opened from a notification before the interface was there.
    static var tappedChat: String?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        ErrorReporter.start()
        AppLock.shared.start()
        return true
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // A finished reply is already on screen.
        let reply = notification.request.content.userInfo["lumina"] != nil
        completionHandler(reply ? [] : [.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if let run = response.notification.request.content.userInfo["run"] as? String {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: AppDelegate.openRun, object: run)
            }
        }
        if let info = response.notification.request.content.userInfo["lumina"] as? [String: Any],
           let chat = info["conversation"] as? String {
            DispatchQueue.main.async {
                AppDelegate.tappedChat = chat
                NotificationCenter.default.post(name: ReplyNotes.open, object: chat)
            }
        }
        completionHandler()
    }
}
