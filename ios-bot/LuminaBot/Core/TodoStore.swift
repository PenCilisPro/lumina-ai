import Foundation
import Observation

/// One thing on your list. You add them, or your companion does when you
/// ask in chat. Kept on this device.
struct TodoItem: Codable, Identifiable, Equatable {
    var id: String = newID()
    var title: String
    var due: Date?
    /// Due on that day, no time.
    var allDay: Bool
    /// A notification at the due time (9:00 for an all-day item).
    var remind: Bool
    var byCompanion: Bool
    var done = false
    var doneAt: Date? = nil
    var createdAt = Date()
    /// Its chat keeps to itself: other tasks can't see it, ask it or be told
    /// anything from it (TaskTalk).
    var keepPrivate: Bool? = nil

    init(title: String, due: Date?, allDay: Bool, remind: Bool, byCompanion: Bool) {
        self.title = title
        self.due = due
        self.allDay = allDay
        self.remind = remind && due != nil
        self.byCompanion = byCompanion
    }

    /// When the reminder fires.
    var remindAt: Date? {
        guard remind, let due else { return nil }
        if allDay { return Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: due) }
        return due
    }

    func isOverdue(now: Date = Date()) -> Bool {
        guard !done, let due else { return false }
        if allDay { return Calendar.current.startOfDay(for: due) < Calendar.current.startOfDay(for: now) }
        return due < now
    }

    /// "Today 18:00", "Tomorrow", "Fri 12 Dec 10:00"
    var dueText: String? {
        guard let due else { return nil }
        let cal = Calendar.current
        let day: String
        if cal.isDateInToday(due) { day = String(localized: "Today") }
        else if cal.isDateInTomorrow(due) { day = String(localized: "Tomorrow") }
        else if cal.isDateInYesterday(due) { day = String(localized: "Yesterday") }
        else { day = due.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated)) }
        if allDay { return day }
        return day + " " + due.formatted(date: .omitted, time: .shortened)
    }

    /// One line for the system prompt.
    var promptLine: String {
        var s = "- " + title
        if let due {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.dateFormat = allDay ? "EEE yyyy-MM-dd" : "EEE yyyy-MM-dd HH:mm"
            s += " (due " + f.string(from: due) + (isOverdue() ? ", overdue" : "") + ")"
        }
        return s
    }
}

@MainActor
@Observable
final class TodoStore {
    private(set) var items: [TodoItem] = []
    private let demo = DemoMode.isOn
    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("todos.json")
    }()

    init() {
        if demo {
            items = DemoMode.todos()
        } else {
            load()
        }
    }

    /// iOS started the app while the phone is locked (a background refresh):
    /// the list is there but can't be read, so nothing is saved over it.
    private var locked = false

    /// Read the list again once the phone is unlocked.
    func loadIfLocked() { if locked { load() } }

    private func load() {
        let file = try? Data(contentsOf: fileURL)
        locked = file == nil && FileManager.default.fileExists(atPath: fileURL.path)
        if let data = file, let saved = try? JSONDecoder().decode([TodoItem].self, from: data) { items = saved }
    }

    var open: [TodoItem] {
        items.filter { !$0.done }.sorted { a, b in
            switch (a.due, b.due) {
            case let (x?, y?): return x < y
            case (nil, _?): return false
            case (_?, nil): return true
            default: return a.createdAt < b.createdAt
            }
        }
    }

    var overdue: [TodoItem] { open.filter { $0.isOverdue() } }
    var today: [TodoItem] {
        open.filter { item in
            guard let d = item.due, !item.isOverdue() else { return false }
            return Calendar.current.isDateInToday(d)
        }
    }
    var upcoming: [TodoItem] {
        open.filter { item in
            guard let d = item.due, !item.isOverdue() else { return false }
            return !Calendar.current.isDateInToday(d)
        }
    }
    var anytime: [TodoItem] { open.filter { $0.due == nil } }
    var finished: [TodoItem] {
        items.filter { $0.done }.sorted { ($0.doneAt ?? $0.createdAt) > ($1.doneAt ?? $1.createdAt) }
    }

    /// Open items due today or earlier, for the Home card.
    var dueNow: Int { overdue.count + today.count }

    @discardableResult
    func add(title: String, due: Date?, allDay: Bool, remind: Bool, byCompanion: Bool) -> TodoItem {
        let clean = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(140))
        let item = TodoItem(title: clean, due: due, allDay: allDay, remind: remind, byCompanion: byCompanion)
        items.append(item)
        persist()
        Notifier.schedule(item)
        return item
    }

    func update(_ item: TodoItem) {
        guard let i = items.firstIndex(where: { $0.id == item.id }) else { return }
        var n = item
        n.remind = n.remind && n.due != nil
        items[i] = n
        persist()
        Notifier.schedule(n)
    }

    func toggle(_ id: String) {
        guard let i = items.firstIndex(where: { $0.id == id }) else { return }
        items[i].done.toggle()
        items[i].doneAt = items[i].done ? Date() : nil
        persist()
        Notifier.schedule(items[i])
    }

    /// For the companion's [[done: …]]: the open item whose title matches
    /// best (exact, then contains either way). nil when nothing fits.
    func complete(matching title: String) -> TodoItem? {
        let q = title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return nil }
        let candidates = open
        let hit = candidates.first { $0.title.lowercased() == q }
            ?? candidates.first { $0.title.lowercased().contains(q) }
            ?? candidates.first { q.contains($0.title.lowercased()) }
        guard let hit else { return nil }
        toggle(hit.id)
        return items.first { $0.id == hit.id }
    }

    func delete(_ id: String) {
        items.removeAll { $0.id == id }
        persist()
        Notifier.cancel(todo: id)
    }

    func clearFinished() {
        items.removeAll { $0.done }
        persist()
    }

    private func persist() {
        guard !demo, !locked else { return }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(items) {
            try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
        }
    }
}
