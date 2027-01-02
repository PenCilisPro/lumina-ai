import Foundation
import Observation
import UIKit

/// Chat history in the website's format (js/storage.js), saved on this
/// device and mirrored to the account by SyncService, plus the one reply
/// that can be streaming at a time (js/chat.js).
@MainActor
@Observable
final class ConversationStore {
    private(set) var conversations: [Conversation] = []
    /// Conversation whose reply is streaming right now.
    private(set) var streamingID: String? = nil
    /// The reply message being streamed.
    private(set) var streamingMessageID: String? = nil
    /// "Searching the web…" while the reply hasn't started.
    private(set) var statusText: String? = nil
    /// The open stream is /compact writing its summary, not a reply.
    private(set) var compacting = false
    /// Why /compact did nothing, shown under the message box for a moment.
    var compactNote: String? = nil
    /// A command waiting for Allow (ChatAgent), shown under its row.
    private(set) var pendingCommand: ActivityStep? = nil
    private var commandWaiter: CheckedContinuation<Bool, Never>? = nil
    /// "Always allow" lasts for this chat, until the app closes.
    private var commandsAllowedIn: Set<String> = []
    private var streamTask: Task<Void, Never>? = nil
    private var runID = UUID()

    /// The chats are on the device but can't be read yet: iOS started the app
    /// while the phone is locked. Nothing is saved over them until they are.
    private(set) var locked = false
    /// Messages this device still has to send, or is waiting for (Outbox).
    @ObservationIgnored let outbox = Outbox()
    @ObservationIgnored var watcher: Task<Void, Never>? = nil
    @ObservationIgnored var retry: Task<Void, Never>? = nil
    @ObservationIgnored var retries = 0
    @ObservationIgnored weak var lastAuth: AuthService?
    @ObservationIgnored weak var lastAccount: AccountState?
    @ObservationIgnored weak var lastImages: ImagesStore?

    /// Called after every local change (SyncService pushes).
    @ObservationIgnored var onChange: (() -> Void)?

    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("conversations.v2.json")
    }()
    private static let deletesKey = "sync.deletes.v1"

    init() { load() }

    var isStreaming: Bool { streamingID != nil }

    /// Pinned first, then newest.
    var sorted: [Conversation] {
        conversations.sorted { a, b in
            if a.pinned != b.pinned { return a.pinned }
            return a.updatedAt > b.updatedAt
        }
    }

    func conversation(_ id: String?) -> Conversation? {
        guard let id else { return nil }
        return conversations.first { $0.id == id }
    }

    // MARK: - Editing

    func delete(_ id: String) {
        if streamingID == id { stop() }
        if let c = conversation(id) { AttachmentStore.remove(AttachmentStore.ids(in: c.messages)) }
        conversations.removeAll { $0.id == id }
        markDeleted([id])
        save()
    }

    func rename(_ id: String, to title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, let i = index(of: id) else { return }
        conversations[i].title = String(t.prefix(80))
        touch(i)
        save()
    }

    func togglePin(_ id: String) {
        guard let i = index(of: id) else { return }
        conversations[i].pinned.toggle()
        touch(i)
        save()
    }

    func setModel(_ name: String, for id: String?) {
        guard let id, let i = index(of: id) else { return }
        conversations[i].model = name
        save()
    }

    /// "Delete all conversations": removed here and, through sync, everywhere.
    func deleteAll() {
        stop()
        markDeleted(conversations.map(\.id))
        for c in conversations { AttachmentStore.remove(AttachmentStore.ids(in: c.messages)) }
        conversations = []
        save()
    }

    /// Forgets this device's copy only (another account signed in).
    func eraseLocal() {
        stop()
        conversations = []
        outbox.clear()
        BackgroundReplies.shared.cancelAll()
        UserDefaults.standard.removeObject(forKey: Self.deletesKey)
        try? FileManager.default.removeItem(at: fileURL)
    }

    // MARK: - Sending

    struct Options {
        var model: String          // model name
        var effort: Effort
        var webSearch: Bool
        var deepThink: Bool
        var systemPrompt: String
        /// Let the reply use the account's connectors (as the website's chat does).
        var connectors = false
        /// Tools the reply may use if the message asks for one (ChatAgent):
        /// files always, images and commands when the account has them.
        var tools = ChatAgent.Abilities()
        var images: ImagesStore? = nil
        /// Said on a call: a short answer, to be read aloud.
        var voice = false
        /// On a call, but typed: no voice icon on it.
        var typed = false
    }

    /// Sends a message. Creates the conversation when `id` is nil and
    /// returns the id the message went into.
    @discardableResult
    func send(text: String, attachments: [Attachment], to id: String?, options: Options, jobs: JobsLeft? = nil,
              auth: AuthService, account: AccountState) -> String {
        let convID: String
        if let id, index(of: id) != nil {
            convID = id
        } else {
            var conv = Conversation(title: "New Chat")
            conv.model = options.model
            conversations.insert(conv, at: 0)
            convID = conv.id
        }
        guard let i = index(of: convID) else { return convID }
        if conversations[i].messages.isEmpty || conversations[i].title == "New Chat" {
            let fallback = attachments.first?.name ?? String(localized: "New chat")
            conversations[i].title = makeTitle(from: text, fallback: fallback)
        }
        dropQueued(in: i, auth: auth)   // still waiting to go out: one reply answers both
        var mine = ChatMessage(role: .user, content: text, attachments: attachments)
        mine.voice = options.voice && !options.typed ? true : nil
        mine.jobs = jobs
        conversations[i].messages.append(mine)
        touch(i)
        save()
        startReply(in: convID, options: options, auth: auth, account: account)
        return convID
    }

    /// Whether this reply may begin with questions or a checklist, for the
    /// server (server/jobs.js): always asked, or what "Keep going" has left.
    static func jobs(_ messages: [ChatMessage]) -> Any {
        messages.last { $0.role == .user }?.jobs?.body ?? true
    }

    /// What was asked for: your last message, with the one before it when
    /// that only answers questions or says to keep going.
    private static func request(_ messages: [ChatMessage]) -> String {
        guard let last = messages.lastIndex(where: { $0.role == .user }) else { return "" }
        let before = messages[..<last]
        guard messages[last].jobs != nil || before.last.map({ $0.role == .assistant && Jobs.asked($0.content) }) == true else { return messages[last].content }
        return [before.last { $0.role == .user && $0.jobs == nil }?.content ?? "", messages[last].content].filter { !$0.isEmpty }.joined(separator: "\n")
    }

    /// Editing an earlier message replaces the conversation from there.
    func edit(_ messageID: String, in id: String, text: String, options: Options,
              auth: AuthService, account: AccountState) {
        guard !isStreaming, let i = index(of: id),
              let m = conversations[i].messages.firstIndex(where: { $0.id == messageID }) else { return }
        let original = conversations[i].messages[m]
        let dropped = Array(conversations[i].messages[m...])
        conversations[i].messages.removeSubrange(m...)
        let keep = Set((original.attachments ?? []).map(\.id))
        AttachmentStore.remove(AttachmentStore.ids(in: dropped).filter { !keep.contains($0) })
        guard !text.isEmpty || original.hasAttachments else { save(); return }
        conversations[i].messages.append(ChatMessage(role: .user, content: text, attachments: original.attachments))
        touch(i)
        save()
        startReply(in: id, options: options, auth: auth, account: account)
    }

    /// Drops this reply (and anything after it) and asks again.
    func regenerate(_ messageID: String?, in id: String, options: Options,
                    auth: AuthService, account: AccountState) {
        guard !isStreaming, let i = index(of: id) else { return }
        if let messageID, let m = conversations[i].messages.firstIndex(where: { $0.id == messageID }) {
            conversations[i].messages.removeSubrange(m...)
        } else {
            while let last = conversations[i].messages.last, last.role == .assistant {
                conversations[i].messages.removeLast()
            }
        }
        guard conversations[i].messages.last?.role == .user else { save(); return }
        startReply(in: id, options: options, auth: auth, account: account)
    }

    /// Allow or Not now on `pendingCommand`.
    func answerCommand(_ allow: Bool, always: Bool = false) {
        if allow, always, let id = streamingID { commandsAllowedIn.insert(id) }
        let w = commandWaiter
        commandWaiter = nil
        pendingCommand = nil
        w?.resume(returning: allow)
    }

    private func askCommand(_ step: ActivityStep, in convID: String, reply replyID: String) async -> Bool {
        // "Always in this chat" doesn't cover a reply that read the web: a
        // page could be what's asking for the command.
        let steps = index(of: convID).flatMap { i in conversations[i].messages.last { $0.id == replyID }?.steps } ?? []
        let readWeb = steps.contains { $0.kind == .search || $0.kind == .connector }
        if commandsAllowedIn.contains(convID), !readWeb { return true }
        return await withCheckedContinuation { cont in
            commandWaiter = cont
            pendingCommand = step
        }
    }

    func stop() {
        if let id = streamingMessageID, let reply = message(id)?.replyId, let auth = lastAuth {
            outbox.remove(reply)
            ServerReplies.stop(reply, auth: auth)
        }
        answerCommand(false)
        streamTask?.cancel()
        streamTask = nil
    }

    /// `again`: a reply that was waiting for a connection.
    func startReply(in convID: String, options: Options, auth: AuthService, account: AccountState, again: ChatMessage? = nil) {
        if isStreaming { stop() }
        lastAuth = auth
        lastAccount = account
        guard let i = index(of: convID) else { return }
        let modelID = LuminaModel.named(options.model).id
        // As much of the chat as the model holds; on a call only the last few.
        let fits = Self.fits(conversations[i].messages, options)
        let history = fits.sent
        var payload = AttachmentStore.buildMessages(fits.forModel, room: fits.docTokens)
        let lastUser = conversations[i].messages.last { $0.role == .user }
        // Files, images and commands, when the message asks for one. Not with
        // a photo in the chat (the vision model has no tools) or on a call.
        let wanted = Self.request(conversations[i].messages)
        let hasPhoto = payload.contains { ($0["content"] as? [[String: Any]]) != nil }
        let useTools = !options.voice && !hasPhoto
            && ChatAgent.wantsTools(wanted, after: history.last { $0.role == .assistant })
        var system = [options.systemPrompt]
        if useTools { system += [ChatAgent.prompt(options.tools), ChatAgent.earlier(history) ?? ""] }
        if options.voice { system.append(LumiCall.voicePrompt + SpeechEars.note) } else { system.append(SpeechEars.note(in: lastUser?.content ?? "").trimmingCharacters(in: .whitespaces)) }
        let prompt = system.filter { !$0.isEmpty }.joined(separator: "\n\n")
        if !prompt.isEmpty { payload.insert(["role": "system", "content": prompt], at: 0) }

        var reply = again ?? ChatMessage(role: .assistant, content: "")
        reply.via = AttachmentStore.describeReaders(lastUser, payload: payload)
        reply.voice = options.voice ? true : nil
        let jobs: Any? = options.voice ? nil : Self.jobs(conversations[i].messages)
        // The server finishes a reply without the app. Not one that needs the
        // app itself (files, images, commands) or a call: those run here, and
        // only wait for a connection.
        let online = Connectivity.shared.isOnline
        let runsHere = options.voice || (useTools && online)
        let ticket = runsHere ? nil : ReplyTicket(id: reply.replyId ?? newID(), conversation: convID, title: conversations[i].title)
        if runsHere, let old = reply.replyId { outbox.remove(old) }
        reply.replyId = ticket?.id
        reply.pending = ticket == nil ? nil : online ? "sent" : "queued"
        if let m = conversations[i].messages.firstIndex(where: { $0.id == reply.id }) {
            conversations[i].messages[m] = reply
        } else {
            conversations[i].messages.append(reply)
        }
        if let ticket {
            outbox.put(Outbox.Item(id: ticket.id, conversation: convID, message: reply.id, options: options, runsHere: useTools))
        }
        save()
        guard reply.pending != "queued" else { return }
        streamingID = convID
        streamingMessageID = reply.id
        statusText = nil
        let run = UUID()
        runID = run

        streamTask = Task { [weak self] in
            guard let self else { return }
            let onStatus: (String) -> Void = { s in
                switch s {
                case "connectors": self.statusText = String(localized: "Checking your connectors…")
                case "following": self.statusText = String(localized: "Lumina is still writing this. You can close the app.")
                default: self.statusText = nil
                }
            }
            // Searches and connectors become rows in the reply (Activity.swift).
            let onActivity: (String, [String: Any]) -> Void = { s, info in
                self.update(reply.id, in: convID) { m in
                    var steps = m.steps ?? []
                    steps.follow(s, info, at: m.content.count)
                    m.steps = steps.isEmpty ? nil : steps
                }
            }
            let onProgress: (ReplyResult) -> Void = { p in
                if !p.text.isEmpty { self.statusText = nil }
                self.update(reply.id, in: convID) { m in
                    m.content = p.text
                    m.reasoning = p.reasoning.isEmpty ? nil : p.reasoning
                }
            }
            let r: ReplyResult
            if useTools {
                r = await ChatAgent.run(
                    messages: payload, model: modelID, effort: options.effort,
                    webSearch: options.webSearch, deepThink: options.deepThink,
                    said: wanted, past: history.flatMap { $0.made ?? [] },
                    can: options.tools, jobs: jobs, auth: auth,
                    hooks: ChatAgent.Hooks(
                        step: { step in
                            self.update(reply.id, in: convID) { m in
                                var steps = m.steps ?? []
                                if let i = steps.firstIndex(where: { $0.id == step.id }) { steps[i] = step } else { steps.append(step) }
                                m.steps = steps
                            }
                        },
                        made: { file in self.update(reply.id, in: convID) { $0.made = ($0.made ?? []) + [file] } },
                        approve: { step in await self.askCommand(step, in: convID, reply: reply.id) },
                        image: { prompt, aspect in
                            try await options.images?.generate(prompt: prompt, aspect: aspect, style: .none, auth: auth)
                        }),
                    onStatus: onStatus, onActivity: onActivity, onProgress: onProgress)
            } else if let ticket {
                r = await ReplyRunner.runOwned(
                    ticket, messages: payload, model: modelID, effort: options.effort,
                    webSearch: options.webSearch, deepThink: options.deepThink, connectors: options.connectors,
                    memory: .use, jobs: jobs, auth: auth,
                    onStatus: onStatus, onActivity: onActivity, onProgress: onProgress)
            } else {
                r = await ReplyRunner.run(
                    messages: payload, model: modelID, effort: options.effort,
                    webSearch: options.webSearch, deepThink: options.deepThink, connectors: options.connectors,
                    memory: .use, jobs: jobs, auth: auth,
                    onStatus: onStatus, onActivity: onActivity, onProgress: onProgress)
            }
            if r.waiting { self.wait(reply.id, in: convID, run: run); return }
            if let ticket { self.outbox.remove(ticket.id) }
            self.update(reply.id, in: convID) { m in
                m.pending = nil
                if r.cut { m.cut = true }
                m.steps?.end(r.error == nil && !r.cancelled ? .done : .failed)
                m.content = r.text
                m.reasoning = r.reasoning.isEmpty ? nil : r.reasoning
                m.thinkMs = r.thinkMs
                if r.memoryUpdated { m.memoryUpdated = true }
                if r.cancelled {
                    m.stopped = true
                    if r.text.isEmpty && m.steps == nil {
                        m.error = ReplyError(title: String(localized: "Generation stopped"),
                                             detail: String(localized: "You stopped this response before any text was generated."))
                    }
                } else if let e = r.error {
                    if r.text.isEmpty {
                        m.error = APIError.reply(e)
                    } else {
                        if Jobs.stepsIn(m.content) != nil { m.cut = true }     // the step it was on isn't done
                        m.content += "\n\n_(" + String(localized: "Reply interrupted") + ": " + APIError.describe(e) + ")_"
                    }
                } else if r.text.isEmpty && (m.made ?? []).isEmpty {
                    m.error = r.upstreamError
                        ? ReplyError(title: String(localized: "The backend reported an error mid-request."),
                                     detail: String(localized: "The AI provider failed while streaming. Try again — you can also regenerate this response."))
                        : ReplyError(title: String(localized: "Empty response"),
                                     detail: String(localized: "The model returned an empty response. Try again or switch models."))
                }
            }
            if r.error == nil && !r.cancelled { account.noteMessage(modelID) }
            self.finish(convID, run: run, fromServer: r.fromServer)
            if let ticket, !r.cancelled { self.ended(ticket, text: r.text, ok: r.error == nil, leftOnServer: r.fromServer, auth: auth) }
            self.flushQueue()
        }
    }

    private func finish(_ convID: String, run: UUID, fromServer: Bool = false) {
        endStream(run)
        if let i = index(of: convID) { if fromServer { settle(i) } else { touch(i) } }
        save()
    }

    private func endStream(_ run: UUID) {
        guard runID == run else { return }
        streamingID = nil
        streamingMessageID = nil
        statusText = nil
        compacting = false
        streamTask = nil
    }

    // MARK: - /compact

    /// What a message sent now would carry.
    static func fits(_ messages: [ChatMessage], _ options: Options) -> ContextEstimate {
        ContextEstimate(messages, model: LuminaModel.named(options.model).id, system: ContextWindow.tokens(options.systemPrompt),
                        connectors: options.connectors && !options.voice ? 1 : 0, cap: options.voice ? ContextWindow.callMessages : nil)
    }

    /// The older messages stay on screen; from here on the model reads a
    /// summary in their place (js/chat.js compactChat).
    func compact(_ id: String?, focus: String = "", options: Options, auth: AuthService, account: AccountState) {
        guard !isStreaming else { return }
        guard let id, let i = index(of: id) else { compactNote = String(localized: "Nothing to compact yet."); return }
        let fits = Self.fits(conversations[i].messages, options), was = fits.shortens
        guard was >= ContextWindow.compactFrom else { compactNote = String(localized: "Nothing to compact yet."); return }
        compactNote = nil
        let modelID = LuminaModel.named(options.model).id
        var payload = AttachmentStore.buildMessages(fits.forModel, room: fits.docTokens)
        if !options.systemPrompt.isEmpty { payload.insert(["role": "system", "content": options.systemPrompt], at: 0) }
        streamingID = id
        streamingMessageID = nil
        statusText = nil
        compacting = true
        let run = UUID()
        runID = run
        streamTask = Task { [weak self] in
            let r = await ContextWindow.summary(of: payload, focus: focus, model: modelID, auth: auth)
            guard let self else { return }
            if let e = r.error {
                self.compactNote = String(localized: "Couldn't compact this chat.") + " " + APIError.describe(e)
            } else if !r.cancelled, let i = self.index(of: id) {
                self.conversations[i].messages.append(ContextEstimate.mark(r.text, was: was, model: modelID))
                account.noteMessage(modelID)
                self.finish(id, run: run)
            }
            self.endStream(run)
            await account.refresh(auth: auth)
        }
    }

    /// No connection: the message stays here and goes out later.
    private func wait(_ messageID: String, in convID: String, run: UUID) {
        endStream(run)
        update(messageID, in: convID) { m in
            m.pending = "queued"
            m.content = ""
            m.reasoning = nil
            m.steps = nil
        }
        save()
        retryLater()
    }

    // MARK: - Scheduled task results

    /// "Continue in chat": the run becomes an ordinary chat (js/tasks.js).
    func openTaskRun(id runID: String, title: String, prompt: String, model: String, output: String, at: Date) -> String {
        let id = "task-" + runID
        if index(of: id) != nil { return id }
        var conv = Conversation(id: id, title: title)
        conv.createdAt = at.millis
        conv.model = LuminaModel.all.first { $0.id == model }?.name
        var q = ChatMessage(role: .user, content: prompt)
        q.createdAt = at.millis
        conv.messages = [q, ChatMessage(role: .assistant, content: output)]
        conv.updatedAt = Date().millis
        conversations.insert(conv, at: 0)
        save()
        return id
    }

    // MARK: - Sync (SyncService)

    var pendingDeletes: [String: Millis] {
        (UserDefaults.standard.dictionary(forKey: Self.deletesKey) as? [String: NSNumber])?
            .mapValues { $0.int64Value } ?? [:]
    }

    func clearDelete(_ id: String, at: Millis) {
        var q = pendingDeletes
        if q[id] == at { q.removeValue(forKey: id) }
        writeDeletes(q)
    }

    func dropPendingDelete(_ id: String) {
        var q = pendingDeletes
        q.removeValue(forKey: id)
        writeDeletes(q)
    }

    /// A newer copy from the account replaces this device's.
    func applyRemote(_ conv: Conversation) {
        if conv.id == streamingID { return }
        if let i = index(of: conv.id) { conversations[i] = conv } else { conversations.append(conv) }
        persist()
    }

    func removeRemote(_ id: String) {
        if streamingID == id { stop() }
        if let c = conversation(id) { AttachmentStore.remove(AttachmentStore.ids(in: c.messages)) }
        conversations.removeAll { $0.id == id }
        persist()
    }

    // MARK: - Helpers

    func index(of id: String) -> Int? { conversations.firstIndex { $0.id == id } }

    private func touch(_ i: Int) { conversations[i].updatedAt = Date().millis }

    /// A reply read from the server: the smallest step forward, so a change
    /// made on another device since then is newer and wins.
    func settle(_ i: Int) { conversations[i].updatedAt += 1 }

    func message(_ id: String) -> ChatMessage? {
        for c in conversations { if let m = c.messages.last(where: { $0.id == id }) { return m } }
        return nil
    }

    func removeMessages(in i: Int, where drop: (ChatMessage) -> Bool) {
        conversations[i].messages.removeAll(where: drop)
    }

    func update(_ messageID: String, in convID: String, _ change: (inout ChatMessage) -> Void) {
        guard let i = index(of: convID),
              let m = conversations[i].messages.firstIndex(where: { $0.id == messageID }) else { return }
        change(&conversations[i].messages[m])
    }

    private func markDeleted(_ ids: [String]) {
        guard !ids.isEmpty else { return }
        var q = pendingDeletes
        let now = Date().millis
        for id in ids { q[id] = now }
        writeDeletes(q)
    }

    private func writeDeletes(_ q: [String: Millis]) {
        UserDefaults.standard.set(q.mapValues { NSNumber(value: $0) }, forKey: Self.deletesKey)
    }

    func load() {
        if DemoMode.isOn {
            conversations = DemoMode.conversations
            if DemoMode.streamsReply, let last = conversation(DemoMode.chatID)?.messages.last {
                streamingID = DemoMode.chatID
                streamingMessageID = last.id
                pendingCommand = last.steps?.last { $0.state == .waiting }
            }
            return
        }
        let file = try? Data(contentsOf: fileURL)
        locked = file == nil && FileManager.default.fileExists(atPath: fileURL.path)
        if locked { return }
        if let data = file,
           let saved = try? JSONDecoder().decode([Conversation].self, from: data) {
            conversations = saved
            return
        }
        conversations = LegacyMigration.migrate()
        if !conversations.isEmpty { persist() }
    }

    private func persist() {
        if DemoMode.isOn || locked { return }
        guard let data = try? JSONEncoder().encode(conversations) else { return }
        try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
    }

    func save() {
        persist()
        onChange?()
    }
}

/// Chats saved by the first versions of the app (UUID ids, photos inline)
/// are moved into the website's format once.
private enum LegacyMigration {
    struct OldMessage: Decodable {
        let id: UUID
        let role: String
        let text: String
        let reasoning: String?
        let images: [Data]?
        let isError: Bool?
    }
    struct OldConversation: Decodable {
        let id: UUID
        let title: String
        let messages: [OldMessage]
        let updatedAt: Date
    }

    static func migrate() -> [Conversation] {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = dir.appendingPathComponent("conversations.json")
        guard let data = try? Data(contentsOf: url),
              let old = try? JSONDecoder().decode([OldConversation].self, from: data) else { return [] }
        let out = old.map { o -> Conversation in
            var c = Conversation(id: o.id.uuidString.lowercased(), title: o.title)
            c.updatedAt = o.updatedAt.millis
            c.createdAt = c.updatedAt
            c.messages = o.messages.compactMap { m -> ChatMessage? in
                if m.isError == true { return nil }
                var atts: [Attachment] = []
                for img in m.images ?? [] {
                    if let a = try? AttachmentStore.image(from: img) { atts.append(a) }
                }
                var n = ChatMessage(role: m.role == "user" ? .user : .assistant, content: m.text, attachments: atts)
                n.id = m.id.uuidString.lowercased()
                n.createdAt = c.updatedAt
                if let r = m.reasoning, !r.isEmpty { n.reasoning = r }
                return n
            }
            return c
        }
        try? FileManager.default.removeItem(at: url)
        return out
    }
}
