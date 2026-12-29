import Foundation
import Observation

/// One call: who it was with, when it started and ended. What was said is
/// in the chat thread, tagged with the call's id (`BotMessage.call`), so the
/// companion still remembers it; the chat shows the call as one row that
/// opens the transcript instead of every line.
struct CallRecord: Codable, Identifiable, Hashable {
    var id: String = UUID().uuidString
    /// The chat it belongs to: a companion id or a group id.
    var thread: String
    var title: String
    var startedAt: Date = Date()
    var endedAt: Date? = nil

    var duration: TimeInterval { (endedAt ?? Date()).timeIntervalSince(startedAt) }

    /// "2 min", "45 sec"
    static func durationText(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds.rounded()))
        if s < 60 { return String(localized: "\(s) sec") }
        return String(localized: "\((s + 30) / 60) min")
    }
}

/// Every call, newest last, saved on the phone (the last 200).
@MainActor
@Observable
final class CallLog {
    static let shared = CallLog()

    private(set) var calls: [CallRecord] = []
    private let key = "bot.callLog"
    private let demo = DemoMode.isOn

    private init() {
        if demo {
            calls = DemoMode.calls()
        } else if let data = UserDefaults.standard.data(forKey: key),
                  let saved = try? JSONDecoder().decode([CallRecord].self, from: data) {
            calls = saved
        }
    }

    func begin(thread: String, title: String) -> String {
        let r = CallRecord(thread: thread, title: title)
        calls.append(r)
        if calls.count > 200 { calls.removeFirst(calls.count - 200) }
        save()
        return r.id
    }

    func finish(_ id: String) {
        guard let i = calls.firstIndex(where: { $0.id == id }), calls[i].endedAt == nil else { return }
        calls[i].endedAt = Date()
        save()
    }

    func record(_ id: String) -> CallRecord? { calls.first { $0.id == id } }

    /// This chat's calls, newest first.
    func calls(in thread: String) -> [CallRecord] { calls.filter { $0.thread == thread }.reversed() }

    func clear(thread: String) {
        calls.removeAll { $0.thread == thread }
        save()
    }

    func clearAll() {
        calls = []
        save()
    }

    private func save() {
        guard !demo, let data = try? JSONEncoder().encode(calls) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }
}
