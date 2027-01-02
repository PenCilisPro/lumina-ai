import Foundation

/// Milliseconds since 1970, the website's timestamps.
typealias Millis = Int64

extension Date {
    var millis: Millis { Millis((timeIntervalSince1970 * 1000).rounded()) }
    init(millis: Millis) { self.init(timeIntervalSince1970: Double(millis) / 1000) }
}

func newID() -> String { UUID().uuidString.lowercased() }

/// A file sent with a message, stored the way the website stores it
/// (js/attach.js): the record travels with the chat (and syncs); the
/// full photo or the file's text stays on this device (AttachmentStore).
struct Attachment: Codable, Identifiable, Equatable {
    enum Kind: String, Codable { case image, pdf, text }

    var id: String
    var kind: Kind
    var name: String
    /// Small JPEG data URL ("data:image/jpeg;base64,…"), or "".
    var thumb: String
    var w: Int? = nil
    var h: Int? = nil
    var pages: Int? = nil
    var lines: Int? = nil
    var truncated: Bool? = nil
    /// What its text takes of the context window (ContextWindow).
    var tokens: Int? = nil
    /// "PDF · 3 pages", "Text · 120 lines", "Image"
    var meta: String {
        switch kind {
        case .image:
            return String(localized: "Image")
        case .pdf:
            let n = pages ?? 1
            let p = n == 1 ? String(localized: "1 page") : String(localized: "\(n) pages")
            return "PDF · " + p + (truncated == true ? " · " + String(localized: "first part") : "")
        case .text:
            let n = lines ?? 0
            let l = n == 1 ? String(localized: "1 line") : String(localized: "\(n) lines")
            return String(localized: "File") + " · " + l + (truncated == true ? " · " + String(localized: "first part") : "")
        }
    }

    /// The meta line without the kind, as used in "Read menu.pdf (3 pages)".
    var detail: String {
        switch kind {
        case .image: return ""
        case .pdf:
            let n = pages ?? 1
            return (n == 1 ? "1 page" : "\(n) pages") + (truncated == true ? " · first part" : "")
        case .text:
            let n = lines ?? 0
            return (n == 1 ? "1 line" : "\(n) lines") + (truncated == true ? " · first part" : "")
        }
    }

    var thumbData: Data? {
        guard let comma = thumb.firstIndex(of: ","), thumb.hasPrefix("data:") else { return nil }
        return Data(base64Encoded: String(thumb[thumb.index(after: comma)...]))
    }
}

/// Error shown in a reply card: { title, detail } like the website.
struct ReplyError: Codable, Equatable {
    var title: String
    var detail: String
    /// "upgrade" shows a See plans button.
    var action: String? = nil
}

/// One message, in the website's format so chats sync between the app
/// and the website (js/storage.js / js/sync.js).
struct ChatMessage: Codable, Identifiable, Equatable {
    enum Role: String, Codable { case user, assistant, system }

    var id: String
    var role: Role
    var content: String
    var createdAt: Millis
    var reasoning: String? = nil
    var thinkMs: Int? = nil
    var error: ReplyError? = nil
    var stopped: Bool? = nil
    /// "Read 1 image with Lumina Vision · Read menu.pdf (3 pages)"
    var via: String? = nil
    var attachments: [Attachment]?
    /// Lumina saved something to memory from the message before this reply
    /// (the same field as js/chat.js, so it syncs with the website).
    var memoryUpdated: Bool? = nil
    /// /compact: this is the summary the model reads in place of everything
    /// above it, and the tokens before and after (js/chat.js).
    var compact: Bool? = nil
    var was: Int? = nil
    var now: Int? = nil
    /// The server's id for this reply, and "sent" or "queued" until it has
    /// its answer (js/chat.js): any device can fill it in.
    var replyId: String? = nil
    var pending: String? = nil
    /// The server gave up before the end.
    var cut: Bool? = nil
    /// What Lumina did for this reply: searches, commands, files made.
    var steps: [ActivityStep]? = nil
    /// Files and images made in this reply.
    var made: [MadeFile]? = nil

    /// On a "Keep going" of yours: the checklist, and what is left of it
    /// (Jobs.swift; the same field as js/chat.js).
    var jobs: JobsLeft? = nil

    /// Lumina Code's checklist, ticked by what ran (JobList).
    var plan: [JobStep]? = nil

    /// Said aloud while talking to Lumi: shown with a small voice icon
    /// before its first word (the same field as js/chat.js).
    var voice: Bool? = nil

    init(role: Role, content: String, attachments: [Attachment]? = nil) {
        id = newID()
        self.role = role
        self.content = content
        createdAt = Date().millis
        self.attachments = (attachments?.isEmpty ?? true) ? nil : attachments
    }

    // Lenient decoding: a chat written by the website may lack fields.
    enum CodingKeys: String, CodingKey {
        case id, role, content, createdAt, reasoning, thinkMs, error, stopped, via, attachments, memoryUpdated, compact, was, now, steps, made
        case replyId, pending, cut, voice, jobs, plan
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decode(String.self, forKey: .id)) ?? newID()
        role = (try? c.decode(Role.self, forKey: .role)) ?? .assistant
        content = (try? c.decode(String.self, forKey: .content)) ?? ""
        createdAt = (try? c.decode(Millis.self, forKey: .createdAt))
            ?? (try? c.decode(Double.self, forKey: .createdAt)).map { Millis($0) } ?? 0
        reasoning = try? c.decode(String.self, forKey: .reasoning)
        thinkMs = (try? c.decode(Int.self, forKey: .thinkMs)) ?? (try? c.decode(Double.self, forKey: .thinkMs)).map { Int($0) }
        error = try? c.decode(ReplyError.self, forKey: .error)
        stopped = try? c.decode(Bool.self, forKey: .stopped)
        via = try? c.decode(String.self, forKey: .via)
        attachments = try? c.decode([Attachment].self, forKey: .attachments)
        memoryUpdated = try? c.decode(Bool.self, forKey: .memoryUpdated)
        compact = try? c.decode(Bool.self, forKey: .compact)
        was = try? c.decode(Int.self, forKey: .was)
        now = try? c.decode(Int.self, forKey: .now)
        replyId = try? c.decode(String.self, forKey: .replyId)
        pending = try? c.decode(String.self, forKey: .pending)
        cut = try? c.decode(Bool.self, forKey: .cut)
        voice = try? c.decode(Bool.self, forKey: .voice)
        jobs = try? c.decode(JobsLeft.self, forKey: .jobs)
        plan = try? c.decode([JobStep].self, forKey: .plan)
        steps = try? c.decode([ActivityStep].self, forKey: .steps)
        made = try? c.decode([MadeFile].self, forKey: .made)
    }

    var text: String { content }
    var isError: Bool { error != nil }
    var images: [Attachment] { (attachments ?? []).filter { $0.kind == .image } }
    var files: [Attachment] { (attachments ?? []).filter { $0.kind != .image } }
    var hasAttachments: Bool { !(attachments ?? []).isEmpty }
}

struct Conversation: Codable, Identifiable, Equatable {
    var id: String
    var title: String
    var createdAt: Millis
    var updatedAt: Millis
    /// Model *name* ("Lumina Aurora 1.0"), or nil for the default.
    var model: String? = nil
    var pinned: Bool
    var messages: [ChatMessage]
    /// Chat project this chat belongs to (set on web/desktop). Kept so an
    /// edit on iPhone doesn't take the chat out of its project.
    var projectId: String? = nil

    init(id: String = newID(), title: String) {
        self.id = id
        self.title = title
        createdAt = Date().millis
        updatedAt = createdAt
        pinned = false
        messages = []
    }

    enum CodingKeys: String, CodingKey { case id, title, createdAt, updatedAt, model, pinned, messages, projectId }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = (try? c.decode(String.self, forKey: .title)) ?? "New Chat"
        createdAt = (try? c.decode(Millis.self, forKey: .createdAt)) ?? (try? c.decode(Double.self, forKey: .createdAt)).map { Millis($0) } ?? 0
        updatedAt = (try? c.decode(Millis.self, forKey: .updatedAt)) ?? (try? c.decode(Double.self, forKey: .updatedAt)).map { Millis($0) } ?? createdAt
        model = try? c.decode(String.self, forKey: .model)
        pinned = (try? c.decode(Bool.self, forKey: .pinned)) ?? false
        messages = (try? c.decode([ChatMessage].self, forKey: .messages)) ?? []
        projectId = try? c.decode(String.self, forKey: .projectId)
    }

    var updatedDate: Date { Date(millis: updatedAt) }
    var displayTitle: String {
        let t = title.trimmingCharacters(in: .whitespaces)
        return t.isEmpty || t == "New Chat" ? String(localized: "New chat") : t
    }
}

/// GET /api/usage
struct UsageInfo: Decodable {
    let plan: String
    let used: Double?
    let limit: Double?
    let local: Bool?
    let resetsAt: Double?
    let email: String?
    /// Model id: how many tokens it holds, as the server measured it.
    var windows: [String: Int]? = nil

    var planLabel: String { Plans.plan(plan).label }

    /// 0...1, or nil when usage isn't tracked.
    var fraction: Double? {
        guard let used, let limit, limit > 0 else { return nil }
        return min(1, used / limit)
    }
}

/// Builds a chat title from the first message (js/markdown.js titleFrom).
func makeTitle(from text: String, max: Int = 48, fallback: String) -> String {
    let line = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
    var t = line.replacingOccurrences(of: #"[#*_`>]+"#, with: "", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces)
    if t.isEmpty { return fallback }
    if t.count > max { t = String(t.prefix(max)).trimmingCharacters(in: .whitespaces) + "…" }
    return t
}
