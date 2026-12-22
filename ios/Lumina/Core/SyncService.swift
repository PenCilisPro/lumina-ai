import Foundation
import Observation

/// Chats saved to the account and synced with the website (js/sync.js):
/// the same Supabase table (lumina_conversations), the same rules.
/// - Pull on start, when the app comes back, and every 45 s while open.
/// - Push shortly after a change, and when the app goes to the background.
/// - Newest edit wins (updatedAt, ms); deletes travel as markers.
/// - Another account signing in clears the previous one's chats from
///   this device (they stay in that account).
@MainActor
@Observable
final class SyncService {
    private(set) var isOn = false
    private var disabled = false
    private var uid = ""
    private var pushTask: Task<Void, Never>? = nil
    private var pullLoop: Task<Void, Never>? = nil
    private var busy = false

    private let d = UserDefaults.standard
    private var owner: String? {
        get { d.string(forKey: "sync.owner") }
        set { d.set(newValue, forKey: "sync.owner") }
    }
    private var cursor: String? {
        get { d.string(forKey: "sync.cursor") }
        set { d.set(newValue, forKey: "sync.cursor") }
    }
    private var pushed: [String: Millis] {
        get { (d.dictionary(forKey: "sync.pushed") as? [String: NSNumber])?.mapValues { $0.int64Value } ?? [:] }
        set { d.set(newValue.mapValues { NSNumber(value: $0) }, forKey: "sync.pushed") }
    }

    @ObservationIgnored private weak var store: ConversationStore?
    @ObservationIgnored private weak var auth: AuthService?

    func start(store: ConversationStore, auth: AuthService) async {
        guard let id = auth.userID else { return }
        self.store = store
        self.auth = auth
        if isOn && uid == id { await sync(); return }
        uid = id
        if let o = owner, o != id {
            store.eraseLocal()
            cursor = nil
            pushed = [:]
        }
        owner = id
        isOn = true
        store.onChange = { [weak self] in self?.schedulePush() }
        await sync()
        pullLoop?.cancel()
        pullLoop = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(45))
                await self?.sync()
            }
        }
    }

    func stop() {
        pullLoop?.cancel()
        pushTask?.cancel()
        isOn = false
        uid = ""
        store?.onChange = nil
    }

    /// Pull, then push what changed here.
    func sync() async {
        guard isOn, !disabled, !busy, store?.locked == false else { return }
        busy = true
        defer { busy = false }
        do {
            try await pull()
            try await push()
        } catch {
            handle(error)
        }
    }

    func schedulePush() {
        guard isOn, !disabled else { return }
        pushTask?.cancel()
        pushTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled, let self else { return }
            if self.busy { self.schedulePush(); return }
            self.busy = true
            defer { self.busy = false }
            do { try await self.push() } catch { self.handle(error) }
        }
    }

    /// Going to the background: send everything now.
    func flush() {
        guard isOn, !disabled else { return }
        pushTask?.cancel()
        Task { [weak self] in
            guard let self else { return }
            do { try await self.push() } catch { self.handle(error) }
        }
    }

    // MARK: - REST

    private struct Missing: Error {}

    private func rest(_ method: String, _ query: String, body: Any? = nil, prefer: String? = nil) async throws -> Data {
        guard let auth else { throw CancellationError() }
        let token = try await auth.validAccessToken()
        guard let url = URL(string: LuminaConfig.supabaseURL.absoluteString + "/rest/v1/lumina_conversations" + query) else {
            throw APIError.message("bad url")
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue(LuminaConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let prefer { req.setValue(prefer, forHTTPHeaderField: "Prefer") }
        if let body { req.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if !(200..<300).contains(status) {
            let text = String(data: data, encoding: .utf8) ?? ""
            if status == 404 || text.contains("42P01") || text.contains("PGRST205") || text.contains("does not exist") {
                throw Missing()
            }
            throw APIError.from(status: status, data: data)
        }
        return data
    }

    private func handle(_ error: Error) {
        if error is Missing {
            disabled = true   // table not created yet: stay on this device quietly
        }
    }

    // MARK: - Pull

    private func pull() async throws {
        guard let store else { return }
        var since: String? = cursor.flatMap { c in
            Self.iso(c).map { Self.isoString($0.addingTimeInterval(-5)) }
        }
        var op = "gte"
        var marks = pushed
        var hold: String? = nil   // passed over because its reply is being written: read again next time
        for _ in 0..<50 {
            var q = "?select=id,data,updated_at,deleted,synced_at&user_id=eq.\(uid)&order=synced_at.asc&limit=200"
            if let since, let enc = since.addingPercentEncoding(withAllowedCharacters: .alphanumerics) {
                q += "&synced_at=\(op).\(enc)"
            }
            let data = try await rest("GET", q)
            let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
            for row in rows {
                guard let id = row["id"] as? String else { continue }
                if id == store.streamingID { hold = hold ?? row["synced_at"] as? String; continue }
                let remoteAt = (row["updated_at"] as? NSNumber)?.int64Value
                    ?? Int64((row["updated_at"] as? String) ?? "") ?? 0
                let local = store.conversation(id)
                let localAt = local?.updatedAt ?? 0
                let pendingDelete = store.pendingDeletes[id]
                if (row["deleted"] as? Bool) == true {
                    if local != nil && localAt <= remoteAt { store.removeRemote(id) }
                    marks.removeValue(forKey: id)
                } else if let p = pendingDelete, p >= remoteAt {
                    // deleted here after the last edit anywhere: the delete wins
                } else if let obj = row["data"], !(obj is NSNull), local == nil || localAt < remoteAt {
                    if pendingDelete != nil { store.dropPendingDelete(id) }
                    guard var dict = obj as? [String: Any] else { continue }
                    dict["id"] = id
                    dict["updatedAt"] = NSNumber(value: remoteAt)
                    if let json = try? JSONSerialization.data(withJSONObject: dict),
                       let conv = try? JSONDecoder().decode(Conversation.self, from: json) {
                        store.applyRemote(conv)
                        marks[id] = remoteAt
                    }
                } else if local != nil && localAt == remoteAt {
                    marks[id] = remoteAt
                }
            }
            if let last = rows.last?["synced_at"] as? String { cursor = last }
            if rows.count < 200 { break }
            since = cursor
            op = "gt"
        }
        if let hold { cursor = hold }
        pushed = marks
    }

    // MARK: - Push

    private func push() async throws {
        guard let store else { return }
        var rows: [[String: Any]] = []
        let marks = pushed
        let encoder = JSONEncoder()
        for c in store.conversations where (marks[c.id] ?? -1) < c.updatedAt {
            guard let data = try? encoder.encode(c),
                  var dict = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { continue }
            dict.removeValue(forKey: "updatedAt")
            if data.count > 2_500_000 { continue }   // too large to sync: stays on this device
            rows.append(["user_id": uid, "id": c.id, "data": dict, "updated_at": NSNumber(value: c.updatedAt), "deleted": false])
        }
        for (id, at) in store.pendingDeletes {
            rows.append(["user_id": uid, "id": id, "data": NSNull(), "updated_at": NSNumber(value: at), "deleted": true])
        }
        guard !rows.isEmpty else { return }
        var i = 0
        while i < rows.count {
            let batch = Array(rows[i..<min(i + 20, rows.count)])
            _ = try await rest("POST", "?on_conflict=user_id,id", body: batch, prefer: "resolution=merge-duplicates,return=minimal")
            var m = pushed
            for r in batch {
                guard let id = r["id"] as? String, let at = (r["updated_at"] as? NSNumber)?.int64Value else { continue }
                if (r["deleted"] as? Bool) == true {
                    m.removeValue(forKey: id)
                    store.clearDelete(id, at: at)
                } else {
                    m[id] = at
                }
            }
            pushed = m
            i += 20
        }
    }

    // MARK: - Dates

    private static func iso(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        if let d = f.date(from: s) { return d }
        // Postgres "2026-12-02 10:00:00.123456+00"
        let p = DateFormatter()
        p.locale = Locale(identifier: "en_US_POSIX")
        p.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSSSSSXXXXX"
        return p.date(from: s)
    }

    private static func isoString(_ d: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: d)
    }
}
