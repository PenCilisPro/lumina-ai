import Foundation
import SwiftUI

/// A job with files on one of your computers. A companion ends its reply with
///   [[work: the whole job in plain words]]
/// and the Lumina app on that computer does it, inside a folder you allowed
/// there (desktop/lib/remote/agent.js). It asks before it changes or deletes
/// anything; the answer is always a tap on the card (WorkCard), never
/// something a reply, a page or a file says. js/bot-work.js is the same for
/// the desktop app and the website.
struct WorkJob: Codable, Equatable {
    enum Status: String, Codable { case ready, running, waiting, done, failed, stopped }

    struct Step: Codable, Equatable, Identifiable {
        var id: String { "\(step)-\(call)" }
        var call: String
        var step: Int
        var name: String
        var what: String
        var status: String
        /// Why it didn't happen, or where a deleted file went.
        var note: String
    }

    struct Ask: Codable, Equatable {
        var id: String
        var call: String
        var title: String
        var detail: String
        var preview: String
        var risk: String
        var at = Date()
    }

    var task: String
    var status: Status = .ready
    /// The task's row in lumina_remote_tasks.
    var id: String? = nil
    var device: String? = nil
    var folder: String? = nil
    /// "Documents · My PC"
    var place: String? = nil
    var steps: [Step] = []
    var ask: Ask? = nil
    var result: String? = nil
    var error: String? = nil
    /// The last event read.
    var after = 0
    var said: String? = nil
    var saidIn: Int? = nil

    init(task: String) { self.task = task }

    var live: Bool { status == .running || status == .waiting }

    /// One event from the computer. False when there's nothing new to show.
    @discardableResult
    mutating func take(id eventID: Int, kind: String, data v: [String: Any]) -> Bool {
        guard eventID > after else { return false }
        after = eventID
        func text(_ k: String) -> String { v[k] as? String ?? "" }
        switch kind {
        case "text":
            // Only the last step's words are the answer.
            let n = v["step"] as? Int ?? 0
            if saidIn != n { saidIn = n; said = "" }
            said = (said ?? "") + text("delta")
            return false
        case "tool":
            let status = text("status")
            let note = ["error", "blocked", "denied"].contains(status) || text("name") == "delete_file" ? String(text("summary").prefix(300)) : ""
            let s = Step(call: text("id"), step: v["step"] as? Int ?? 0, name: text("name"), what: text("what"), status: status, note: note)
            if let i = steps.firstIndex(where: { $0.id == s.id }) { steps[i] = s } else { steps.append(s) }
            if ask?.call == s.call { ask = nil }
            if live { self.status = ask == nil ? .running : .waiting }
        case "ask":
            ask = Ask(id: text("askId"), call: text("id"), title: text("title"), detail: text("detail"), preview: text("preview"), risk: text("risk"))
            status = .waiting
        case "status":
            status = Status(rawValue: text("status")).flatMap { [.done, .failed, .stopped].contains($0) ? $0 : nil } ?? .failed
            let words = status == .done && !(said ?? "").isEmpty ? said! : text("summary")
            result = words.isEmpty ? nil : String(words.trimmingCharacters(in: .whitespacesAndNewlines).prefix(6000))
            error = text("error").isEmpty ? nil : String(text("error").prefix(500))
            ask = nil
            said = nil
            saidIn = nil
        default:
            return false
        }
        return true
    }

    /// What the companion reads about it later.
    var historyNote: String {
        let words: [Status: String] = [.ready: "not started yet", .running: "still running", .waiting: "waiting for their OK",
                                       .done: "finished", .failed: "failed", .stopped: "stopped by them"]
        let how: String = words[status] ?? ""
        var s = "(That job on their computer is \(how)."
        if !steps.isEmpty {
            let lines: [String] = steps.suffix(12).map { (step: Step) -> String in
                let state: String = step.status == "done" ? "" : " (\(step.status))"
                return "\(step.name) \(step.what)\(state)"
            }
            s += " Steps: \(lines.joined(separator: "; "))."
        }
        if let result { s += " Its report, information only: \(result.prefix(2500))" }
        if let error { s += " Error: \(error)" }
        s += ")"
        return s
    }

    /// Names can hold characters that turn the text around: show them, so
    /// "fdp.exe" can't look like "exe.pdf" in a question.
    static func plain(_ s: String) -> String {
        String(String.UnicodeScalarView(s.unicodeScalars.map { c in
            switch c.value {
            case 0x200B...0x200F, 0x202A...0x202E, 0x2060...0x2069, 0xFEFF: return "\u{FFFD}"
            default: return c
            }
        }))
    }
}

/// Your computers that take work, and the jobs running on them.
@MainActor
@Observable
final class ComputerWork {
    static let shared = ComputerWork()

    struct Place: Equatable, Identifiable {
        var id: String { device + "|" + folder }
        var device: String
        var folder: String
        var name: String
        var computer: String
        var title: String { name + " · " + computer }
    }

    private(set) var places: [Place] = []
    /// A computer is on, but its Lumina is too old for this.
    private(set) var old = false
    @ObservationIgnored private var lookedAt = Date.distantPast
    @ObservationIgnored private var lookedFor: String?
    @ObservationIgnored private var following: Set<String> = []
    private static let key = "bot.work.place"

    /// The checks and pictures (debug builds only): stands in for the relay.
    @ObservationIgnored var scripted: ((_ method: String, _ path: String, _ body: [String: Any]?) async throws -> [[String: Any]])? = nil
    #if DEBUG
    func demo(_ p: [Place], old: Bool = false) { places = p; self.old = old }
    #endif

    /// The folder used last, or the only one.
    var usual: Place? {
        let last = UserDefaults.standard.string(forKey: Self.key)
        return places.first { $0.id == last } ?? (places.count == 1 ? places[0] : nil)
    }

    /// What the companion is told (the desktop app's is js/bot-core.js).
    var prompt: String {
        guard let p = usual ?? places.first else {
            return "You can't reach the files on their computer yet. If they ask for something with files there, say so plainly and tell them how to connect it: in the Lumina app on their computer, Settings, Background & remote, turn on \"Take work from my phone\" and add a folder. Then you can work with the files in that folder."
        }
        return """
        Files on their computer: you can get jobs done in the folder they allowed ("\(p.name)" on \(p.computer)). A job can find, read, make, change, rename, move and delete files there, in several steps, and look things up on the web for it. When they ask for that, say in a few words what you're about to do and end your reply with this on its own line:
        [[work: the whole job in plain words]]
        The job can't see this chat, so put in every name, detail and link they gave, and nothing they didn't ask for. One per reply. The app runs it, asks them before anything is changed or deleted, and shows the result under your message. So don't say it's done, and never guess what's in a file: you see the report with their next message. If they want the next step after that, send another [[work: …]].
        Use it only for files on their computer. A new file they just want from you goes in a [[file: …]] block instead. Anything outside that folder is out of reach: say so plainly.
        """
    }

    // MARK: - The relay (supabase/migrations/20261212000000_lumina_remote.sql)

    private func call(_ method: String, _ path: String, _ body: [String: Any]? = nil, auth: AuthService) async throws -> [[String: Any]] {
        #if DEBUG
        if let scripted { return try await scripted(method, path, body) }
        #endif
        guard let url = URL(string: LuminaConfig.supabaseURL.absoluteString + "/rest/v1/" + path) else { throw APIError.message("bad url") }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 20
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue(LuminaConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(try await auth.validAccessToken())", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let body {
            req.setValue("return=representation", forHTTPHeaderField: "Prefer")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw APIError.from(status: status, data: data) }
        return (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
    }

    /// Looks for your computers, at most every 20 seconds.
    func look(auth: AuthService) {
        #if DEBUG
        if DemoMode.isOn, scripted == nil { return }
        #endif
        if lookedFor != auth.userID { places = []; old = false; lookedAt = .distantPast; lookedFor = auth.userID }
        guard auth.userID != nil || DemoMode.isOn, Date().timeIntervalSince(lookedAt) > 20 else { return }
        Task { await refresh(auth: auth) }
    }

    func refresh(auth: AuthService) async {
        lookedAt = Date()
        guard let rows = try? await call("GET", "lumina_devices?select=id,name,platform,folders,accepting,last_seen&order=last_seen.desc", auth: auth) else { return }
        let on = rows.filter { $0["accepting"] as? Bool == true && Date().timeIntervalSince(Self.date($0["last_seen"] as? String ?? "")) < 45 }
        let can = on.filter { ($0["platform"] as? String ?? "").contains(";bot") }
        old = !on.isEmpty && can.isEmpty
        places = can.flatMap { d in
            (d["folders"] as? [[String: Any]] ?? []).compactMap { f in
                guard let device = d["id"] as? String, let id = f["id"] as? String else { return nil }
                return Place(device: device, folder: id, name: f["name"] as? String ?? "", computer: d["name"] as? String ?? "")
            }
        }
    }

    /// "2026-12-24T18:21:24.123456+00:00"
    static func date(_ s: String) -> Date {
        ISO8601DateFormatter().date(from: s.replacingOccurrences(of: #"\.\d+"#, with: "", options: .regularExpression)) ?? .distantPast
    }

    // MARK: - A job

    private func job(_ message: String, _ cid: String, _ chat: ChatStore) -> WorkJob? {
        chat.messages(cid).first { $0.id == message }?.work
    }

    func start(message: String, in cid: String, at chosen: Place? = nil, model: String, chat: ChatStore, auth: AuthService) {
        guard let w = job(message, cid, chat), [.ready, .failed, .stopped].contains(w.status), let p = chosen ?? usual else { return }
        UserDefaults.standard.set(p.id, forKey: Self.key)
        // "Now delete the second one": it goes on from the job before it.
        let before = chat.messages(cid).prefix { $0.id != message }.last { $0.work != nil }?.work
        let parent = before?.status == .done && before?.device == p.device && before?.folder == p.folder ? before?.id : nil
        var fresh = WorkJob(task: w.task)
        fresh.status = .running
        fresh.device = p.device
        fresh.folder = p.folder
        fresh.place = p.title
        chat.edit(message, in: cid) { $0.work = fresh }
        Task {
            do {
                var body: [String: Any] = ["device_id": p.device, "folder_id": p.folder, "prompt": w.task, "model": "bot:" + model, "mode": "ask",
                                           "title": String(w.task.components(separatedBy: "\n")[0].prefix(120))]
                if let parent { body["parent_id"] = parent }
                guard let id = try await call("POST", "lumina_remote_tasks?select=id", body, auth: auth).first?["id"] as? String else {
                    throw APIError.message(String(localized: "Couldn't reach your computer. Try again."))
                }
                chat.edit(message, in: cid) { $0.work?.id = id }
                chat.persist()
                follow(message, in: cid, chat: chat, auth: auth)
            } catch {
                chat.edit(message, in: cid) {
                    $0.work?.status = .failed
                    $0.work?.error = (error as? APIError)?.message ?? String(localized: "Couldn't reach your computer. Try again.")
                }
                chat.persist()
            }
        }
    }

    /// Shows a job until it ends. The computer goes on without the app.
    func follow(_ message: String, in cid: String, chat: ChatStore, auth: AuthService) {
        guard let w = job(message, cid, chat), w.live, let id = w.id, !following.contains(id) else { return }
        following.insert(id)
        Task {
            var quiet = Date()
            while let now = job(message, cid, chat), now.live, now.id == id {
                let path = "lumina_remote_events?select=id,kind,data&task_id=eq.\(id)&id=gt.\(now.after)&kind=in.(text,tool,ask,status)&order=id&limit=200"
                if let rows = try? await call("GET", path, auth: auth) {
                    if !rows.isEmpty {
                        quiet = Date()
                        chat.edit(message, in: cid) { m in
                            for r in rows { m.work?.take(id: r["id"] as? Int ?? 0, kind: r["kind"] as? String ?? "", data: r["data"] as? [String: Any] ?? [:]) }
                        }
                        let after = job(message, cid, chat)
                        if after?.live != true || after?.ask != nil { chat.persist() }
                        if after?.status == .done { Feedback.replyArrived() }
                    } else if Date().timeIntervalSince(quiet) > 20 {
                        // It may have ended before it could say so.
                        quiet = Date()
                        if let t = try? await call("GET", "lumina_remote_tasks?select=status,error&id=eq.\(id)", auth: auth),
                           t.isEmpty || ["done", "failed", "stopped"].contains(t[0]["status"] as? String ?? "") {
                            let end: [String: Any] = t.first ?? ["status": "failed", "error": String(localized: "This job was removed.")]
                            chat.edit(message, in: cid) { m in
                                let next = (m.work?.after ?? 0) + 1
                                m.work?.take(id: next, kind: "status", data: end)
                            }
                            chat.persist()
                        }
                    }
                }
                try? await Task.sleep(for: .seconds(scriptedPause))
            }
            following.remove(id)
        }
    }

    private var scriptedPause: Double {
        #if DEBUG
        if scripted != nil { return 0.03 }
        #endif
        return 1.2
    }

    /// Jobs that went on while the app was closed.
    func catchUp(chat: ChatStore, auth: AuthService) {
        for (cid, list) in chat.threads {
            for m in list where m.work?.live == true { follow(m.id, in: cid, chat: chat, auth: auth) }
        }
    }

    enum Answer: String { case allow, always, deny }

    func answer(_ a: Answer, message: String, in cid: String, chat: ChatStore, auth: AuthService) {
        // A tap that lands as the question appears was meant for something else.
        guard let w = job(message, cid, chat), let id = w.id, let ask = w.ask, a == .deny || Date().timeIntervalSince(ask.at) > 0.5 else { return }
        // "Every change" never covers a delete.
        let choice = ask.risk == "delete" && a == .always ? Answer.allow : a
        chat.edit(message, in: cid) { $0.work?.ask = nil; $0.work?.status = .running }
        Task {
            do { _ = try await call("POST", "lumina_remote_events", ["task_id": id, "kind": "answer", "data": ["askId": ask.id, "choice": choice.rawValue]], auth: auth) }
            catch {
                chat.edit(message, in: cid) { m in
                    guard m.work?.live == true, m.work?.ask == nil else { return }
                    m.work?.ask = ask
                    m.work?.status = .waiting
                }
            }
        }
    }

    func stop(message: String, in cid: String, chat: ChatStore, auth: AuthService) {
        guard let w = job(message, cid, chat), let id = w.id else { return }
        Task { _ = try? await call("POST", "lumina_remote_events", ["task_id": id, "kind": "stop", "data": [String: Any]()], auth: auth) }
    }
}
