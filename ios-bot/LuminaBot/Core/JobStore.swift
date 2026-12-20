import BackgroundTasks
import Foundation
import Observation
import UIKit
import UserNotifications

/// A background job on the Lumina server (server/jobs.js): a goal Lumina
/// keeps working on after you close the app.
struct BotJob: Identifiable, Equatable {
    enum Status: String { case queued, running, waiting, done, failed, stopped }

    let id: String
    var taskID: String?
    var title: String
    var goal: String
    var model: String
    var status: Status
    var quiet: Bool
    var question: String?
    var steps: Int
    var maxSteps: Int
    var summary: String?
    var error: String?
    var createdAt: Date
    var updatedAt: Date
    var finishedAt: Date?

    init?(_ j: [String: Any]) {
        guard let id = j["id"] as? String, let title = j["title"] as? String else { return nil }
        self.id = id
        taskID = j["task_id"] as? String
        self.title = title
        goal = j["goal"] as? String ?? ""
        model = j["model"] as? String ?? ""
        status = Status(rawValue: j["status"] as? String ?? "") ?? .queued
        quiet = j["quiet"] as? Bool ?? false
        question = j["question"] as? String
        steps = j["steps"] as? Int ?? 0
        maxSteps = j["max_steps"] as? Int ?? 20
        summary = j["summary"] as? String
        let e = j["error"] as? String
        // "retry: …" is the server noting one failed step it will try again.
        error = e.flatMap { $0.hasPrefix("retry: ") ? nil : $0 }
        createdAt = JobStore.date(j["created_at"]) ?? Date()
        updatedAt = JobStore.date(j["updated_at"]) ?? createdAt
        finishedAt = JobStore.date(j["finished_at"])
    }

    init(id: String, title: String, goal: String, status: Status, steps: Int, summary: String? = nil,
         question: String? = nil, ago: TimeInterval = 0) {
        self.id = id; self.title = title; self.goal = goal; self.status = status; self.steps = steps
        self.summary = summary; self.question = question
        model = "lumina-aurora"; quiet = false; maxSteps = 20; taskID = nil; error = nil
        createdAt = Date().addingTimeInterval(-ago - 600)
        updatedAt = Date().addingTimeInterval(-ago)
        finishedAt = status == .done ? updatedAt : nil
    }

    var isActive: Bool { status == .queued || status == .running || status == .waiting }

    var statusText: String {
        switch status {
        case .queued: String(localized: "Starting")
        case .running: String(localized: "Working · step \(steps) of \(maxSteps)")
        case .waiting: String(localized: "Needs your answer")
        case .done: String(localized: "Done")
        case .failed: String(localized: "Stopped with a problem")
        case .stopped: String(localized: "You stopped it")
        }
    }

    var icon: String {
        switch status {
        case .queued, .running: "gearshape.2"
        case .waiting: "questionmark.bubble"
        case .done: "checkmark.seal"
        case .failed: "exclamationmark.triangle"
        case .stopped: "stop.circle"
        }
    }
}

/// One line in a job's progress feed.
struct JobEvent: Identifiable, Equatable {
    let id: Int
    let jobID: String
    /// start, step, tool, question, answer, artifact, note, done, error, stopped
    let kind: String
    let text: String
    let at: Date

    init?(_ j: [String: Any]) {
        guard let id = j["id"] as? Int, let job = j["job_id"] as? String else { return nil }
        self.id = id
        jobID = job
        kind = j["kind"] as? String ?? "note"
        text = j["text"] as? String ?? ""
        at = JobStore.date(j["created_at"]) ?? Date()
    }

    init(id: Int, jobID: String, kind: String, text: String, ago: TimeInterval) {
        self.id = id; self.jobID = jobID; self.kind = kind; self.text = text; at = Date().addingTimeInterval(-ago)
    }

    var icon: String {
        switch kind {
        case "start": "flag"
        case "tool": text.hasPrefix("Searched") ? "magnifyingglass" : (text.hasPrefix("Read") ? "doc.text" : "puzzlepiece.extension")
        case "question": "questionmark.bubble"
        case "answer": "arrowshape.turn.up.left"
        case "artifact": "doc.richtext"
        case "done": "checkmark.seal"
        case "error": "exclamationmark.triangle"
        case "stopped": "stop.circle"
        case "note": "info.circle"
        default: "sparkles"
        }
    }
}

/// Finished work a job handed back: a doc (Markdown), a sheet (CSV) or a
/// deck (Markdown slides separated by a line with only ---).
struct JobArtifact: Identifiable, Equatable, Hashable {
    enum Kind: String { case doc, sheet, deck }
    let id: String
    let jobID: String?
    let kind: Kind
    let title: String
    let createdAt: Date

    init?(_ j: [String: Any]) {
        guard let id = j["id"] as? String, let title = j["title"] as? String else { return nil }
        self.id = id
        jobID = j["job_id"] as? String
        kind = Kind(rawValue: j["kind"] as? String ?? "") ?? .doc
        self.title = title
        createdAt = JobStore.date(j["created_at"]) ?? Date()
    }

    init(id: String, jobID: String, kind: Kind, title: String) {
        self.id = id; self.jobID = jobID; self.kind = kind; self.title = title; createdAt = Date()
    }

    var icon: String {
        switch kind {
        case .doc: "doc.text"
        case .sheet: "tablecells"
        case .deck: "rectangle.on.rectangle"
        }
    }

    var kindLabel: String {
        switch kind {
        case .doc: String(localized: "Document")
        case .sheet: String(localized: "Spreadsheet")
        case .deck: String(localized: "Slides")
        }
    }

    var fileExtension: String { kind == .sheet ? "csv" : "md" }
}

/// Your background jobs. They run on the Lumina server, so they go on when
/// the app is closed; this store reads how they're doing:
///   * every 10 seconds while the app is open and a job is going,
///   * when iOS gives the app a background refresh (BGAppRefreshTask; iOS
///     picks the time, often every 15 to 60 minutes, and never when
///     Background App Refresh is off or the app was swiped away),
///   * and when you open the app.
/// News (done, a question, a failure) becomes a notification from the phone,
/// unless the server can push to this iPhone (APNs, which needs a paid Apple
/// developer team; see server/apns.js), in which case the server sends it.
@MainActor
@Observable
final class JobStore {
    static let shared = JobStore()
    static let refreshID = "luminabot.jobs.refresh"
    static let jobKey = "job"

    private(set) var jobs: [BotJob] = []
    private(set) var events: [String: [JobEvent]] = [:]
    private(set) var artifacts: [JobArtifact] = []
    private(set) var loaded = false
    /// false when the plan doesn't include background jobs (the server says).
    private(set) var allowed = true
    private(set) var models: [String] = []
    var error: String? = nil
    /// The job to open, from a notification or a chat card.
    var openJob: String? = nil

    private var bodies: [String: String] = [:]
    private var poller: Task<Void, Never>? = nil
    private let d = UserDefaults.standard

    /// The newest event this phone has seen, so only news makes a notification.
    private var lastEvent: Int {
        get { d.integer(forKey: "jobs.lastEvent") }
        set { d.set(newValue, forKey: "jobs.lastEvent") }
    }

    /// The server pushes job news to this phone itself (APNs is set up).
    static var serverPushes: Bool {
        get { UserDefaults.standard.bool(forKey: "jobs.serverPushes") }
        set { UserDefaults.standard.set(newValue, forKey: "jobs.serverPushes") }
    }

    var active: [BotJob] { jobs.filter(\.isActive) }
    var waiting: [BotJob] { jobs.filter { $0.status == .waiting } }
    var finished: [BotJob] { jobs.filter { !$0.isActive } }

    func job(_ id: String) -> BotJob? { jobs.first { $0.id == id } }
    func artifacts(of job: String) -> [JobArtifact] { artifacts.filter { $0.jobID == job }.sorted { $0.createdAt < $1.createdAt } }

    // MARK: - Reading

    /// The list, plus events newer than the last ones seen. `notify`: turn
    /// news into notifications (the app isn't on screen).
    func load(auth: AuthService, notify: Bool = false) async {
        if DemoMode.isOn { loadDemo(); return }
        do {
            let token = try await auth.validAccessToken()
            let j = LuminaAPI.json(try await LuminaAPI.request("GET", "api/tasks", query: ["jobs": "1", "after": String(lastEvent)],
                                                                token: token, timeout: 25))
            let list = (j["jobs"] as? [[String: Any]] ?? []).compactMap(BotJob.init)
            let fresh = (j["events"] as? [[String: Any]] ?? []).compactMap(JobEvent.init)
            artifacts = (j["artifacts"] as? [[String: Any]] ?? []).compactMap(JobArtifact.init)
            allowed = j["allowed"] as? Bool ?? true
            models = j["models"] as? [String] ?? []
            let firstRun = lastEvent == 0
            for e in fresh { events[e.jobID, default: []].append(e) }
            for k in events.keys { events[k] = dedupe(events[k] ?? []) }
            if let newest = fresh.map(\.id).max() { lastEvent = max(lastEvent, newest) }
            jobs = list
            error = nil
            loaded = true
            // The first read on this phone only catches up; it doesn't
            // announce old news.
            if notify && !firstRun && !Self.serverPushes { Self.announce(fresh, jobs: list) }
            LiveJob.shared.sync(jobs: list, events: events)
        } catch {
            self.error = APIError.describe(error)
            loaded = true
        }
    }

    /// One job's whole feed.
    func loadDetail(_ id: String, auth: AuthService) async {
        guard !DemoMode.isOn else { return }
        do {
            let token = try await auth.validAccessToken()
            let j = LuminaAPI.json(try await LuminaAPI.request("GET", "api/tasks", query: ["job": id], token: token, timeout: 25))
            if let job = (j["job"] as? [String: Any]).flatMap(BotJob.init) { upsert(job) }
            events[id] = dedupe((j["events"] as? [[String: Any]] ?? []).compactMap(JobEvent.init))
            let mine = (j["artifacts"] as? [[String: Any]] ?? []).compactMap(JobArtifact.init)
            artifacts = artifacts.filter { $0.jobID != id } + mine
            error = nil
        } catch {
            self.error = APIError.describe(error)
        }
    }

    func body(of a: JobArtifact, auth: AuthService) async throws -> String {
        if let b = bodies[a.id] { return b }
        if DemoMode.isOn { return DemoMode.artifactBody(a) }
        let token = try await auth.validAccessToken()
        let j = LuminaAPI.json(try await LuminaAPI.request("GET", "api/tasks", query: ["artifact": a.id], token: token, timeout: 25))
        let b = (j["artifact"] as? [String: Any])?["body"] as? String ?? ""
        bodies[a.id] = b
        return b
    }

    // MARK: - Changing

    /// Hands Lumina a job. It starts within a minute, on the server.
    @discardableResult
    func start(goal: String, title: String? = nil, model: String? = nil, quiet: Bool = false, auth: AuthService) async throws -> BotJob {
        if DemoMode.isOn {
            let j = BotJob(id: "demo-new", title: title ?? String(goal.prefix(60)), goal: goal, status: .queued, steps: 0)
            jobs.insert(j, at: 0)
            return j
        }
        let token = try await auth.validAccessToken()
        var body: [String: Any] = ["goal": goal, "quiet": quiet]
        if let title, !title.isEmpty { body["title"] = title }
        if let model { body["model"] = model }
        let j = LuminaAPI.json(try await LuminaAPI.request("POST", "api/tasks", query: ["jobs": "1"], body: body, token: token))
        guard let job = (j["job"] as? [String: Any]).flatMap(BotJob.init) else {
            throw APIError.message(String(localized: "The job didn't start. Try again."))
        }
        upsert(job)
        LiveJob.shared.sync(jobs: jobs, events: events)
        _ = await Notifier.requestPermission()
        Self.scheduleRefresh()
        return job
    }

    func answer(_ job: BotJob, text: String, auth: AuthService) async {
        await change(job, query: ["job": job.id, "answer": "1"], body: ["text": text], auth: auth)
    }

    func stop(_ job: BotJob, auth: AuthService) async {
        await change(job, query: ["job": job.id, "stop": "1"], body: [:], auth: auth)
    }

    func delete(_ job: BotJob, auth: AuthService) async {
        if !DemoMode.isOn {
            do {
                let token = try await auth.validAccessToken()
                try await LuminaAPI.request("DELETE", "api/tasks", query: ["job": job.id], token: token)
            } catch {
                self.error = APIError.describe(error)
                return
            }
        }
        jobs.removeAll { $0.id == job.id }
        events[job.id] = nil
        artifacts.removeAll { $0.jobID == job.id }
    }

    /// A job that runs again on a schedule (a scheduled task with mode "job").
    /// `quiet`: only notify when it finds something worth telling: a watch.
    func scheduleRepeat(goal: String, title: String, schedule: String, minutes: Int, quiet: Bool,
                        model: String, auth: AuthService) async throws {
        guard !DemoMode.isOn else { return }
        let token = try await auth.validAccessToken()
        let body: [String: Any] = [
            "title": String(title.prefix(80)), "prompt": goal, "model": model, "schedule": schedule,
            "at_time": String(format: "%02d:%02d", minutes / 60, minutes % 60),
            "tz": TimeZone.current.identifier, "mode": "job", "quiet": quiet
        ]
        try await LuminaAPI.request("POST", "api/tasks", body: body, token: token)
        _ = await Notifier.requestPermission()
    }

    private func change(_ job: BotJob, query: [String: String], body: [String: Any], auth: AuthService) async {
        if DemoMode.isOn { return }
        do {
            let token = try await auth.validAccessToken()
            let j = LuminaAPI.json(try await LuminaAPI.request("POST", "api/tasks", query: query, body: body, token: token))
            if let fresh = (j["job"] as? [String: Any]).flatMap(BotJob.init) { upsert(fresh) }
            error = nil
            await loadDetail(job.id, auth: auth)
            LiveJob.shared.sync(jobs: jobs, events: events)
        } catch {
            self.error = APIError.describe(error)
        }
    }

    private func upsert(_ job: BotJob) {
        if let i = jobs.firstIndex(where: { $0.id == job.id }) { jobs[i] = job } else { jobs.insert(job, at: 0) }
    }

    private func dedupe(_ list: [JobEvent]) -> [JobEvent] {
        var seen = Set<Int>()
        return list.sorted { $0.id < $1.id }.filter { seen.insert($0.id).inserted }
    }

    // MARK: - Polling while the app is open

    func startPolling(auth: AuthService) {
        guard poller == nil, !DemoMode.isOn else { return }
        poller = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.load(auth: auth)
                // Quicker while something is going; a slow check otherwise.
                let wait: Duration = self.active.contains { $0.status != .waiting } ? .seconds(10) : .seconds(60)
                try? await Task.sleep(for: wait)
            }
        }
    }

    func stopPolling() {
        poller?.cancel()
        poller = nil
    }

    // MARK: - Notifications from the phone

    /// News in the feed → a notification each: done, a question, a problem.
    private static func announce(_ fresh: [JobEvent], jobs: [BotJob]) {
        let center = UNUserNotificationCenter.current()
        for e in fresh where ["done", "question", "error"].contains(e.kind) {
            // (A watch with nothing new is logged as a "note", so it stays quiet.)
            guard let job = jobs.first(where: { $0.id == e.jobID }) else { continue }
            let c = UNMutableNotificationContent()
            switch e.kind {
            case "question": c.title = String(localized: "\(job.title) needs you")
            case "error": c.title = String(localized: "\(job.title) stopped")
            default: c.title = job.title
            }
            c.body = String(e.text.prefix(220))
            c.sound = .default
            c.threadIdentifier = "job." + job.id
            c.userInfo = [jobKey: job.id]
            center.add(UNNotificationRequest(identifier: "job.\(e.id)", content: c, trigger: nil))
        }
    }

    // MARK: - Background refresh

    /// In application(_:didFinishLaunchingWithOptions:), before it returns.
    static func registerBackground() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: refreshID, using: nil) { task in
            guard let refresh = task as? BGAppRefreshTask else { task.setTaskCompleted(success: false); return }
            let work = Task { @MainActor in
                // A launch in the background has no screen and no shared
                // session object yet: read the saved sign-in.
                let auth = AuthService()
                guard auth.isSignedIn else { refresh.setTaskCompleted(success: true); return }
                await JobStore.shared.load(auth: auth, notify: true)
                if JobStore.shared.active.contains(where: { $0.status != .waiting }) { scheduleRefresh() }
                refresh.setTaskCompleted(success: true)
            }
            refresh.expirationHandler = { work.cancel() }
        }
    }

    /// Asks iOS to wake the app in a while to check on jobs. iOS decides
    /// when, or whether, it does.
    static func scheduleRefresh() {
        guard !DemoMode.isOn else { return }
        let req = BGAppRefreshTaskRequest(identifier: refreshID)
        req.earliestBeginDate = Date().addingTimeInterval(15 * 60)
        try? BGTaskScheduler.shared.submit(req)
    }

    // MARK: - Apple push (only with a paid developer team)

    /// The APNs token from AppDelegate. The server says whether it can push
    /// (its APNs keys are set); if so, the phone stops making its own job
    /// notifications so nothing arrives twice.
    static func register(apnsToken: Data, auth: AuthService) async {
        let hex = apnsToken.map { String(format: "%02x", $0) }.joined()
        guard let token = try? await auth.validAccessToken() else { return }
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        guard let data = try? await LuminaAPI.request("POST", "api/push", body: ["apns": hex, "sandbox": sandbox], token: token) else { return }
        serverPushes = LuminaAPI.json(data)["apns"] as? Bool ?? false
    }

    // MARK: - Dates

    nonisolated static func date(_ v: Any?) -> Date? {
        guard let s = v as? String, !s.isEmpty else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        if let d = f.date(from: s) { return d }
        // Postgres "2026-12-20T10:00:00.123456+00:00"
        let p = DateFormatter()
        p.locale = Locale(identifier: "en_US_POSIX")
        p.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSSSSSXXXXX"
        return p.date(from: s)
    }

    // MARK: - Screenshot mode

    private func loadDemo() {
        guard !loaded else { return }
        jobs = DemoMode.jobs()
        events = DemoMode.jobEvents()
        artifacts = DemoMode.jobArtifacts()
        allowed = true
        loaded = true
    }
}
