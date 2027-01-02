// Copied from ios/Lumina/Core/ServerReplies.swift for Lumina Bot.
// Keep the two in step when one changes. Only `search` and `maxTokens` are the bot's own.

import Foundation
import Network
import Observation
import UIKit
import UserNotifications

// Replies that go on without the app (server/replies.js). A message is sent
// with a reply id made here; the server owns that reply, finishes it when
// the app is closed or the connection drops, and keeps the text in
// lumina_replies. The website's side is js/replies.js. The same file is in
// ios-bot/LuminaBot/Shared.

/// Sent with a chat message as `reply`: who the answer belongs to.
struct ReplyTicket {
    var id: String
    var conversation: String
    var title: String
    var app = "chat"

    var body: [String: Any] {
        ["id": id, "conversation": conversation, "title": title, "app": app, "source": "ios"]
    }
}

/// A row of lumina_replies.
struct ServerReply: Decodable {
    struct Meta: Decodable {
        var memory: Bool?
        var cut: Bool?
    }
    let id: String
    let status: String
    let content: String?
    let reasoning: String?
    let meta: Meta?
    let error: String?

    var ended: Bool { status != "running" }

    /// The row as the end of a streamed reply.
    func result(thinkMs: Int? = nil) -> ReplyResult {
        var r = ReplyResult()
        r.text = content ?? ""
        r.reasoning = reasoning ?? ""
        r.thinkMs = thinkMs
        r.memoryUpdated = meta?.memory == true
        r.cut = meta?.cut == true
        r.fromServer = true
        if status == "stopped" { r.cancelled = true }
        if status == "failed" {
            r.error = APIError(status: 0, message: error ?? String(localized: "Lumina couldn't finish this reply"), code: "reply_failed")
        }
        return r
    }
}

/// Is there a connection right now?
@MainActor
@Observable
final class Connectivity {
    static let shared = Connectivity()
    private(set) var isOnline = true
    @ObservationIgnored var onBack: (() -> Void)?
    @ObservationIgnored private let monitor = NWPathMonitor()

    private init() {
        monitor.pathUpdateHandler = { path in
            let on = path.status != .unsatisfied
            Task { @MainActor in
                let was = Connectivity.shared.isOnline
                Connectivity.shared.isOnline = on
                if on && !was { Connectivity.shared.onBack?() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "ai.lumina.connectivity"))
    }
}

@MainActor
enum ServerReplies {
    private static let supportKey = "replies.supported"
    private static let stopsKey = "replies.stops"

    /// This server has kept a reply for us before: sending the same message
    /// again is safe. Without the migration it stays false and nothing is
    /// ever sent twice by itself.
    static var supported: Bool {
        get { UserDefaults.standard.bool(forKey: supportKey) }
        set { UserDefaults.standard.set(newValue, forKey: supportKey) }
    }

    /// The replies the server knows, by id. Throws when it can't tell.
    static func rows(_ ids: [String], auth: AuthService) async throws -> [String: ServerReply] {
        guard !ids.isEmpty else { return [:] }
        let list = ids.prefix(100).joined(separator: ",")
        guard let data = try await rest("GET", "lumina_replies?select=id,status,content,reasoning,meta,error&id=in.(\(list))", auth: auth) else {
            supported = false
            return [:]
        }
        let rows = (try? JSONDecoder().decode([ServerReply].self, from: data)) ?? []
        return Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }

    /// Reads a reply until it has ended. nil: the server doesn't have it, or
    /// the task was cancelled.
    static func follow(_ id: String, auth: AuthService, onProgress: (ServerReply) -> Void) async -> ServerReply? {
        var misses = 0
        while !Task.isCancelled {
            do {
                guard let row = try await rows([id], auth: auth)[id] else { return nil }
                misses = 0
                if row.ended { return row }
                onProgress(row)
            } catch let e as APIError where e.code == "sign_in" {
                return nil
            } catch {
                misses += 1
            }
            try? await Task.sleep(for: .seconds(misses == 0 ? 2 : min(20, Double(1 << min(misses, 5)))))
        }
        return nil
    }

    /// Shown to the person: no notification needed for these.
    static func seen(_ ids: [String], auth: AuthService) {
        guard !ids.isEmpty else { return }
        Task { _ = try? await rest("POST", "rpc/lumina_replies_seen", body: ["p_ids": ids], auth: auth) }
    }

    /// The Stop button. Kept until the server has answered, so a Stop
    /// pressed offline or before the message arrived still counts.
    static func stop(_ id: String, auth: AuthService) {
        var q = stops
        q[id] = Date().timeIntervalSince1970
        stops = q
        flushStops(auth: auth)
    }

    private static var stops: [String: Double] {
        get { UserDefaults.standard.dictionary(forKey: stopsKey) as? [String: Double] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: stopsKey) }
    }
    private static var stopping = false

    static func flushStops(auth: AuthService) {
        guard !stopping, !stops.isEmpty else { return }
        stopping = true
        Task {
            defer { stopping = false }
            for _ in 0..<6 {
                for (id, at) in stops {
                    var done = Date().timeIntervalSince1970 - at > 300
                    do {
                        let data = try await rest("POST", "rpc/lumina_reply_stop", body: ["p_id": id], auth: auth)
                        // "null": the message hasn't arrived there yet
                        done = done || data == nil || String(data: data ?? Data(), encoding: .utf8) != "null"
                    } catch { /* offline: next time */ }
                    if done { var q = stops; q.removeValue(forKey: id); stops = q }
                }
                if stops.isEmpty { return }
                try? await Task.sleep(for: .seconds(2.5))
            }
        }
    }

    /// nil when the table or function isn't there.
    private static func rest(_ method: String, _ path: String, body: [String: Any]? = nil, auth: AuthService) async throws -> Data? {
        let token = try await auth.validAccessToken()
        guard let url = URL(string: LuminaConfig.supabaseURL.absoluteString + "/rest/v1/" + path) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 20
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue(LuminaConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let body { req.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { return nil }
        guard (200..<300).contains(status) else { throw APIError.from(status: status, data: data) }
        return data
    }
}

extension ReplyRunner {
    /// `run`, for a reply the server owns: when the stream breaks off, the
    /// rest is read from the server's copy. `waiting` in the result: there
    /// was no connection, and the message should go out later.
    @MainActor
    static func runOwned(_ ticket: ReplyTicket,
                         messages: [[String: Any]], model: String, effort: Effort,
                         webSearch: Bool = false, deepThink: Bool = false, connectors: Bool = false,
                         memory: ChatMemory = .off, search: WebSearchOptions? = nil,
                         maxTokens: Int = LuminaConfig.maxTokens, jobs: Any? = nil, auth: AuthService,
                         onStatus: @escaping (String) -> Void = { _ in },
                         onActivity: @escaping (String, [String: Any]) -> Void = { _, _ in },
                         onProgress: @escaping (ReplyResult) -> Void) async -> ReplyResult {
        for attempt in 0..<4 {
            let known = ServerReplies.supported
            var owned = false, ended = false, continues = false
            var r = await run(messages: messages, model: model, effort: effort,
                              webSearch: webSearch, deepThink: deepThink, connectors: connectors,
                              memory: memory, search: search, maxTokens: maxTokens, reply: ticket, jobs: jobs, auth: auth,
                              onStatus: { s in
                                  switch s {
                                  case "reply_owned": owned = true; ServerReplies.supported = true
                                  case "reply_plain": ServerReplies.supported = false
                                  case "reply_end": ended = true
                                  case "continues": continues = true
                                  default: onStatus(s)
                                  }
                              },
                              onActivity: onActivity,
                              onProgress: onProgress)
            if r.cancelled { return r }
            let code = (r.error as? APIError)?.code
            if (owned && !r.upstreamError && (r.error != nil || continues || !ended)) || code == "reply_exists" {
                onStatus("following")
                let row = await ServerReplies.follow(ticket.id, auth: auth) { row in
                    guard (row.content ?? "").count > r.text.count || (row.reasoning ?? "").count > r.reasoning.count else { return }
                    r.text = row.content ?? r.text
                    r.reasoning = row.reasoning ?? r.reasoning
                    onProgress(r)
                }
                if let row { return row.result(thinkMs: r.thinkMs) }
                if Task.isCancelled { r.cancelled = true }
                r.fromServer = true
                return r
            }
            if code == "try_again", attempt < 3 {
                try? await Task.sleep(for: .seconds(1.5 * Double(attempt + 1)))
                if Task.isCancelled { r.cancelled = true; return r }
                continue
            }
            if r.error is URLError, r.text.isEmpty, known || !Connectivity.shared.isOnline { r.waiting = true }
            return r
        }
        return ReplyResult()
    }
}

// MARK: - While the app is closed

/// The few seconds iOS gives an app that has just left the screen.
@MainActor
final class ExtraTime {
    private var id = UIBackgroundTaskIdentifier.invalid
    var isOn: Bool { id != .invalid }

    init() {
        id = UIApplication.shared.beginBackgroundTask(withName: "reply") { [weak self] in
            MainActor.assumeIsolated { self?.end() }
        }
    }

    func end() {
        guard isOn else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}

/// iOS holds these requests itself while the app is suspended, or was
/// closed by the system, and wakes it for a moment when one ends:
/// - watch: waits for a reply (GET /api/chat?wait=) and shows a notification.
/// - send: a message written offline goes out when there is a connection.
/// So notifications work without Apple's push service. If the person swipes
/// the app away, iOS drops these requests; the server still finishes, and
/// the reply is there at the next start.
final class BackgroundReplies: NSObject, URLSessionDataDelegate, URLSessionDownloadDelegate {
    static let shared = BackgroundReplies()
    static let identifier = "ai.lumina.replies"

    /// What a request is for; travels with it as its description.
    private struct Job: Codable {
        var id: String
        var conversation: String
        var title: String
        var app: String
        var sending = false
        var failed = 0
    }

    /// From AppDelegate: call when the woken app is done.
    var completion: (() -> Void)?
    private var received: [Int: Data] = [:]
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        c.sessionSendsLaunchEvents = true
        c.isDiscretionary = false
        c.timeoutIntervalForRequest = 200
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()

    /// The app has handed its replies over, and hasn't been back since.
    @MainActor var handedOver = false

    /// Reconnects to requests made before the app was closed.
    func wake() { _ = session }

    func watch(_ t: ReplyTicket, token: String) {
        guard let job = describe(t, sending: false) else { return }
        session.downloadTask(with: Self.waitRequest(t.id, bearer: "Bearer \(token)")).start(as: job)
    }

    func send(_ t: ReplyTicket, body: [String: Any], token: String) {
        var whole = body
        whole["reply"] = t.body
        guard let job = describe(t, sending: true),
              let json = try? JSONSerialization.data(withJSONObject: whole) else { return }
        let packed = LuminaAPI.pack(json)
        let file = Self.folder.appendingPathComponent(t.id + ".json")
        do { try packed.data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) } catch { return }
        var req = URLRequest(url: LuminaConfig.backendURL.appendingPathComponent("api/chat"))
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if packed.isPacked { req.setValue("1", forHTTPHeaderField: LuminaAPI.packedHeader) }
        session.uploadTask(with: req, fromFile: file).start(as: job)
    }

    /// The app is back and does this itself.
    func cancelAll() {
        session.getAllTasks { $0.forEach { $0.cancel() } }
        try? FileManager.default.removeItem(at: Self.folder)
    }
    func cancel(_ id: String) {
        session.getAllTasks { tasks in tasks.filter { Self.job($0)?.id == id }.forEach { $0.cancel() } }
    }

    private func describe(_ t: ReplyTicket, sending: Bool) -> String? {
        Self.text(Job(id: t.id, conversation: t.conversation, title: t.title, app: t.app, sending: sending))
    }
    private static func text(_ job: Job) -> String? {
        (try? JSONEncoder().encode(job)).flatMap { String(data: $0, encoding: .utf8) }
    }
    private static func job(_ task: URLSessionTask) -> Job? {
        task.taskDescription.flatMap { try? JSONDecoder().decode(Job.self, from: Data($0.utf8)) }
    }
    private static func waitRequest(_ id: String, bearer: String) -> URLRequest {
        var comps = URLComponents(url: LuminaConfig.backendURL.appendingPathComponent("api/chat"), resolvingAgainstBaseURL: false)!
        comps.queryItems = [URLQueryItem(name: "wait", value: id)]
        var req = URLRequest(url: comps.url!)
        req.setValue(bearer, forHTTPHeaderField: "Authorization")
        return req
    }
    private static var folder: URL {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("outgoing")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    // MARK: URLSession (on its own queue)

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        received[downloadTask.taskIdentifier] = try? Data(contentsOf: location)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        received[dataTask.taskIdentifier, default: Data()].append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let data = received.removeValue(forKey: task.taskIdentifier) ?? Data()
        guard let job = Self.job(task) else { return }
        if let error {
            NSLog("Lumina background reply: %@", String(describing: error))
            if (error as? URLError)?.code != .cancelled { again(job, task) }
            return
        }
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        let bearer = task.originalRequest?.value(forHTTPHeaderField: "Authorization") ?? ""
        if job.sending {
            try? FileManager.default.removeItem(at: Self.folder.appendingPathComponent(job.id + ".json"))
            // Sent. The answer usually came with it; if not, wait for it.
            let text = Self.streamed(data)
            if status == 200, !text.isEmpty { note(job, text: text, ok: true) }
            else if status == 200 || status == 409 {
                session.downloadTask(with: Self.waitRequest(job.id, bearer: bearer)).start(as: task.taskDescription ?? "")
            }
            return
        }
        guard status == 200, let row = Self.reply(data) else { return }
        if !row.ended {
            session.downloadTask(with: Self.waitRequest(job.id, bearer: bearer)).start(as: task.taskDescription ?? "")
        } else if row.status != "stopped" {
            note(job, text: row.content ?? "", ok: row.status == "done")
        }
    }

    /// iOS' own transfer service can drop a request, without the server having
    /// seen it. No connection isn't an error here: iOS waits for one itself.
    private func again(_ job: Job, _ task: URLSessionTask) {
        guard job.failed < 3, let req = task.originalRequest else { return }
        var next = job
        next.failed += 1
        guard let description = Self.text(next) else { return }
        let file = Self.folder.appendingPathComponent(job.id + ".json")
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(job.failed + 1))
            guard UIApplication.shared.applicationState != .active else { return }
            if !job.sending { self.session.downloadTask(with: req).start(as: description) }
            else if FileManager.default.fileExists(atPath: file.path) { self.session.uploadTask(with: req, fromFile: file).start(as: description) }
        }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async {
            self.completion?()
            self.completion = nil
        }
    }

    private func note(_ job: Job, text: String, ok: Bool) {
        let t = ReplyTicket(id: job.id, conversation: job.conversation, title: job.title, app: job.app)
        Task { @MainActor in ReplyNotes.post(t, text: text, ok: ok) }
    }

    private static func reply(_ data: Data) -> ServerReply? {
        struct Answer: Decodable { let reply: ServerReply }
        return try? JSONDecoder().decode(Answer.self, from: data).reply
    }
    private static func streamed(_ data: Data) -> String {
        var out = ""
        for line in String(decoding: data, as: UTF8.self).split(whereSeparator: \.isNewline) where line.hasPrefix("data:") {
            guard let j = (try? JSONSerialization.jsonObject(with: Data(line.dropFirst(5).utf8))) as? [String: Any],
                  let c = (j["choices"] as? [[String: Any]])?.first?["delta"] as? [String: Any] else { continue }
            out += c["content"] as? String ?? ""
        }
        return out
    }
}

private extension URLSessionTask {
    func start(as description: String) {
        taskDescription = description
        resume()
    }
}

// MARK: - Notifications

@MainActor
enum ReplyNotes {
    /// Posted by a tapped notification, with the conversation id.
    nonisolated static let open = Notification.Name("lumina.openReply")
    /// How many were shown, for the live check (tools/offline-check.js).
    static let countKey = "replies.notes"

    static func post(_ t: ReplyTicket, text: String, ok: Bool) {
        guard UIApplication.shared.applicationState != .active else { return }
        UserDefaults.standard.set(UserDefaults.standard.integer(forKey: countKey) + 1, forKey: countKey)
        let c = UNMutableNotificationContent()
        let hidden = AppLock.shared.isOn        // behind Face ID, the words stay behind it too
        c.title = hidden || t.title.isEmpty ? "Lumina" : t.title
        c.body = !ok ? String(localized: "Lumina couldn't finish this reply") : hidden ? String(localized: "New reply") : plain(text)
        c.sound = .default
        c.userInfo = ["lumina": ["reply": t.id, "conversation": t.conversation]]
        // The same name the server's own push uses, so one replaces the other.
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "reply-" + t.id, content: c, trigger: nil))
    }

    /// No code, markdown or Lumina Bot's [[markers]] on the lock screen; a
    /// file it made is only its name.
    private static func plain(_ s: String) -> String {
        var t = Jobs.plain(s)
        for (re, with) in [("\\[\\[\\s*file\\s*:\\s*([^\\]\\n]+?)\\s*\\]\\][\\s\\S]*?(\\[\\[\\s*/\\s*file\\s*\\]\\]|$)", " $1 "),
                           ("```[\\s\\S]*?(```|$)", " [code] "), ("\\[\\[[\\s\\S]*?\\]\\]", " "), ("!?\\[([^\\]]*)\\]\\([^)]*\\)", "$1"),
                           ("[#*_`>|]+", ""), ("\\s+", " ")] {
            t = t.replacingOccurrences(of: re, with: with, options: .regularExpression)
        }
        t = t.trimmingCharacters(in: .whitespaces)
        return t.count > 180 ? String(t.prefix(179)) + "…" : t
    }

    /// Asked once, when someone comes back to a reply that went on without
    /// them: that's when a notification makes sense.
    static func askIfUseful() {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { s in
            guard s.authorizationStatus == .notDetermined else { return }
            center.requestAuthorization(options: [.alert, .sound, .badge]) { ok, _ in
                if ok { DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() } }
            }
        }
    }

    /// Apple push, for when iOS has dropped the waiting request. It needs the
    /// push capability (README, "Replies that finish after the app closes");
    /// without it iOS answers with an error and nothing changes.
    static func registerIfAllowed() {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            guard s.authorizationStatus == .authorized else { return }
            // The server's push carries the words, so not with the Face ID lock on.
            DispatchQueue.main.async { if !AppLock.shared.isOn { UIApplication.shared.registerForRemoteNotifications() } }
        }
    }

    static func save(token: Data, app: String, auth: AuthService) {
        let hex = token.map { String(format: "%02x", $0) }.joined()
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        Task {
            guard let bearer = try? await auth.validAccessToken() else { return }
            _ = try? await LuminaAPI.request("POST", "api/push", body: ["apns": hex, "sandbox": sandbox, "app": app], token: bearer)
        }
    }
}
