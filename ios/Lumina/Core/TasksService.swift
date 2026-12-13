import Foundation
import Observation
import UserNotifications

/// A scheduled task (server/tasks.js, GET /api/tasks).
struct LuminaTask: Identifiable, Equatable {
    var id: String
    var title: String
    var prompt: String
    var model: String
    var webSearch: Bool
    /// once | hourly | daily | weekdays | weekly
    var schedule: String
    var atTime: String
    var weekday: Int?
    var runAt: Date?
    var enabled: Bool
    var nextRunAt: Date?
    var lastRunAt: Date?

    init(_ j: [String: Any]) {
        id = j["id"] as? String ?? ""
        title = j["title"] as? String ?? ""
        prompt = j["prompt"] as? String ?? ""
        model = j["model"] as? String ?? "lumina-flash"
        webSearch = j["web_search"] as? Bool ?? false
        schedule = j["schedule"] as? String ?? "daily"
        atTime = String((j["at_time"] as? String ?? "09:00").prefix(5))
        weekday = (j["weekday"] as? NSNumber)?.intValue
        runAt = TasksService.date(j["run_at"])
        enabled = j["enabled"] as? Bool ?? true
        nextRunAt = TasksService.date(j["next_run_at"])
        lastRunAt = TasksService.date(j["last_run_at"])
    }

    init() {
        id = ""; title = ""; prompt = ""; model = ""; webSearch = false
        schedule = "daily"; atTime = "09:00"; weekday = Calendar.current.component(.weekday, from: Date()) - 1
        runAt = nil; enabled = true; nextRunAt = nil; lastRunAt = nil
    }
}

struct TaskOption: Identifiable, Hashable {
    let id: String
    let label: String
}

struct TaskRun: Identifiable, Equatable {
    var id: String
    var taskID: String
    /// running | ok | error
    var status: String
    var startedAt: Date
    var finishedAt: Date?
    var seen: Bool
    var error: String?
    var output: String?

    init(_ j: [String: Any]) {
        id = j["id"] as? String ?? ""
        taskID = j["task_id"] as? String ?? ""
        status = j["status"] as? String ?? "running"
        startedAt = TasksService.date(j["started_at"]) ?? Date()
        finishedAt = TasksService.date(j["finished_at"])
        seen = j["seen"] as? Bool ?? false
        error = j["error"] as? String
        output = j["output"] as? String
    }
}

/// Scheduled tasks (js/tasks.js): Lumina's server runs them on time even
/// when the app is closed. The website's push notifications are Web Push,
/// which an iPhone app can't receive, so the app shows a notification
/// when it finds new results while it's open or comes back.
@MainActor
@Observable
final class TasksService {
    private(set) var tasks: [LuminaTask] = []
    private(set) var runs: [TaskRun] = []
    private(set) var limit = 0
    private(set) var loaded = false
    private(set) var error: String? = nil
    private(set) var errorCode: String? = nil
    private var notified: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "tasks.notified") ?? [])

    static let modelLabels: [TaskOption] = [
        TaskOption(id: "lumina-flash", label: "Flash 1.5"), TaskOption(id: "lumina-comet", label: "Comet 1.0"),
        TaskOption(id: "lumina-aurora", label: "Aurora 1.0"), TaskOption(id: "lumina-eclipse", label: "Eclipse 1.0"),
        TaskOption(id: "lumina-aurora-2", label: "Aurora 2.0"), TaskOption(id: "lumina-eclipse-3", label: "Eclipse 3.0")
    ]
    static let scheduleLabels: [TaskOption] = [
        TaskOption(id: "once", label: "Once"), TaskOption(id: "hourly", label: "Every hour"),
        TaskOption(id: "daily", label: "Every day"), TaskOption(id: "weekdays", label: "Weekdays"),
        TaskOption(id: "weekly", label: "Every week")
    ]

    static func modelLabel(_ id: String) -> String { modelLabels.first { $0.id == id }?.label ?? id }

    var unseen: Int { runs.filter { !$0.seen && $0.status != "running" }.count }

    func runsFor(_ taskID: String) -> [TaskRun] { runs.filter { $0.taskID == taskID } }

    // MARK: - API

    private func call(_ method: String, query: [String: String] = [:], body: [String: Any]? = nil,
                      auth: AuthService) async throws -> [String: Any] {
        let token = try await auth.validAccessToken()
        let data = try await LuminaAPI.request(method, "api/tasks", query: query, body: body, token: token)
        return LuminaAPI.json(data)
    }

    func load(auth: AuthService) async {
        if DemoMode.isOn {
            // Screenshot mode: two sample tasks and a result, nothing fetched.
            let now = Date()
            let iso = ISO8601DateFormatter()
            tasks = [
                LuminaTask(["id": "demo-news", "title": "Morning AI news", "prompt": "Summarize today's top AI news in five bullet points.",
                            "model": "lumina-flash", "schedule": "daily", "at_time": "08:00", "enabled": true,
                            "next_run_at": iso.string(from: now.addingTimeInterval(14 * 3600)),
                            "last_run_at": iso.string(from: now.addingTimeInterval(-10 * 3600))]),
                LuminaTask(["id": "demo-gym", "title": "Weekly workout plan", "prompt": "Make a plan for this week's workouts.",
                            "model": "lumina-comet", "schedule": "weekly", "weekday": 1, "at_time": "19:30", "enabled": false])
            ]
            runs = [TaskRun(["id": "demo-run", "task_id": "demo-news", "status": "ok", "seen": false,
                             "started_at": iso.string(from: now.addingTimeInterval(-10 * 3600)), "output": "1. …"])]
            limit = 5
            loaded = true
            return
        }
        do {
            let d = try await call("GET", auth: auth)
            tasks = (d["tasks"] as? [[String: Any]] ?? []).map(LuminaTask.init)
            runs = (d["runs"] as? [[String: Any]] ?? []).map(TaskRun.init).sorted { $0.startedAt > $1.startedAt }
            limit = (d["limit"] as? NSNumber)?.intValue ?? 0
            error = nil
            errorCode = nil
            notifyNewResults()
        } catch let e as APIError {
            error = e.message
            errorCode = e.code
        } catch {
            self.error = APIError.describe(error)
        }
        loaded = true
    }

    @discardableResult
    func save(_ body: [String: Any], id: String?, auth: AuthService) async throws -> LuminaTask {
        let d = id == nil
            ? try await call("POST", body: body, auth: auth)
            : try await call("PATCH", query: ["id": id!], body: body, auth: auth)
        let t = LuminaTask(d["task"] as? [String: Any] ?? [:])
        replace(t)
        return t
    }

    func setEnabled(_ on: Bool, _ task: LuminaTask, auth: AuthService) async throws {
        let d = try await call("PATCH", query: ["id": task.id], body: ["enabled": on], auth: auth)
        replace(LuminaTask(d["task"] as? [String: Any] ?? [:]))
    }

    func runNow(_ task: LuminaTask, auth: AuthService) async throws {
        let d = try await call("POST", query: ["id": task.id, "run": "1"], auth: auth)
        replace(LuminaTask(d["task"] as? [String: Any] ?? [:]))
    }

    func delete(_ task: LuminaTask, auth: AuthService) async throws {
        _ = try await call("DELETE", query: ["id": task.id], auth: auth)
        tasks.removeAll { $0.id == task.id }
        runs.removeAll { $0.taskID == task.id }
    }

    func run(_ id: String, auth: AuthService) async throws -> TaskRun {
        let d = try await call("GET", query: ["run": id], auth: auth)
        let r = TaskRun(d["run"] as? [String: Any] ?? [:])
        if let i = runs.firstIndex(where: { $0.id == r.id }) { runs[i].seen = true }
        return r
    }

    func markSeen(auth: AuthService) async {
        guard unseen > 0 else { return }
        if (try? await call("POST", query: ["seen": "1"], auth: auth)) != nil {
            for i in runs.indices where runs[i].status != "running" { runs[i].seen = true }
        }
    }

    private func replace(_ t: LuminaTask) {
        guard !t.id.isEmpty else { return }
        if let i = tasks.firstIndex(where: { $0.id == t.id }) { tasks[i] = t } else { tasks.append(t) }
    }

    func clear() { tasks = []; runs = []; loaded = false; error = nil }

    // MARK: - Notifications

    func requestNotifications() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    private func notifyNewResults() {
        let fresh = runs.filter { !$0.seen && $0.status != "running" && !notified.contains($0.id) }
        guard !fresh.isEmpty else { return }
        for r in fresh {
            notified.insert(r.id)
            let title = tasks.first { $0.id == r.taskID }?.title ?? "Scheduled task"
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = r.status == "ok" ? String(localized: "Your scheduled task finished. Tap to see the result.")
                                            : (r.error ?? String(localized: "This run failed."))
            content.sound = .default
            content.userInfo = ["run": r.id]
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: r.id, content: content, trigger: nil))
        }
        UserDefaults.standard.set(Array(notified.suffix(300)), forKey: "tasks.notified")
    }

    // MARK: - Formatting

    nonisolated static func date(_ v: Any?) -> Date? {
        guard let s = v as? String else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    static func clock(_ hhmm: String) -> String {
        let p = hhmm.split(separator: ":").compactMap { Int($0) }
        var c = DateComponents()
        c.hour = p.first ?? 9
        c.minute = p.count > 1 ? p[1] : 0
        let d = Calendar.current.date(from: c) ?? Date()
        return d.formatted(date: .omitted, time: .shortened)
    }

    static func describe(_ t: LuminaTask) -> String {
        let days = Calendar.current.weekdaySymbols
        switch t.schedule {
        case "once":
            if let r = t.runAt { return String(localized: "Once") + ", " + r.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().hour().minute()) }
            return String(localized: "Once")
        case "hourly": return String(localized: "Every hour at :\(String(t.atTime.suffix(2)))")
        case "daily": return String(localized: "Every day at \(clock(t.atTime))")
        case "weekdays": return String(localized: "Weekdays at \(clock(t.atTime))")
        case "weekly":
            let day = days[max(0, min(6, t.weekday ?? 1))]
            return String(localized: "Every \(day) at \(clock(t.atTime))")
        default: return ""
        }
    }

    static func relative(_ d: Date) -> String {
        let s = d.timeIntervalSinceNow
        if abs(s) < 60 { return s > 0 ? String(localized: "in under a minute") : String(localized: "just now") }
        let f = RelativeDateTimeFormatter()
        f.dateTimeStyle = .named
        return f.localizedString(for: d, relativeTo: Date())
    }

    static func when(_ d: Date) -> String {
        Calendar.current.isDateInToday(d)
            ? d.formatted(date: .omitted, time: .shortened)
            : d.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().hour().minute())
    }
}
