import Foundation
import UserNotifications

/// Local notifications: to-do reminders and the daily check-in
/// (Core/DailyCheckIn.swift). They come from the phone itself, so they
/// arrive with no server and no connection.
enum Notifier {
    static let checkInKey = "checkin"
    static let todoKey = "todo"

    static func requestPermission() async -> Bool {
        guard !DemoMode.isOn else { return false }
        let c = UNUserNotificationCenter.current()
        let s = await c.notificationSettings()
        switch s.authorizationStatus {
        case .authorized, .provisional, .ephemeral: return true
        case .denied: return false
        default:
            return (try? await c.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        }
    }

    static func schedule(_ item: TodoItem) {
        guard !DemoMode.isOn else { return }
        let id = "todo." + item.id
        let c = UNUserNotificationCenter.current()
        c.removePendingNotificationRequests(withIdentifiers: [id])
        guard !item.done, let at = item.remindAt, at > Date() else { return }
        let content = UNMutableNotificationContent()
        content.title = item.title
        content.body = String(localized: "Reminder from Lumina Bot")
        content.sound = .default
        content.userInfo = [todoKey: item.id]
        let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: at)
        let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
        c.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        Task { _ = await requestPermission() }
    }

    static func cancel(todo id: String) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["todo." + id])
    }

    /// Plan the daily check-in again (a new time, companion or switch).
    /// It replaced the fixed morning and evening nudges.
    @MainActor
    static func scheduleCheckIns(settings: BotSettings, companion: Companion, auth: AuthService? = nil) {
        guard !DemoMode.isOn else { return }
        DailyCheckIn.reset()
        let live = DailyCheckIn.live
        guard let auth = auth ?? live.auth, let todos = live.todos else { return }
        Task {
            await DailyCheckIn.refresh(settings: settings, companion: companion, todos: todos, chat: live.chat,
                                       device: live.device, auth: auth)
        }
    }
}
