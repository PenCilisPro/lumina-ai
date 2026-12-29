import EventKit
import Foundation
import Observation
import SwiftUI
import UserNotifications
#if canImport(AlarmKit)
import AlarmKit
#endif

/// Something the companion wants to do: add a Calendar event, a Reminders
/// item, an alarm or a timer to the phone, run one of your own Shortcuts,
/// look someone up in Contacts, fill in a text, open directions in Maps, or
/// run a command on your Lumina VM. Nothing happens until you tap Add (or
/// Run, Find, Open) under the message; Not now drops it.
struct DeviceProposal: Codable, Identifiable, Equatable {
    enum Kind: String, Codable { case event, reminder, alarm, timer, vm, shortcut, screen, contact, text, directions }
    enum Status: String, Codable { case pending, working, added, declined, failed }

    var id: String = newID()
    var kind: Kind
    var title: String
    var start: Date? = nil
    var end: Date? = nil
    var allDay: Bool = false
    /// Timers only.
    var seconds: Int? = nil
    var status: Status = .pending
    /// Why it failed, in words for the person.
    var detail: String? = nil
    /// The text a shortcut gets as its input, the words of a text message, or
    /// how to travel (drive, walk, transit).
    var input: String? = nil
    /// What a VM command or a shortcut gave back, cut short.
    var output: String? = nil
    /// When a shortcut was handed to the Shortcuts app, so a late or stray
    /// callback can be told apart.
    var startedAt: Date? = nil
    /// How long a VM command or a screen task took.
    var ms: Int? = nil

    /// A VM command or screen task once you've tapped Run, as an activity
    /// row ("Ran a command 46s"); nil for everything else, and before that.
    var activity: ActivityStep? {
        guard kind == .vm || kind == .screen, status != .pending,
              status != .declined || ms != nil else { return nil }
        var s = ActivityStep(id: id, kind: kind == .vm ? .command : .screen, subject: title, detail: output)
        s.startedAt = Int64((startedAt ?? Date()).timeIntervalSince1970 * 1000)
        s.ms = ms
        switch status {
        case .working: s.state = .running
        case .failed: s.state = .failed; s.detail = [detail, output].compactMap { $0 }.joined(separator: "\n")
        case .declined: s.state = .denied
        default: s.state = .done
        }
        if s.state != .running && s.ms == nil { s.ms = 0 }
        return s
    }

    /// Contacts, Messages and Maps (PhoneBook).
    var isPhoneTool: Bool { kind == .contact || kind == .text || kind == .directions }

    /// Runs elsewhere (the VM or another app) rather than adding something to
    /// the phone, so the companion reads what came of it.
    var isRun: Bool { kind == .vm || kind == .shortcut || kind == .screen || isPhoneTool }

    /// The button that says yes.
    var action: String {
        switch kind {
        case .event, .reminder, .alarm, .timer: String(localized: "Add")
        case .vm, .shortcut: String(localized: "Run")
        case .screen: String(localized: "Start")
        case .contact: String(localized: "Find")
        case .text: String(localized: "Open in Messages")
        case .directions: String(localized: "Open in Maps")
        }
    }

    /// The card's main line.
    var headline: String { kind == .text ? String(localized: "To \(title)") : title }

    /// How a VM command or shortcut went, in the history the companion reads.
    var historyNote: String {
        if isPhoneTool { return phoneNote }
        let what = kind == .vm ? "VM command `\(title)`" : kind == .screen ? "task on the VM's screen (\(title))" : "shortcut \"\(title)\""
        let out = output.map { $0.isEmpty ? "" : " Output:\n" + $0 } ?? ""
        switch status {
        case .pending: return "[The \(what) is waiting for them to tap \(kind == .screen ? "Start" : "Run").]"
        case .working: return "[The \(what) is still running.]"
        case .added: return "[They ran the \(what).\(out.isEmpty ? " It gave no output." : out)]"
        case .declined: return "[They chose not to run the \(what).]"
        case .failed: return "[The \(what) didn't work: \(detail ?? "unknown error").\(out)]"
        }
    }

    /// The same for Contacts, Messages and Maps. Only that it was tapped: who
    /// was found, and their number, never go to the model.
    private var phoneNote: String {
        let what = kind == .contact ? "contact search for \"\(title)\"" : kind == .text ? "text to \(title)" : "directions to \(title)"
        switch (status, kind) {
        case (.pending, _), (.working, _): return "[The \(what) is waiting for them to tap \"\(action)\".]"
        case (.declined, _): return "[They skipped the \(what).]"
        case (.failed, .contact): return "[The \(what) didn't run: they haven't let the app use their contacts.]"
        case (.failed, _): return "[The \(what) didn't open.]"
        case (.added, .contact): return "[They ran the \(what). Only they can see what was found; you can't, so don't guess it.]"
        case (.added, .text): return "[They sent the \(what) themselves, and may have changed the words first.]"
        case (.added, _): return "[They opened the \(what) in Maps.]"
        }
    }

    var icon: String {
        switch kind {
        case .event: "calendar"
        case .reminder: "checklist"
        case .alarm: "alarm"
        case .timer: "timer"
        case .vm: "terminal"
        case .shortcut: "square.stack.3d.up"
        case .screen: "display"
        case .contact: "person.crop.circle"
        case .text: "message"
        case .directions: "arrow.triangle.turn.up.right.diamond"
        }
    }

    var verb: String {
        switch kind {
        case .event: String(localized: "Add to Calendar")
        case .reminder: String(localized: "Add to Reminders")
        case .alarm: String(localized: "Set an alarm")
        case .timer: String(localized: "Start a timer")
        case .vm: String(localized: "Run a command")
        case .shortcut: String(localized: "Run a shortcut")
        case .screen: String(localized: "Use Lumina's computer")
        case .contact: String(localized: "Find a contact")
        case .text: String(localized: "Write a text")
        case .directions: String(localized: "Get directions")
        }
    }

    /// "Fri 12 Dec, 18:00 to 19:00", "Tomorrow, all day", "10 minutes".
    var when: String {
        if kind == .contact { return String(localized: "Looked up on your iPhone. Only you see what's found.") }
        if kind == .text { return String(localized: "You press Send yourself, in Messages.") }
        if kind == .directions {
            switch input {
            case "drive": return String(localized: "Driving, from where you are")
            case "walk": return String(localized: "Walking, from where you are")
            case "transit": return String(localized: "Public transport, from where you are")
            default: return String(localized: "From where you are")
            }
        }
        if kind == .vm { return String(localized: "On Lumina's computer") }
        if kind == .screen { return String(localized: "In a browser on Lumina's computer · you can watch or take over") }
        if kind == .shortcut {
            guard let input, !input.isEmpty else { return String(localized: "No input") }
            return String(localized: "Input: ") + input
        }
        if kind == .timer, let s = seconds {
            let f = DateComponentsFormatter()
            f.allowedUnits = s >= 3600 ? [.hour, .minute] : (s >= 60 ? [.minute, .second] : [.second])
            f.unitsStyle = .full
            f.zeroFormattingBehavior = .dropAll
            return f.string(from: TimeInterval(s)) ?? "\(s) s"
        }
        guard let start else { return String(localized: "No date") }
        let day = Self.dayText(start)
        if allDay { return day + ", " + String(localized: "all day") }
        let t = start.formatted(date: .omitted, time: .shortened)
        if let end, kind == .event {
            return day + ", " + t + " – " + end.formatted(date: .omitted, time: .shortened)
        }
        return day + ", " + t
    }

    static func dayText(_ d: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(d) { return String(localized: "Today") }
        if cal.isDateInTomorrow(d) { return String(localized: "Tomorrow") }
        return d.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    }
}

/// The phone's Calendar and Reminders (EventKit) and alarms (AlarmKit, iOS 26).
/// Lumina Bot reads your next week of events and your open reminders, and
/// sends them with each message once you allow it, so the companion can
/// plan around them. It only writes when you tap Add on a proposal.
///
/// iOS has no way for an app to read or change the Clock app's own alarms.
/// Alarms set here are Lumina Bot's: they ring like Clock alarms (through
/// silent mode and Focus) and are listed under You, where you can cancel them.
@MainActor
@Observable
final class DeviceStore {
    struct Event: Equatable { var title: String; var start: Date; var end: Date; var allDay: Bool; var calendar: String }
    struct Reminder: Equatable { var title: String; var due: Date?; var allDay: Bool; var list: String }
    struct AlarmEntry: Codable, Identifiable, Equatable { var id: String; var label: String; var at: Date; var timer: Bool }

    /// `limited`: Contacts only, just the people you picked (iOS 18).
    enum Access: Equatable { case unknown, allowed, limited, denied, unavailable }

    private(set) var calendar: Access = .unknown
    private(set) var reminders: Access = .unknown
    private(set) var alarms: Access = .unknown
    private(set) var contacts: Access = .unknown
    private(set) var events: [Event] = []
    private(set) var openReminders: [Reminder] = []
    /// Alarms and timers this app set that haven't gone off yet.
    private(set) var setAlarms: [AlarmEntry] = []

    private let store = EKEventStore()
    private let demo = DemoMode.isOn
    private static let alarmsKey = "device.alarms"

    init() {
        if demo {
            calendar = .allowed
            reminders = .allowed
            alarms = .allowed
            contacts = .allowed
            let d = DemoMode.device()
            events = d.events
            openReminders = d.reminders
            setAlarms = d.alarms
            return
        }
        if let data = UserDefaults.standard.data(forKey: Self.alarmsKey),
           let list = try? JSONDecoder().decode([AlarmEntry].self, from: data) {
            setAlarms = list
        }
        readStatus()
    }

    static var alarmsSupported: Bool {
        if #available(iOS 26.0, *) { return true }
        return false
    }

    func readStatus() {
        guard !demo else { return }
        calendar = Self.access(EKEventStore.authorizationStatus(for: .event))
        reminders = Self.access(EKEventStore.authorizationStatus(for: .reminder))
        contacts = PhoneBook.access
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            switch AlarmManager.shared.authorizationState {
            case .authorized: alarms = .allowed
            case .denied: alarms = .denied
            default: alarms = .unknown
            }
        } else {
            alarms = .unavailable
        }
        #else
        alarms = .unavailable
        #endif
    }

    private static func access(_ s: EKAuthorizationStatus) -> Access {
        switch s {
        case .fullAccess: .allowed
        case .denied, .restricted, .writeOnly: .denied
        default: .unknown
        }
    }

    // MARK: - Asking

    func askCalendar() async {
        guard !demo else { return }
        _ = try? await store.requestFullAccessToEvents()
        readStatus()
        await refresh()
    }

    func askReminders() async {
        guard !demo else { return }
        _ = try? await store.requestFullAccessToReminders()
        readStatus()
        await refresh()
    }

    func askContacts() async {
        guard !demo else { return }
        contacts = await PhoneBook.ask()
    }

    func askAlarms() async {
        guard !demo else { return }
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            _ = try? await AlarmManager.shared.requestAuthorization()
        }
        #endif
        readStatus()
    }

    // MARK: - Reading

    /// Re-read the next 7 days and open reminders. Cheap; runs when the app
    /// comes to the front, after a change and before the companion answers.
    func refresh(now: Date = Date()) async {
        guard !demo else { return }
        readStatus()
        dropPastAlarms(now: now)
        if calendar == .allowed {
            let end = Calendar.current.date(byAdding: .day, value: 7, to: now) ?? now
            let start = Calendar.current.startOfDay(for: now)
            let p = store.predicateForEvents(withStart: start, end: end, calendars: nil)
            events = store.events(matching: p)
                .filter { $0.endDate > now || $0.isAllDay && Calendar.current.isDateInToday($0.startDate) }
                .sorted { $0.startDate < $1.startDate }
                .prefix(30)
                .map { Event(title: $0.title ?? "", start: $0.startDate, end: $0.endDate, allDay: $0.isAllDay,
                             calendar: $0.calendar?.title ?? "") }
        } else {
            events = []
        }
        if reminders == .allowed {
            let p = store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil)
            let list: [Reminder] = await withCheckedContinuation { cont in
                store.fetchReminders(matching: p) { items in
                    let out = (items ?? []).map { r in
                        Reminder(title: r.title ?? "",
                                 due: r.dueDateComponents.flatMap { Calendar.current.date(from: $0) },
                                 allDay: r.dueDateComponents.map { $0.hour == nil } ?? false,
                                 list: r.calendar?.title ?? "")
                    }
                    cont.resume(returning: out)
                }
            }
            openReminders = list.sorted { ($0.due ?? .distantFuture) < ($1.due ?? .distantFuture) }.prefix(30).map { $0 }
        } else {
            openReminders = []
        }
    }

    /// What goes in the companion's system prompt.
    func promptContext(now: Date = Date()) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEE yyyy-MM-dd HH:mm"
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.dateFormat = "EEE yyyy-MM-dd"
        let clock = DateFormatter()
        clock.locale = Locale(identifier: "en_US_POSIX")
        clock.dateFormat = "HH:mm"
        var parts: [String] = []
        switch calendar {
        case .allowed:
            if events.isEmpty {
                parts.append("Their iPhone calendar has nothing in the next 7 days.")
            } else {
                let lines = events.map { e in
                    e.allDay ? "- \(day.string(from: e.start)) all day: \(e.title)"
                             : "- \(f.string(from: e.start)) to \(clock.string(from: e.end)): \(e.title)"
                }
                parts.append("Their iPhone calendar, next 7 days:\n" + lines.joined(separator: "\n"))
            }
        default:
            parts.append("You can't see their iPhone calendar (they haven't allowed it). You can still propose an event; tapping Add asks for access.")
        }
        switch reminders {
        case .allowed:
            if openReminders.isEmpty {
                parts.append("Their Reminders app has nothing open.")
            } else {
                let lines = openReminders.map { r in
                    "- \(r.title)" + (r.due.map { " (due " + (r.allDay ? day.string(from: $0) : f.string(from: $0)) + ")" } ?? "")
                }
                parts.append("Their Reminders app, not done:\n" + lines.joined(separator: "\n"))
            }
        default:
            parts.append("You can't see their Reminders app (they haven't allowed it).")
        }
        if !setAlarms.isEmpty {
            let lines = setAlarms.map { "- " + ($0.timer ? "Timer" : "Alarm") + " at \(f.string(from: $0.at)): \($0.label)" }
            parts.append("Alarms and timers you've set for them in Lumina Bot:\n" + lines.joined(separator: "\n"))
        }
        return parts.joined(separator: "\n")
    }

    // MARK: - Writing (only from a tap on Add)

    /// Carries out one proposal. Returns the proposal with its new status.
    func perform(_ p: DeviceProposal) async -> DeviceProposal {
        var out = p
        if demo && !(p.isPhoneTool && PhoneBook.real) { out.status = .added; return out }
        do {
            switch p.kind {
            case .event: try await addEvent(p)
            case .reminder: try await addReminder(p)
            case .alarm, .timer: try await addAlarm(p)
            case .contact:
                // The card does the looking up, each time it's shown.
                guard [.allowed, .limited].contains(await PhoneBook.ask()) else { throw DeviceError(message: PhoneBook.deniedText) }
            case .text:
                break   // you sent it, in the sheet the card opened
            case .directions:
                guard let url = PhoneBook.directions(to: p.title, by: p.input), await UIApplication.shared.open(url) else {
                    throw DeviceError(message: String(localized: "Maps didn't open."))
                }
            case .vm, .shortcut, .screen:
                // ChatStore runs these; they never reach the phone's stores.
                throw DeviceError(message: String(localized: "That isn't something to add to your iPhone."))
            }
            out.status = .added
            out.detail = nil
        } catch let e as DeviceError {
            out.status = .failed
            out.detail = e.message
        } catch {
            out.status = .failed
            out.detail = error.localizedDescription
        }
        await refresh()
        return out
    }

    struct DeviceError: Error { var message: String }

    private func addEvent(_ p: DeviceProposal) async throws {
        if calendar != .allowed { await askCalendar() }
        guard calendar == .allowed else {
            throw DeviceError(message: String(localized: "Lumina Bot can't use your calendar. You can allow it in the iPhone's Settings app."))
        }
        guard let start = p.start else { throw DeviceError(message: String(localized: "The event has no date.")) }
        let e = EKEvent(eventStore: store)
        e.title = p.title
        e.isAllDay = p.allDay
        e.startDate = start
        e.endDate = p.allDay ? start : (p.end ?? start.addingTimeInterval(3600))
        guard let cal = store.defaultCalendarForNewEvents else {
            throw DeviceError(message: String(localized: "Your iPhone has no calendar to add events to."))
        }
        e.calendar = cal
        try store.save(e, span: .thisEvent, commit: true)
    }

    private func addReminder(_ p: DeviceProposal) async throws {
        if reminders != .allowed { await askReminders() }
        guard reminders == .allowed else {
            throw DeviceError(message: String(localized: "Lumina Bot can't use Reminders. You can allow it in the iPhone's Settings app."))
        }
        guard let list = store.defaultCalendarForNewReminders() else {
            throw DeviceError(message: String(localized: "Your iPhone has no Reminders list to add to."))
        }
        let r = EKReminder(eventStore: store)
        r.title = p.title
        r.calendar = list
        if let due = p.start {
            let units: Set<Calendar.Component> = p.allDay ? [.year, .month, .day] : [.year, .month, .day, .hour, .minute]
            r.dueDateComponents = Calendar.current.dateComponents(units, from: due)
            if !p.allDay { r.addAlarm(EKAlarm(absoluteDate: due)) }
        }
        try store.save(r, commit: true)
    }

    private func addAlarm(_ p: DeviceProposal) async throws {
        let at: Date
        if p.kind == .timer {
            guard let s = p.seconds, s > 0 else { throw DeviceError(message: String(localized: "The timer has no length.")) }
            at = Date().addingTimeInterval(TimeInterval(s))
        } else {
            guard let d = p.start, d > Date() else { throw DeviceError(message: String(localized: "That time has already passed.")) }
            at = d
        }
        let id = UUID()
        var scheduled = false
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            if alarms != .allowed { await askAlarms() }
            guard alarms == .allowed else {
                throw DeviceError(message: String(localized: "Lumina Bot can't set alarms. You can allow it in the iPhone's Settings app."))
            }
            try await AlarmScheduler.schedule(id: id, at: at, label: p.title)
            scheduled = true
        }
        #endif
        if !scheduled {
            // Before iOS 26 there's no alarm API: a notification with sound is
            // the closest, though it won't ring through silent mode.
            guard await Notifier.requestPermission() else {
                throw DeviceError(message: String(localized: "Notifications are off for Lumina Bot, so it can't remind you."))
            }
            let content = UNMutableNotificationContent()
            content.title = p.title
            content.body = p.kind == .timer ? String(localized: "Timer done") : String(localized: "Alarm")
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, at.timeIntervalSinceNow), repeats: false)
            try await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "alarm." + id.uuidString, content: content, trigger: trigger))
        }
        setAlarms.append(AlarmEntry(id: id.uuidString, label: p.title, at: at, timer: p.kind == .timer))
        setAlarms.sort { $0.at < $1.at }
        saveAlarms()
    }

    func cancelAlarm(_ entry: AlarmEntry) {
        setAlarms.removeAll { $0.id == entry.id }
        saveAlarms()
        guard !demo, let uuid = UUID(uuidString: entry.id) else { return }
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["alarm." + entry.id])
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) { try? AlarmManager.shared.cancel(id: uuid) }
        #endif
    }

    private func dropPastAlarms(now: Date) {
        let before = setAlarms.count
        setAlarms.removeAll { $0.at < now.addingTimeInterval(-60) }
        if setAlarms.count != before { saveAlarms() }
    }

    private func saveAlarms() {
        guard !demo, let data = try? JSONEncoder().encode(setAlarms) else { return }
        UserDefaults.standard.set(data, forKey: Self.alarmsKey)
    }
}

#if canImport(AlarmKit)
/// What AlarmKit keeps with each alarm. Lumina Bot needs nothing extra.
@available(iOS 26.0, *)
struct BotAlarmData: AlarmMetadata {}

@available(iOS 26.0, *)
enum AlarmScheduler {
    static func schedule(id: UUID, at: Date, label: String) async throws {
        let stop = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle")
        let alert = AlarmPresentation.Alert(title: LocalizedStringResource(stringLiteral: label), stopButton: stop)
        let attributes = AlarmAttributes<BotAlarmData>(presentation: AlarmPresentation(alert: alert),
                                                       metadata: BotAlarmData(),
                                                       tintColor: Color(hex: 0x7C6CF6))
        // A fixed time with no countdown: AlarmKit needs a Live Activity
        // widget for countdowns, so a timer is an alarm set N minutes out.
        let config = AlarmManager.AlarmConfiguration<BotAlarmData>.alarm(schedule: .fixed(at), attributes: attributes)
        _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
    }
}
#endif
