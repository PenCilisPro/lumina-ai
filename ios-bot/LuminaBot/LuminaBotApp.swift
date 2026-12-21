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
    @State private var nav = NavState()
    @State private var jobs = JobStore.shared
    /// Lumi waking up after the launch screen, once per cold start.
    @State private var showSplash = LaunchSplash.shouldShow

    init() {
        // A call's Dynamic Island left behind by a call that's gone.
        LiveCall.shared.cleanUp()
        // Load the phone's voice list now, off the main thread, so the
        // Voice row and the first call don't wait for it.
        VoiceCatalog.warm()
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if DemoMode.screen == "live-activity" {
                    LumiIslandPreview()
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
            .environment(nav)
            .environment(jobs)
            // Theme colours are static: rebuild the screen when they change.
            .id(settings.theme + "/" + settings.accent)
            .preferredColorScheme(settings.theme == "light" ? .light : .dark)
            .animation(.default, value: auth.isSignedIn)
            // The Shortcuts app reporting back on a shortcut Lumi ran.
            .onOpenURL { url in
                // luminabot://job/<id>: a job's Live Activity was tapped.
                if url.scheme == "luminabot", url.host == "job", let id = url.pathComponents.dropFirst().first {
                    nav.tab = .jobs
                    jobs.openJob = id
                    return
                }
                chat.shortcutCallback(url)
            }
            .overlay {
                if showSplash {
                    LaunchSplash { showSplash = false }
                }
            }
        }
    }
}

/// Shows notifications while the app is open, and routes a tap: a
/// check-in opens the chat and asks for the brief, a reminder opens Tasks,
/// a job's news opens that job. Also registers the background refresh that
/// checks on jobs, and hands an APNs token (paid developer teams only) to
/// the server.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let openCheckIn = Notification.Name("luminabot.openCheckIn")
    static let openTasks = Notification.Name("luminabot.openTasks")
    static let openJob = Notification.Name("luminabot.openJob")
    /// The signed-in session, for handing the push token to the server.
    @MainActor static weak var auth: AuthService?
    /// A tap that arrived before the screen was listening (cold start).
    @MainActor static var pendingCheckIn: String? = nil

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        ErrorReporter.start()
        // Must be registered before launch finishes.
        JobStore.registerBackground()
        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        Task { @MainActor in
            if JobStore.shared.active.contains(where: { $0.status != .waiting }) { JobStore.scheduleRefresh() }
        }
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Task { @MainActor in
            guard let auth = AppDelegate.auth else { return }
            await JobStore.register(apnsToken: deviceToken, auth: auth)
        }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // Expected without the Push Notifications capability (free Apple ID):
        // job news then comes from the phone's own checks.
        Task { @MainActor in JobStore.serverPushes = false }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let kind = info[Notifier.checkInKey] as? String
        let isTodo = info[Notifier.todoKey] != nil
        // A job's news: from the phone's own notification, or from the server (APNs).
        let job = info[JobStore.jobKey] as? String ?? (info["lumina"] as? [String: Any])?["job"] as? String
        DispatchQueue.main.async {
            if let job {
                JobStore.shared.openJob = job
                NotificationCenter.default.post(name: AppDelegate.openJob, object: job)
            } else if let kind {
                AppDelegate.pendingCheckIn = kind
                NotificationCenter.default.post(name: AppDelegate.openCheckIn, object: kind)
            } else if isTodo {
                NotificationCenter.default.post(name: AppDelegate.openTasks, object: nil)
            }
        }
        completionHandler()
    }
}
