import Foundation
import UIKit

/// Messages this device has sent and still waits for, or couldn't send yet
/// (js/replies.js `box`). Kept on the device, so they survive closing the
/// app; the reply id stops a message from ever being answered twice.
@MainActor
final class Outbox {
    struct Item: Codable {
        var id: String
        var conversation: String
        var message: String
        var at = Date()
        var model: String
        var effort: String
        var webSearch: Bool
        var deepThink: Bool
        var connectors: Bool
        var systemPrompt: String
        /// Needs the app itself: it may make a file or an image, or run a command.
        var runsHere: Bool?

        init(id: String, conversation: String, message: String, options o: ConversationStore.Options, runsHere: Bool = false) {
            self.id = id
            self.conversation = conversation
            self.message = message
            model = o.model
            effort = o.effort.rawValue
            webSearch = o.webSearch
            deepThink = o.deepThink
            connectors = o.connectors
            systemPrompt = o.systemPrompt
            self.runsHere = runsHere
        }

        var options: ConversationStore.Options {
            var o = ConversationStore.Options(model: model, effort: Effort(rawValue: effort) ?? .medium,
                                              webSearch: webSearch, deepThink: deepThink, systemPrompt: systemPrompt)
            o.connectors = connectors
            return o
        }
    }

    private(set) var items: [String: Item] = [:]
    private let file = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("outbox.json")

    init() { reload() }

    func reload() {
        guard let data = try? Data(contentsOf: file),
              let saved = try? JSONDecoder().decode([String: Item].self, from: data) else { return }
        items = saved
    }
    func put(_ item: Item) { items[item.id] = item; save() }
    func remove(_ id: String) { if items.removeValue(forKey: id) != nil { save() } }
    func clear() { items = [:]; save() }

    private func save() {
        if DemoMode.isOn { return }
        guard let data = try? JSONEncoder().encode(items) else { return }
        try? data.write(to: file, options: [.atomic, .completeFileProtection])
    }
}

/// What ConversationStore does with replies that aren't streaming here.
extension ConversationStore {
    private static let giveUp: Millis = 15 * 60 * 1000

    /// Waiting on this device for a connection (not on another one).
    func isWaitingHere(_ m: ChatMessage) -> Bool {
        m.pending == "queued" && (DemoMode.isOn || m.replyId.map { outbox.items[$0] != nil } == true)
    }

    private var pendingMessages: [(conversation: String, message: ChatMessage)] {
        conversations.flatMap { c in
            c.messages.filter { $0.pending != nil && $0.replyId != nil && $0.id != streamingMessageID }.map { (c.id, $0) }
        }
    }

    /// On start, when the app comes back, and when the connection returns.
    func resume(auth: AuthService, account: AccountState, images: ImagesStore) {
        guard !DemoMode.isOn else { return }
        lastAuth = auth
        lastAccount = account
        lastImages = images
        if locked { load(); outbox.reload() }
        guard !locked else { return }
        BackgroundReplies.shared.handedOver = false
        BackgroundReplies.shared.cancelAll()       // from here on the app does it itself
        ServerReplies.flushStops(auth: auth)
        let known = Set(conversations.flatMap { $0.messages.compactMap(\.replyId) })
        for id in outbox.items.keys where !known.contains(id) { outbox.remove(id) }
        retries = 0
        watch(auth: auth)
        flushQueue()
    }

    /// Reads replies that were left with the server until they have ended.
    private func watch(auth: AuthService) {
        watcher?.cancel()
        watcher = Task { [weak self] in
            var first = true
            while !Task.isCancelled {
                guard let self else { return }
                let waiting = self.pendingMessages.filter { $0.message.pending == "sent" || self.outbox.items[$0.message.replyId ?? ""] == nil }
                if waiting.isEmpty { return }
                if let rows = try? await ServerReplies.rows(waiting.compactMap(\.message.replyId), auth: auth), !Task.isCancelled {
                    if first && waiting.contains(where: { self.outbox.items[$0.message.replyId ?? ""] != nil }) { ReplyNotes.askIfUseful() }
                    first = false
                    for (conv, m) in waiting { self.take(rows[m.replyId!], for: m, in: conv, auth: auth) }
                }
                try? await Task.sleep(for: .seconds(2.5))
            }
        }
    }

    private func take(_ row: ServerReply?, for m: ChatMessage, in convID: String, auth: AuthService) {
        guard let i = index(of: convID), let id = m.replyId, message(m.id)?.pending != nil else { return }
        guard let row else {
            let mine = outbox.items[id] != nil
            if mine && ServerReplies.supported {
                update(m.id, in: convID) { $0.pending = "queued" }       // it never got there
                save()
                flushQueue()
            } else if mine || Date().millis - m.createdAt > Self.giveUp && m.pending == "sent" {
                outbox.remove(id)
                update(m.id, in: convID) {
                    $0.pending = nil
                    $0.error = ReplyError(title: String(localized: "This reply was interrupted"),
                                          detail: String(localized: "Lumina was closed before it finished. Try again."))
                }
                settle(i)
                save()
            }
            return
        }
        let r = row.result()
        update(m.id, in: convID) { n in
            if r.text.count > n.content.count || row.ended { n.content = r.text }
            if !r.reasoning.isEmpty { n.reasoning = r.reasoning }
            guard row.ended else { return }
            n.pending = nil
            n.error = nil
            n.steps?.end(row.status == "done" ? .done : .failed)
            if r.memoryUpdated { n.memoryUpdated = true }
            if r.cut { n.cut = true }
            if r.cancelled { n.stopped = true }
            if r.cancelled && r.text.isEmpty {
                n.error = ReplyError(title: String(localized: "Generation stopped"),
                                     detail: String(localized: "You stopped this response before any text was generated."))
            } else if let e = r.error {
                n.error = ReplyError(title: String(localized: "Lumina couldn't finish this reply"), detail: APIError.describe(e))
            }
        }
        guard row.ended else { return }
        outbox.remove(id)
        settle(i)
        save()
        ServerReplies.seen([id], auth: auth)
    }

    /// Sends what was written offline, oldest first, one at a time.
    func flushQueue() {
        guard !isStreaming, !locked, Connectivity.shared.isOnline, let auth = lastAuth, let account = lastAccount else { return }
        let next = pendingMessages.filter { isWaitingHere($0.message) }.min { $0.message.createdAt < $1.message.createdAt }
        guard let next, let item = outbox.items[next.message.replyId!] else { return }
        var options = item.options
        options.tools = .of(account)
        options.images = lastImages
        startReply(in: next.conversation, options: options, auth: auth, account: account, again: next.message)
    }

    /// Online, but Lumina can't be reached: try again by itself.
    func retryLater() {
        guard Connectivity.shared.isOnline else { return }        // onBack does it
        retry?.cancel()
        let wait = min(60, 5 * pow(2, Double(retries)))
        retries += 1
        retry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            if !Task.isCancelled { self?.flushQueue() }
        }
    }

    /// Another message, or "Don't send": forget the waiting one.
    func dropQueued(in i: Int, auth: AuthService) {
        let gone = conversations[i].messages.filter { isWaitingHere($0) }.compactMap(\.replyId)
        guard !gone.isEmpty else { return }
        removeMessages(in: i) { m in m.replyId.map(gone.contains) == true && m.pending == "queued" }
        for id in gone {
            outbox.remove(id)
            if ServerReplies.supported { ServerReplies.stop(id, auth: auth) }   // in case it did arrive
        }
    }

    func cancelQueued(_ messageID: String, auth: AuthService) {
        guard let i = conversations.firstIndex(where: { $0.messages.contains { $0.id == messageID } }) else { return }
        dropQueued(in: i, auth: auth)
        settle(i)
        save()
    }

    /// Stop for a reply that goes on on the server.
    func stopPending(_ messageID: String, auth: AuthService) {
        guard let m = message(messageID), let id = m.replyId else { return }
        ServerReplies.stop(id, auth: auth)
    }

    /// A streamed reply ended while the app was open or just left.
    func ended(_ t: ReplyTicket, text: String, ok: Bool, leftOnServer: Bool, auth: AuthService) {
        BackgroundReplies.shared.cancel(t.id)
        guard UIApplication.shared.applicationState == .active else { ReplyNotes.post(t, text: text, ok: ok); return }
        ServerReplies.seen([t.id], auth: auth)
        if leftOnServer { ReplyNotes.askIfUseful() }
    }

    /// The app leaves the screen: iOS gives it a few seconds to finish, and
    /// keeps the rest of the waiting and sending for later. Called while the
    /// app is only inactive: what's started once it's in the background, iOS
    /// puts off for as long as it likes.
    func leave(auth: AuthService) {
        guard !DemoMode.isOn, !locked, !BackgroundReplies.shared.handedOver else { return }
        var waiting = pendingMessages.filter { $0.message.pending == "sent" }
        if let c = streamingID, let id = streamingMessageID, let m = message(id), m.pending == "sent", m.replyId != nil { waiting.append((c, m)) }
        let queued = pendingMessages.compactMap { p in p.message.replyId.flatMap { isWaitingHere(p.message) ? outbox.items[$0] : nil } }
            .filter { $0.runsHere != true }
        guard isStreaming || !waiting.isEmpty || !queued.isEmpty else { return }
        BackgroundReplies.shared.handedOver = true

        let extra = ExtraTime()
        Task {
            if ServerReplies.supported {
                // Offline the old token has to do; if it runs out first, the message goes out at the next start.
                let fresh = Connectivity.shared.isOnline ? try? await auth.validAccessToken() : nil
                if let token = fresh ?? auth.session?.accessToken {
                    for (conv, m) in waiting {
                        BackgroundReplies.shared.watch(ReplyTicket(id: m.replyId!, conversation: conv, title: conversation(conv)?.title ?? ""), token: token)
                    }
                    for item in queued {
                        guard let c = conversation(item.conversation) else { continue }
                        BackgroundReplies.shared.send(ReplyTicket(id: item.id, conversation: c.id, title: c.title),
                                                      body: requestBody(item, in: c), token: token)
                    }
                }
            }
            while isStreaming, extra.isOn, BackgroundReplies.shared.handedOver { try? await Task.sleep(for: .seconds(0.5)) }
            extra.end()
        }
    }

    /// The same request startReply makes, for a message iOS sends for us.
    private func requestBody(_ item: Outbox.Item, in c: Conversation) -> [String: Any] {
        let upTo = c.messages.prefix { $0.id != item.message }
        let history = upTo.filter {
            $0.error == nil && (!$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || $0.hasAttachments)
        }.suffix(LuminaConfig.contextMessages)
        var messages = AttachmentStore.buildMessages(Array(history))
        if !item.systemPrompt.isEmpty { messages.insert(["role": "system", "content": item.systemPrompt], at: 0) }
        var body: [String: Any] = [
            "model": LuminaModel.named(item.model).id, "messages": messages, "stream": true, "temperature": 0.7,
            "max_tokens": LuminaConfig.maxTokens, "reasoning_effort": item.effort
        ]
        if item.webSearch { body["web_search"] = true }
        if item.deepThink { body["deep_think"] = true }
        if item.connectors { body["connectors"] = true }
        if let m = ChatMemory.use.bodyValue { body["memory"] = m }
        return body
    }
}
