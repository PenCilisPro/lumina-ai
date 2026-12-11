import Foundation
import Observation

/// One line in the Lumina Code terminal that isn't a message
/// ("Switched to Lumina Guard 1.0.").
struct SysLine: Identifiable, Equatable {
    let id = UUID()
    let text: String
    /// Shown after this many session messages.
    let after: Int
}

/// Lumina Code sessions (js/code.js): their own history, apart from chats,
/// kept on this device only (not synced, like the website).
@MainActor
@Observable
final class CodeStore {
    private(set) var sessions: [Conversation] = []
    /// The open session (may be new and not yet listed).
    private(set) var current: Conversation = CodeStore.blank()
    private(set) var generating = false
    private(set) var sysLines: [SysLine] = []
    private var task: Task<Void, Never>? = nil
    static let maxSessions = 100
    static let maxMessages = 60

    static let commands: [(cmd: String, args: String, desc: String)] = [
        ("/model", "[name]", "Switch model, or list them"),
        ("/clear", "", "Start a new session"),
        ("/help", "", "Show commands and shortcuts")
    ]

    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("code-sessions.json")
    }()

    init() {
        if let data = try? Data(contentsOf: fileURL),
           let saved = try? JSONDecoder().decode([Conversation].self, from: data) {
            sessions = saved
        }
        let active = UserDefaults.standard.string(forKey: "code.active") ?? ""
        if let s = sessions.first(where: { $0.id == active }) { current = s }
    }

    static func blank() -> Conversation { Conversation(id: "code-" + newID(), title: "New session") }

    var sorted: [Conversation] {
        sessions.sorted { a, b in
            if a.pinned != b.pinned { return a.pinned }
            return a.updatedAt > b.updatedAt
        }
    }

    var prompts: [String] { current.messages.filter { $0.role == .user }.map(\.content).filter { !$0.isEmpty } }

    // MARK: - Sessions

    func open(_ id: String) {
        guard let s = sessions.first(where: { $0.id == id }) else { return }
        stop()
        current = s
        sysLines = []
        persist()
    }

    func newSession() {
        stop()
        sysLines = []
        if !current.messages.isEmpty { current = Self.blank() }
        persist()
    }

    func rename(_ id: String, to title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        mutate(id) { $0.title = String(t.prefix(80)) }
    }

    func togglePin(_ id: String) { mutate(id) { $0.pinned.toggle() } }

    func delete(_ id: String) {
        if let s = sessions.first(where: { $0.id == id }) { AttachmentStore.remove(AttachmentStore.ids(in: s.messages)) }
        sessions.removeAll { $0.id == id }
        if current.id == id { stop(); current = Self.blank(); sysLines = [] }
        persist()
    }

    func deleteAll() {
        stop()
        for s in sessions { AttachmentStore.remove(AttachmentStore.ids(in: s.messages)) }
        sessions = []
        current = Self.blank()
        sysLines = []
        persist()
    }

    // MARK: - Sending

    func sys(_ text: String) { sysLines.append(SysLine(text: text, after: current.messages.count)) }

    /// A line starting with "/" is a command. Returns the new model key when /model switched it.
    func command(_ text: String, settings: AppSettings) {
        let parts = text.trimmingCharacters(in: .whitespaces).split(separator: " ", omittingEmptySubsequences: true)
        let cmd = parts.first.map { $0.lowercased() } ?? ""
        let arg = parts.dropFirst().joined(separator: " ")
        switch cmd {
        case "/clear":
            newSession()
            sys(String(localized: "Started a new session."))
        case "/help":
            let list = Self.commands.map { "\($0.cmd)\($0.args.isEmpty ? "" : " " + $0.args) — \($0.desc.lowercased())" }
            sys("Commands: " + list.joined(separator: " · ") + ". " + String(localized: "Switch models from the status bar below."))
        case "/model":
            if arg.isEmpty {
                let active = CodeModel.key(settings.codeModel)
                let all = CodeModel.all.map { "\($0.key) (\($0.name))" }.joined(separator: ", ")
                sys("Active: \(active.name). Available: \(all). Use /model <name>.")
            } else if let m = CodeModel.resolve(arg) {
                setModel(m.key, settings: settings)
            } else {
                sys("No model called “\(arg)”. Try: " + CodeModel.all.map(\.key).joined(separator: ", ") + ".")
            }
        default:
            sys("Unknown command \(cmd) — try /help")
        }
    }

    func setModel(_ key: String, settings: AppSettings) {
        guard !generating else { return }
        if key == settings.codeModel {
            sys("Already using \(CodeModel.key(key).name).")
            return
        }
        settings.codeModel = key
        sys("Switched to \(CodeModel.key(key).name).")
    }

    /// `skill` is the skill that's on (its instructions go first, as a
    /// system message, like js/code.js); `connectors` lets the server read
    /// from the user's connected apps.
    func send(_ text: String, attachments: [Attachment], settings: AppSettings,
              auth: AuthService, account: AccountState,
              skill: InstalledSkill? = nil, connectors: Bool = false) {
        guard !generating else { return }
        if text.hasPrefix("/") { command(text, settings: settings); return }
        current.messages.append(ChatMessage(role: .user, content: text, attachments: attachments))
        save()

        let model = CodeModel.key(settings.codeModel)
        let history = current.messages.filter {
            $0.error == nil && (!$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || $0.hasAttachments)
        }.suffix(LuminaConfig.contextMessages)
        var payload = AttachmentStore.buildMessages(Array(history))
        if let skill { payload.insert(["role": "system", "content": SkillStore.prompt(for: skill)], at: 0) }
        if let via = AttachmentStore.describeReaders(current.messages.last, payload: payload) { sys(via) }

        let reply = ChatMessage(role: .assistant, content: "")
        current.messages.append(reply)
        generating = true
        let sessionID = current.id
        let effort = settings.effort

        task = Task { [weak self] in
            guard let self else { return }
            let r = await ReplyRunner.run(messages: payload, model: model.id, effort: effort,
                                          connectors: connectors, auth: auth,
                                          onProgress: { p in
                self.update(reply.id, in: sessionID) { m in
                    m.content = p.text
                    m.reasoning = p.reasoning.isEmpty ? nil : p.reasoning
                }
            })
            self.update(reply.id, in: sessionID) { m in
                m.content = r.text
                m.reasoning = r.reasoning.isEmpty ? nil : r.reasoning
                m.thinkMs = r.thinkMs
                if r.cancelled {
                    m.stopped = true
                    if r.text.isEmpty && r.reasoning.isEmpty {
                        m.error = ReplyError(title: "Interrupted", detail: "stopped before any output.")
                    }
                } else if let e = r.error {
                    m.error = APIError.reply(e)
                } else if r.text.isEmpty {
                    m.error = r.upstreamError
                        ? ReplyError(title: "The backend reported an error mid-request.", detail: "The AI provider failed while streaming. Try again.")
                        : ReplyError(title: "Empty response", detail: "The model returned an empty response. Try again.")
                }
            }
            if r.error == nil && !r.cancelled { account.noteMessage(model.id) }
            self.generating = false
            self.task = nil
            self.save(sessionID)
        }
    }

    func stop() { task?.cancel() }

    /// "≈3% context"
    var contextPercent: Double? {
        let est = ContextEstimate(current.messages)
        return est.tokens > 0 ? est.percent : nil
    }

    // MARK: - Persistence

    private func update(_ messageID: String, in sessionID: String, _ change: (inout ChatMessage) -> Void) {
        if current.id == sessionID, let i = current.messages.firstIndex(where: { $0.id == messageID }) {
            change(&current.messages[i])
        } else if let s = sessions.firstIndex(where: { $0.id == sessionID }),
                  let i = sessions[s].messages.firstIndex(where: { $0.id == messageID }) {
            change(&sessions[s].messages[i])
        }
    }

    private func mutate(_ id: String, _ change: (inout Conversation) -> Void) {
        if let i = sessions.firstIndex(where: { $0.id == id }) { change(&sessions[i]) }
        if current.id == id { change(&current) }
        persist()
    }

    /// A session is only listed once it has a message, like a new chat.
    private func save(_ id: String? = nil) {
        if id == nil || id == current.id {
            guard !current.messages.isEmpty else { return }
            if current.messages.count > Self.maxMessages {
                current.messages = Array(current.messages.suffix(Self.maxMessages))
            }
            if current.title == "New session", let first = current.messages.first(where: { $0.role == .user }) {
                current.title = makeTitle(from: first.content, fallback: first.attachments?.first?.name ?? "New session")
            }
            current.updatedAt = Date().millis
            if let i = sessions.firstIndex(where: { $0.id == current.id }) { sessions[i] = current } else { sessions.append(current) }
        }
        if sessions.count > Self.maxSessions {
            let drop = sessions.filter { !$0.pinned && $0.id != current.id }
                .sorted { $0.updatedAt < $1.updatedAt }
                .prefix(sessions.count - Self.maxSessions)
            for s in drop { delete(s.id) }
        }
        persist()
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(sessions) {
            try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
        }
        UserDefaults.standard.set(current.id, forKey: "code.active")
    }
}

/// How much of the context window the next request would use
/// (js/context.js): ~4 characters a token, images 1 500 tokens.
struct ContextEstimate {
    let tokens: Int
    let window = LuminaConfig.contextWindow
    let sent: Int
    let dropped: Int

    init(_ messages: [ChatMessage]) {
        let usable = messages.filter { $0.error == nil && (!$0.content.isEmpty || $0.hasAttachments) }
        let sentMsgs = usable.suffix(LuminaConfig.contextMessages)
        var chars = 0, docChars = 0
        var imageSeen = false
        for m in sentMsgs.reversed() {
            chars += m.content.count
            for a in m.attachments ?? [] {
                if a.kind == .image {
                    if !imageSeen { chars += 1500 * 4 }
                } else {
                    let guess = a.kind == .pdf ? (a.pages ?? 1) * 2500 : (a.lines ?? 50) * 40
                    let take = max(0, min(guess, 60_000 - docChars))
                    docChars += take
                    chars += take
                }
            }
            if !m.images.isEmpty { imageSeen = true }
        }
        tokens = chars / 4 + (sentMsgs.isEmpty ? 0 : 700)
        sent = sentMsgs.count
        dropped = max(0, usable.count - LuminaConfig.contextMessages)
    }

    var percent: Double { min(100, (Double(tokens) / Double(window) * 1000).rounded() / 10) }

    /// "<1%", "12%"
    var percentText: String {
        if percent > 0 && percent < 1 { return "<1%" }
        return "\(Int(percent.rounded()))%"
    }

    static func fmt(_ n: Int) -> String {
        n >= 1000 ? "\(Int((Double(n) / 1000).rounded()))K" : "\(n)"
    }
}
