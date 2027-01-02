import Foundation
import UIKit

/// Replies that go on without the app, and messages that wait for a
/// connection (Shared/ServerReplies.swift is the server's side of it). They
/// use the chat's own queue: a waiting message is a `queued` one, and the
/// `replyId` on it keeps it from ever being answered twice.
extension ChatStore {
    /// What a reply needs when it's picked up again later; set by ReplyLifecycle.
    struct Live {
        let companions: CompanionStore
        let settings: BotSettings
        let todos: TodoStore
        let auth: AuthService
        let account: AccountState
    }

    // MARK: - One id per message

    /// Your last message gets the id its reply is known by. An older id in
    /// this chat is let go: one reply answers everything.
    func claim(_ list: inout [BotMessage], in cid: String, title: String, auth: AuthService) -> ReplyTicket? {
        guard let last = list.lastIndex(where: { $0.role == .user }) else { return nil }
        for i in list.indices where i != last && list[i].role == .user { release(&list[i], auth: auth) }
        let id = list[last].replyId ?? newID()
        list[last].replyId = id
        for i in list.indices { list[i].queued = nil }
        return ReplyTicket(id: id, conversation: cid, title: title, app: "bot")
    }

    private func release(_ m: inout BotMessage, auth: AuthService?) {
        guard let id = m.replyId else { return }
        m.replyId = nil
        if ServerReplies.supported, let auth { ServerReplies.stop(id, auth: auth) }   // in case it did arrive
    }

    /// The reply has ended: tell the server it was seen, or tell the person.
    func settle(_ replyID: String, _ r: ReplyResult, in cid: String, title: String, auth: AuthService) {
        guard var list = threads[cid], let id = list.first(where: { $0.id == replyID })?.replyId else { return }
        for i in list.indices where list[i].role == .user && list[i].replyId == id { list[i].replyId = nil }
        threads[cid] = list
        guard !r.cancelled else { return }
        BackgroundReplies.shared.cancel(id)
        if UIApplication.shared.applicationState == .active {
            ServerReplies.seen([id], auth: auth)
            if r.fromServer { ReplyNotes.askIfUseful() }
        } else {
            ReplyNotes.post(ReplyTicket(id: id, conversation: cid, title: title, app: "bot"), text: r.text, ok: r.error == nil)
        }
    }

    /// Who answers in this chat, and the to-do it's about: a companion's own
    /// chat, or a task's. nil: that companion or to-do is gone.
    private func owner(of cid: String, _ l: Live) -> (companion: Companion, about: TodoItem?)? {
        if let c = l.companions.all.first(where: { $0.id == cid }) { return (c, nil) }
        return l.todos.items.first { TaskTalk.thread($0.id) == cid }.map { (l.companions.active, $0) }
    }

    // MARK: - Waiting for a connection

    /// This chat has messages that go out when there's a connection.
    func isHeld(_ cid: String) -> Bool { heldMessage(cid) != nil }

    private func heldMessage(_ cid: String) -> BotMessage? {
        threads[cid]?.last(where: { $0.queued == true }).flatMap { $0.replyId == nil ? nil : $0 }
    }

    /// Everything you said since the last reply waits, under one id.
    func holdMessages(in cid: String) {
        guard var list = threads[cid] else { return }
        guard let last = list.lastIndex(where: { $0.role == .user }) else { return }
        for i in list.indices.reversed() {
            if list[i].between != nil { continue }      // a note from another task isn't an answer
            guard list[i].role == .user, list[i].checkIn == nil, list[i].call == nil else { break }
            if i != last { release(&list[i], auth: live?.auth) }
            list[i].queued = true
        }
        if list[last].queued == true { list[last].replyId = list[last].replyId ?? newID() }
        threads[cid] = list
        persist()
    }

    /// A reply that never got to the server: its bubble goes, your message waits.
    func hold(_ replyID: String, in cid: String) {
        endReply()
        threads[cid]?.removeAll { $0.id == replyID }
        holdMessages(in: cid)
    }

    /// Online, but Lumina can't be reached: try again by itself.
    func retryLater() {
        retryTask?.cancel()
        let wait = min(60, 5 * pow(2, Double(retries)))
        retries += 1
        retryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            if !Task.isCancelled { self?.sendWaiting() }
        }
    }

    /// "Don't send": the messages stay in the chat, unanswered.
    func letGo(_ cid: String) {
        guard var list = threads[cid], isHeld(cid) else { return }
        for i in list.indices where list[i].role == .user { release(&list[i], auth: live?.auth) }
        threads[cid] = list
        clearQueued(in: cid)
    }

    /// Sends what waited, oldest first, one chat at a time.
    func sendWaiting() {
        guard !generating, pause == nil, !locked, !demo, Connectivity.shared.isOnline, let l = live else { return }
        let waiting = threads.compactMap { cid, list in
            list.first { $0.queued == true }.map { (cid: cid, at: $0.createdAt) }
        }.sorted { $0.at < $1.at }
        for (cid, _) in waiting {
            if let group = l.companions.groups.first(where: { $0.id == cid }) {
                scheduleRound(group, members: l.companions.members(of: group), settings: l.settings, auth: l.auth, account: l.account)
            } else if let o = owner(of: cid, l) {
                scheduleReply(o.companion, settings: l.settings, todos: l.todos, auth: l.auth, account: l.account, task: o.about)
            } else {
                clearQueued(in: cid)   // whoever answers there is gone
            }
        }
        runNext()
    }

    // MARK: - The app comes and goes

    /// On start, when the app comes back, and when the connection returns.
    func resume(_ l: Live) {
        guard !demo else { return }
        live = l
        if locked { load() }
        l.todos.loadIfLocked()
        l.companions.loadIfLocked()
        guard !locked else { return }
        BackgroundReplies.shared.handedOver = false
        BackgroundReplies.shared.cancelAll()       // from here on the app does it itself
        ServerReplies.flushStops(auth: l.auth)
        retries = 0
        pickUp()
    }

    /// The next thing to do once nothing is being written: what was sent
    /// during the last reply, a reply left with the server, then what waits.
    func pickUp() {
        runNext()
        guard !generating, pause == nil, !locked, let l = live else { return }
        for (cid, list) in threads {
            guard let m = list.last(where: { $0.pending == "sent" }), let id = m.replyId else { continue }
            guard let o = owner(of: cid, l) else {
                threads[cid]?.removeAll { $0.id == m.id }
                continue
            }
            follow(id, for: m, in: cid, companion: o.companion, about: o.about, l)
            return
        }
        sendWaiting()
    }

    private func follow(_ id: String, for reply: BotMessage, in cid: String, companion: Companion, about: TodoItem?, _ l: Live) {
        let replyID = reply.id
        // The tasks it was told about, by the numbers it knows them by.
        let others = (reply.reach ?? []).enumerated().compactMap { i, id in
            l.todos.items.first { $0.id == id }.map {
                TaskRef(number: i + 1, id: id, title: $0.title, hasChat: TaskTalk.hasChat(id, self), line: "")
            }
        }
        generating = true
        ticket = ReplyTicket(id: id, conversation: cid, title: companion.name, app: "bot")
        task = Task { [weak self] in
            let row = await ServerReplies.follow(id, auth: l.auth) {
                self?.noteFile(in: $0.content ?? "")
                self?.noteJobs(in: $0.content ?? "", replyID, cid)
            }
            guard let self else { return }
            var r = row?.result() ?? ReplyResult()
            if row == nil {
                if Task.isCancelled {
                    r.cancelled = true
                } else if ServerReplies.supported {
                    self.hold(replyID, in: cid)       // it never got there
                    self.sendWaiting()
                    return
                } else {
                    r.error = APIError(status: 0, message: String(localized: "Lumina was closed before this reply finished. Try again."), code: "reply_failed")
                }
            }
            await self.complete(r, replyID, in: cid, companion: companion, about: about, others: others,
                                settings: l.settings, todos: l.todos, auth: l.auth, account: l.account)
        }
    }

    /// The app leaves the screen: iOS gives it a few seconds to finish, and
    /// keeps the rest of the waiting and sending for later. Called while the
    /// app is only inactive: what's started once it's in the background, iOS
    /// puts off for as long as it likes.
    func leave() {
        flush()
        guard !demo, !locked, !BackgroundReplies.shared.handedOver, let l = live else { return }
        skipPause()     // sent a moment ago: it goes out with the rest
        let current = ticket
        let held = threads.keys.filter { heldMessage($0) != nil && owner(of: $0, l) != nil }
        guard generating || !held.isEmpty else { return }
        BackgroundReplies.shared.handedOver = true

        let extra = ExtraTime()
        Task {
            if ServerReplies.supported {
                // Offline the old token has to do; if it runs out first, the message goes out at the next start.
                let fresh = Connectivity.shared.isOnline ? try? await l.auth.validAccessToken() : nil
                if let token = fresh ?? l.auth.session?.accessToken {
                    if let current { BackgroundReplies.shared.watch(current, token: token) }
                    for cid in held {
                        guard let id = heldMessage(cid)?.replyId, let o = owner(of: cid, l) else { continue }
                        BackgroundReplies.shared.send(ReplyTicket(id: id, conversation: cid, title: o.companion.name, app: "bot"),
                                                      body: requestBody(cid, o.companion, about: o.about, l), token: token)
                    }
                }
            }
            while generating, extra.isOn, BackgroundReplies.shared.handedOver { try? await Task.sleep(for: .seconds(0.5)) }
            extra.end()
        }
    }

    /// The same request startReply makes, for a message iOS sends for us.
    private func requestBody(_ cid: String, _ c: Companion, about: TodoItem?, _ l: Live) -> [String: Any] {
        var list = threads[cid] ?? []
        let said = list.filter { $0.queued == true }.map(\.raw).joined(separator: "\n")
        for i in list.indices { list[i].queued = nil }       // it's their turn now
        // No other tasks: nothing would be here to pass a note on.
        var body: [String: Any] = [
            "model": l.account.canUse(model: l.settings.model) ? l.settings.model : "lumina-flash",
            "messages": request(for: list, companion: c, settings: l.settings, todos: l.todos, about: about),
            "stream": true, "temperature": 0.7, "max_tokens": Self.maxTokens(for: list), "reasoning_effort": l.settings.effort.rawValue
        ]
        if Self.needsWebSearch(said) {
            body["web_search"] = true
            body["search_query"] = String(said.prefix(300))
            body["search_style"] = "chat"
        }
        if l.settings.useConnectors, l.account.canUse(space: "connectors"), Self.needsConnectors(said) { body["connectors"] = true }
        let memory: ChatMemory = about?.keepPrivate == true ? .read : .use
        if let m = memory.bodyValue { body["memory"] = m }
        body["jobs"] = Self.jobs(list)
        return body
    }
}
