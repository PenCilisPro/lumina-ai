import Foundation

/// Screenshot mode, for .github/workflows/ios-bot-screenshots.yml.
/// Debug builds only.
///
/// Launched with `-LuminaDemo YES`, the app skips sign-in with a stand-in
/// session, fills the stores with sample data held in memory (nothing is
/// written to disk, no notification is scheduled, nothing is sent), and
/// opens the screen named by `-BotScreen`: home, chat, tasks, companions,
/// settings, settings-bottom, attach, connectors, skills, models, call, todo-edit,
/// companion-edit or signin. `-set.theme light` picks the theme.
enum DemoMode {
    static let isOn: Bool = {
        #if DEBUG
        return UserDefaults.standard.bool(forKey: "LuminaDemo")
        #else
        return false
        #endif
    }()

    static var screen: String { isOn ? (UserDefaults.standard.string(forKey: "BotScreen") ?? "home") : "" }

    /// Not a real token: every network call with it fails quietly.
    /// nil on the sign-in screen, so that screen shows.
    static var session: AuthSession? {
        if screen == "signin" { return nil }
        return AuthSession(accessToken: "demo", refreshToken: "demo", expiresAt: .distantFuture,
                           email: "alex@example.com", name: "Alex")
    }

    static func todos(now: Date = Date()) -> [TodoItem] {
        let cal = Calendar.current
        let today = cal.startOfDay(for: now)
        func at(_ dayOffset: Int, _ hour: Int, _ minute: Int = 0) -> Date {
            let d = cal.date(byAdding: .day, value: dayOffset, to: today) ?? today
            return cal.date(bySettingHour: hour, minute: minute, second: 0, of: d) ?? d
        }
        return [
            TodoItem(title: "Send the invoice to Mai", due: at(-1, 17), allDay: false, remind: true, byCompanion: false),
            TodoItem(title: "Call the dentist", due: at(0, 18), allDay: false, remind: true, byCompanion: true),
            TodoItem(title: "Gym, leg day", due: at(0, 0), allDay: true, remind: false, byCompanion: false),
            TodoItem(title: "Script for Friday's football video", due: at(2, 0), allDay: true, remind: false, byCompanion: true),
            TodoItem(title: "Renew the Vercel domain", due: at(5, 10), allDay: false, remind: true, byCompanion: false),
            TodoItem(title: "Read chapter 4", due: nil, allDay: false, remind: false, byCompanion: false),
            {
                var t = TodoItem(title: "Reply to the landlord", due: at(0, 9), allDay: false, remind: false, byCompanion: false)
                t.done = true
                t.doneAt = at(0, 9, 40)
                return t
            }()
        ]
    }

    /// A file waiting in the tray on the attach screen.
    static func attachments() -> [Attachment] {
        var a = Attachment(id: "demo-lease", kind: .pdf, name: "Lease renewal.pdf", thumb: "")
        a.pages = 3
        return [a]
    }

    static func messages() -> [BotMessage] {
        let now = Date()
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        return [
            BotMessage(role: .user, text: "Morning check-in", raw: "", createdAt: ago(42), checkIn: "morning"),
            BotMessage(role: .assistant,
                       text: "Morning Alex! Today's light: the dentist call at 6 and leg day. The invoice for Mai slipped from yesterday, so I'd knock that out first while your coffee's still hot.",
                       raw: "", createdAt: ago(41)),
            BotMessage(role: .user, text: "ugh ok. also remind me to buy a gift for mom before the weekend", raw: "", createdAt: ago(3)),
            BotMessage(role: .assistant,
                       text: "Done, it's on your list for Friday at noon so you still have Saturday as backup. Want me to throw out a few gift ideas?",
                       raw: "", createdAt: ago(2), notes: ["Added: Gift for mom · Fri 12:00"])
        ]
    }
}
