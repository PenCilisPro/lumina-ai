import Foundation
import Observation

/// Chat history (saved on this device as JSON, like the website keeps it
/// in the browser) and the one reply that can be streaming at a time.
@MainActor
@Observable
final class ConversationStore {
    private(set) var conversations: [Conversation] = []
    /// Conversation whose reply is streaming right now.
    private(set) var streamingID: UUID?
    /// Progress line shown while streaming ("Searching the web…").
    private(set) var statusText: String?
    private var streamTask: Task<Void, Never>?
    /// Identifies the current reply, so a cancelled one finishing late
    /// can't clear the state of the reply that replaced it.
    private var runID = UUID()

    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("conversations.json")
    }()

    init() { load() }

    var isStreaming: Bool { streamingID != nil }

    func conversation(_ id: UUID?) -> Conversation? {
        guard let id else { return nil }
        return conversations.first { $0.id == id }
    }

    // MARK: - Editing

    func delete(_ id: UUID) {
        if streamingID == id { stop() }
        conversations.removeAll { $0.id == id }
        save()
    }

    func rename(_ id: UUID, to title: String) {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, let i = index(of: id) else { return }
        conversations[i].title = t
        save()
    }

    /// Removes every chat from this device (sign out / account deletion).
    func eraseAll() {
        stop()
        conversations = []
        try? FileManager.default.removeItem(at: fileURL)
    }

    // MARK: - Sending

    /// Sends a message. Creates the conversation when `id` is nil and
    /// returns the id the message went into.
    @discardableResult
    func send(text: String, images: [Data], to id: UUID?, model: String, effort: Effort,
              webSearch: Bool, auth: AuthService) -> UUID {
        let convID: UUID
        if let id, index(of: id) != nil {
            convID = id
        } else {
            let fallback = images.isEmpty ? String(localized: "New chat") : String(localized: "Photo")
            let conv = Conversation(title: Self.makeTitle(from: text, fallback: fallback))
            conversations.insert(conv, at: 0)
            convID = conv.id
        }
        append(ChatMessage(role: .user, text: text, images: images), to: convID)
        startReply(in: convID, model: model, effort: effort, webSearch: webSearch, auth: auth)
        return convID
    }

    /// Drops a failed reply and asks again.
    func retry(in id: UUID, model: String, effort: Effort, webSearch: Bool, auth: AuthService) {
        guard !isStreaming, let i = index(of: id) else { return }
        while let last = conversations[i].messages.last, last.role == .assistant {
            conversations[i].messages.removeLast()
        }
        guard conversations[i].messages.last?.role == .user else { return }
        startReply(in: id, model: model, effort: effort, webSearch: webSearch, auth: auth)
    }

    func stop() {
        streamTask?.cancel()
        streamTask = nil
    }

    private func startReply(in convID: UUID, model: String, effort: Effort, webSearch: Bool, auth: AuthService) {
        stop()
        guard let i = index(of: convID) else { return }
        let history = LuminaAPI.payloadMessages(from: conversations[i].messages)
        let reply = ChatMessage(role: .assistant, text: "")
        append(reply, to: convID)
        streamingID = convID
        statusText = nil
        let run = UUID()
        runID = run

        streamTask = Task { [weak self] in
            var text = "", reasoning = ""
            var lastFlush = Date.distantPast
            do {
                let token = try await auth.validAccessToken()
                let stream = LuminaAPI.streamChat(messages: history, model: model, effort: effort,
                                                  webSearch: webSearch, token: token)
                for try await event in stream {
                    switch event {
                    case .text(let t): text += t
                    case .reasoning(let r): reasoning += r
                    case .status(let s): self?.statusText = ConversationStore.describe(status: s)
                    }
                    // Update the UI ~20 times a second instead of per token.
                    if Date().timeIntervalSince(lastFlush) > 0.05 {
                        lastFlush = Date()
                        self?.update(reply.id, in: convID, text: text, reasoning: reasoning)
                    }
                }
                self?.update(reply.id, in: convID, text: text, reasoning: reasoning)
                if text.isEmpty && !Task.isCancelled {
                    self?.update(reply.id, in: convID, text: String(localized: "The model returned an empty reply. Please try again."),
                                 reasoning: reasoning, isError: true)
                }
            } catch is CancellationError {
                self?.update(reply.id, in: convID, text: text, reasoning: reasoning)
            } catch let e as URLError where e.code == .cancelled {
                self?.update(reply.id, in: convID, text: text, reasoning: reasoning)
            } catch {
                if text.isEmpty {
                    self?.update(reply.id, in: convID, text: APIError.describe(error), reasoning: reasoning, isError: true)
                } else {
                    // Keep what arrived; note the cut-off.
                    self?.update(reply.id, in: convID, text: text + "\n\n_(Reply interrupted: \(APIError.describe(error)))_",
                                 reasoning: reasoning)
                }
            }
            self?.finishStreaming(convID, run: run)
        }
    }

    private func finishStreaming(_ convID: UUID, run: UUID) {
        if runID == run {
            streamingID = nil
            statusText = nil
            streamTask = nil
        }
        // A stopped reply with no text is just noise.
        if let i = index(of: convID), let last = conversations[i].messages.last,
           last.role == .assistant, last.text.isEmpty, !last.isError {
            conversations[i].messages.removeLast()
        }
        save()
    }

    // MARK: - Helpers

    private func index(of id: UUID) -> Int? {
        conversations.firstIndex { $0.id == id }
    }

    private func append(_ message: ChatMessage, to convID: UUID) {
        guard let i = index(of: convID) else { return }
        conversations[i].messages.append(message)
        conversations[i].updatedAt = Date()
        if i != 0 { conversations.insert(conversations.remove(at: i), at: 0) }
    }

    private func update(_ messageID: UUID, in convID: UUID, text: String, reasoning: String, isError: Bool = false) {
        guard let i = index(of: convID),
              let m = conversations[i].messages.firstIndex(where: { $0.id == messageID }) else { return }
        conversations[i].messages[m].text = text
        conversations[i].messages[m].reasoning = reasoning
        conversations[i].messages[m].isError = isError
    }

    private static func describe(status: String) -> String? {
        switch status {
        case "searching_web": return String(localized: "Searching the web…")
        case "search_done": return nil
        default: return nil
        }
    }

    private static func makeTitle(from text: String, fallback: String) -> String {
        let line = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty { return fallback }
        return trimmed.count > 40 ? String(trimmed.prefix(40)) + "…" : trimmed
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL),
              let saved = try? JSONDecoder().decode([Conversation].self, from: data) else { return }
        conversations = saved.sorted { $0.updatedAt > $1.updatedAt }
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(conversations) else { return }
        try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
    }
}
