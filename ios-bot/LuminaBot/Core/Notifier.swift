import Foundation
import UserNotifications

/// Local notifications: to-do reminders and the two daily check-ins.
/// They come from the phone itself, so they arrive with no server and
/// no connection. The companion writes the actual brief when you open one.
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

    /// Morning brief and evening check-in, every day, in the companion's name.
    @MainActor
    static func scheduleCheckIns(settings: BotSettings, companion: Companion) {
        guard !DemoMode.isOn else { return }
        let c = UNUserNotificationCenter.current()
        c.removePendingNotificationRequests(withIdentifiers: ["checkin.morning", "checkin.evening"])
        func add(_ kind: String, minutes: Int, body: String) {
            let content = UNMutableNotificationContent()
            content.title = companion.name
            content.body = body
            content.sound = .default
            content.userInfo = [checkInKey: kind]
            var parts = DateComponents()
            parts.hour = minutes / 60
            parts.minute = minutes % 60
            let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: true)
            c.add(UNNotificationRequest(identifier: "checkin." + kind, content: content, trigger: trigger))
        }
        if settings.morningOn {
            add("morning", minutes: settings.morningMinutes,
                body: String(localized: "Morning! Tap and I'll line up your day."))
        }
        if settings.eveningOn {
            add("evening", minutes: settings.eveningMinutes,
                body: String(localized: "How did today go? Let's close it out."))
        }
    }

    /// A heads-up ten minutes before each timed event in the next day. The
    /// phone sends these itself, so they work offline; tapping one opens a
    /// "prep" check-in for that event. Rescheduled whenever events are read.
    @MainActor
    static func scheduleEventNudges(_ events: [DeviceStore.Event], on: Bool, companion: Companion, now: Date = Date()) {
        guard !DemoMode.isOn else { return }
        let c = UNUserNotificationCenter.current()
        c.getPendingNotificationRequests { pending in
            let old = pending.map(\.identifier).filter { $0.hasPrefix("nudge.") }
            c.removePendingNotificationRequests(withIdentifiers: old)
            guard on else { return }
            let soon = events
                .filter { !$0.allDay && $0.start.addingTimeInterval(-600) > now && $0.start < now.addingTimeInterval(86400) }
                .sorted { $0.start < $1.start }
                .prefix(8)
            for e in soon {
                let content = UNMutableNotificationContent()
                content.title = companion.name
                let title = e.title.isEmpty ? String(localized: "Your event") : e.title
                let time = e.start.formatted(date: .omitted, time: .shortened)
                content.body = String(localized: "Coming up: \(title) at \(time). Want a quick prep?")
                content.sound = .default
                content.userInfo = [checkInKey: "prep|" + String(title.prefix(120)) + " at " + time]
                let at = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: e.start.addingTimeInterval(-600))
                let id = "nudge." + String(Int(e.start.timeIntervalSince1970)) + "." + String(title.hashValue)
                c.add(UNNotificationRequest(identifier: id, content: content,
                                            trigger: UNCalendarNotificationTrigger(dateMatching: at, repeats: false)))
            }
        }
    }
}
