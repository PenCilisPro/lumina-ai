import Foundation
import Observation

/// One line in a companion chat.
struct BotMessage: Codable, Identifiable, Equatable {
    enum Role: String, Codable { case user, assistant }

    var id: String = newID()
    var role: Role
    /// What the screen shows (markers removed).
    var text: String
    /// What the model wrote, markers included, sent back as history so the
    /// companion remembers what it changed.
    var raw: String
    var createdAt: Date = Date()
    /// "morning" / "evening" for a check-in the app asked for; shown as a
    /// small caption, not a bubble.
    var checkIn: String? = nil
    /// "Added: Call the dentist · Today 18:00"
    var notes: [String]? = nil
    var error: ReplyError? = nil
    /// Photos and files sent with a message you wrote.
    var attachments: [Attachment]? = nil
    /// Calendar events, reminders, alarms and timers the companion
    /// proposed; each waits for a tap on Add.
    var proposals: [DeviceProposal]? = nil
    /// An emoji you reacted with (long-press or double-tap the message).
    var reaction: String? = nil
    /// On your own message: an emoji a companion reacted with, and who.
    var botReaction: String? = nil
    var botReactor: String? = nil
    /// The message you were replying to when you sent this one.
    var replyTo: Quote? = nil
    /// You reported this reply to Lumina.
    var reported: Bool? = nil
    /// In a group chat: the companion who wrote this reply.
    var speaker: String? = nil
    /// Said on a call (the call's id in CallLog). The chat shows these as one
    /// "Call" row that opens the transcript.
    var call: String? = nil

    /// A short copy of the message being replied to.
    struct Quote: Codable, Equatable {
        var id: String
        var role: Role
        var text: String
        /// Who wrote it, in a group chat.
        var name: String? = nil
    }

    var hasAttachments: Bool { !(attachments ?? []).isEmpty }

    /// What the model reads: a reply carries the message it answers, so
    /// "this one" and "what you said" make sense.
    var forModel: String {
        guard let q = replyTo else { return raw }
        let who = q.role == .user ? "my earlier message" : (q.name.map { "\($0)'s message" } ?? "your earlier message")
        return "(Replying to \(who): \"\(q.text)\")\n\(raw)"
    }

    init(role: Role, text: String, raw: String, createdAt: Date = Date(), checkIn: String? = nil,
         notes: [String]? = nil, attachments: [Attachment]? = nil, proposals: [DeviceProposal]? = nil,
         reaction: String? = nil, replyTo: Quote? = nil, speaker: String? = nil, call: String? = nil) {
        self.speaker = speaker
        self.call = call
        self.reaction = reaction
        self.replyTo = replyTo
        self.proposals = (proposals?.isEmpty ?? true) ? nil : proposals
        self.attachments = (attachments?.isEmpty ?? true) ? nil : attachments
        self.role = role
        self.text = text
        self.raw = raw
        self.createdAt = createdAt
        self.checkIn = checkIn
        self.notes = notes
    }
}

/// The conversation with each companion, and sending to /api/chat.
@MainActor
@Observable
final class ChatStore {
    private(set) var threads: [String: [BotMessage]] = [:]
    private(set) var generating = false
    /// True from the first streamed word until the reply ends.
    private(set) var talking = false
    /// When the last reply finished, for the avatar's happy face.
    private(set) var finishedAt: Date? = nil
    private var task: Task<Void, Never>? = nil
    /// The phone's Calendar, Reminders and alarms; set by RootView.
    var device: DeviceStore? = nil

    static let historyCap = 30
    static let storeCap = 300

    private let demo = DemoMode.isOn
    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("companion-chats.json")
    }()

    init() {
        if demo {
            threads["lumi"] = DemoMode.screen == "home" ? [] :
                (DemoMode.screen == "device" ? DemoMode.deviceMessages() : DemoMode.messages())
            threads["demo-group"] = DemoMode.groupMessages()
        } else if let data = try? Data(contentsOf: fileURL),
                  let saved = try? JSONDecoder().decode([String: [BotMessage]].self, from: data) {
            threads = saved
        }
    }

    func messages(_ companionID: String) -> [BotMessage] { threads[companionID] ?? [] }

    func clear(_ companionID: String) {
        stop()
        if !demo { AttachmentStore.remove((threads[companionID] ?? []).flatMap { ($0.attachments ?? []).map(\.id) }) }
        threads[companionID] = []
        CallLog.shared.clear(thread: companionID)
        persist()
    }

    func clearAll() {
        stop()
        if !demo { AttachmentStore.removeAll() }
        threads = [:]
        CallLog.shared.clearAll()
        persist()
    }

    func stop() { task?.cancel() }

    /// A check-in: the app asks the companion for a brief, and the chat
    /// shows "Morning check-in" instead of the request.
    func checkIn(_ kind: String, companion: Companion, settings: BotSettings, todos: TodoStore,
                 auth: AuthService, account: AccountState) {
        let ask: String
        if kind == "evening" {
            ask = "(Evening check-in) Ask how my day went in one line, say what I finished today and what's still open, and offer to move anything unfinished to tomorrow. Keep it short."
        } else {
            ask = "(Morning check-in) Say morning and give me a quick read of today from my list: anything overdue, what's due today, and the one thing to start with. Keep it to a line or two. If my list is empty, just say so casually; don't invent tasks or add any."
        }
        send(ask, checkIn: kind, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
    }

    func send(_ text: String, checkIn: String? = nil, attachments: [Attachment] = [], voice: Bool = false,
              language: String? = nil, callID: String? = nil, replyTo: BotMessage.Quote? = nil, companion: Companion,
              settings: BotSettings, todos: TodoStore, auth: AuthService, account: AccountState) {
        guard !generating else { return }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || !attachments.isEmpty else { return }
        let cid = companion.id
        let shown = checkIn == nil ? trimmed : (checkIn == "evening" ? String(localized: "Evening check-in") : String(localized: "Morning check-in"))
        var list = threads[cid] ?? []
        list.append(BotMessage(role: .user, text: shown, raw: trimmed, checkIn: checkIn, attachments: attachments,
                               replyTo: replyTo, call: callID))
        if list.count > Self.storeCap { list = Array(list.suffix(Self.storeCap)) }

        // History: everything that went well, newest last.
        // Photos go as images (the server switches to its vision model) and
        // files as text, built the same way as the main app.
        let history = list.filter { $0.error == nil && (!$0.raw.isEmpty || $0.hasAttachments) }.suffix(Self.historyCap)
        let asChat = history.map { m in
            ChatMessage(role: m.role == .user ? .user : .assistant, content: m.forModel, attachments: m.attachments)
        }
        var system = Self.systemPrompt(companion, todos: todos, device: device,
                                       canReact: !voice && Self.canReact(in: list))
        if let skill = BotSkill.key(settings.skill) {
            system += "\n\nSkill for this chat (\(skill.label)): \(skill.prompt) Keep your own name, personality and texting voice while you use it; use structure like steps or lists only when the content needs it, and keep using the to-do markers above."
        }
        if voice {
            system += "\n\nYou're on a voice call right now: the user is talking to you and your reply is read aloud by the phone. Answer in one to three short spoken sentences, written as normal sentences with punctuation on a single line, with no line breaks. No emoji, lists, markdown or links. \(Natural.spoken) Don't use the react marker on a call. The to-do markers still work and aren't read aloud. If you propose a calendar event, reminder, alarm or timer, say they can tap Add under your message in the chat."
            system += Self.spokenLanguageNote(language)
        }
        var payload: [[String: Any]] = [["role": "system", "content": system]]
        payload.append(contentsOf: AttachmentStore.buildMessages(Array(asChat)))

        let reply = BotMessage(role: .assistant, text: "", raw: "", call: callID)
        list.append(reply)
        threads[cid] = list
        generating = true
        talking = false
        persist()

        // A saved model the plan no longer includes (Comet on Free) falls
        // back to Flash, which every plan has, and the setting follows.
        if !account.canUse(model: settings.model) { settings.model = "lumina-flash" }
        let model = settings.model
        let name = companion.name
        // Connectors: the server runs a tool loop over the user's connected
        // apps. It skips them for photos (the vision model has no tools).
        let useConnectors = settings.useConnectors && account.canUse(space: "connectors")
        task = Task { [weak self] in
            guard let self else { return }
            let r = await ReplyRunner.run(messages: payload, model: model, effort: .low,
                                          connectors: useConnectors, auth: auth,
                                          onProgress: { p in
                                              if !p.text.isEmpty { self.talking = true }
                                              self.edit(reply.id, in: cid) {
                                                  let t = ActionParser.visible(p.text)
                                                  $0.text = voice ? Self.joinLines(t) : t
                                              }
                                          })
            let parsed = ActionParser.parse(r.text)
            var notes: [String] = []
            var proposals: [DeviceProposal] = []
            if r.error == nil && !r.cancelled {
                notes = self.apply(parsed.actions, todos: todos)
                proposals = parsed.actions.compactMap { if case let .propose(p) = $0 { return p } else { return nil } }
                    .prefix(6).map { $0 }
            }
            let shown = Natural.tidy(parsed.text, dashes: settings.skill == nil)
            if r.error == nil && !r.cancelled && !voice, let emoji = parsed.actions.compactMap({ a -> String? in
                if case let .react(e) = a { return e } else { return nil }
            }).first {
                self.botReact(emoji, by: companion.id, in: cid)
            }
            self.edit(reply.id, in: cid) { m in
                m.raw = Natural.tidy(r.text, dashes: settings.skill == nil)
                m.text = voice ? Self.joinLines(shown) : shown
                if !notes.isEmpty { m.notes = notes }
                if !proposals.isEmpty { m.proposals = proposals }
                if r.cancelled {
                    if parsed.text.isEmpty { m.error = ReplyError(title: String(localized: "Stopped"), detail: String(localized: "You stopped \(name) mid-reply.")) }
                } else if let e = r.error {
                    m.error = APIError.reply(e)
                } else if parsed.text.isEmpty && notes.isEmpty && proposals.isEmpty {
                    m.error = ReplyError(title: String(localized: "No reply"), detail: String(localized: "\(name) went quiet. Try sending that again."))
                }
            }
            if r.error == nil && !r.cancelled {
                account.noteMessage(model)
                self.finishedAt = Date()
                if !voice { Feedback.replyArrived() }
            }
            self.generating = false
            self.talking = false
            self.task = nil
            self.persist()
            // The server is the source of truth (it may also have refunded a
            // failed reply, or the main app may have spent some): read it back.
            await account.refresh(auth: auth)
        }
    }

    /// Resend the last request after an error.
    func retry(companion: Companion, settings: BotSettings, todos: TodoStore, auth: AuthService, account: AccountState) {
        guard !generating, var list = threads[companion.id], let last = list.last, last.error != nil else { return }
        list.removeLast()
        guard let ask = list.last, ask.role == .user else { return }
        list.removeLast()
        threads[companion.id] = list
        send(ask.raw, checkIn: ask.checkIn, attachments: ask.attachments ?? [], replyTo: ask.replyTo, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
    }

    private func apply(_ actions: [ActionParser.Action], todos: TodoStore) -> [String] {
        var notes: [String] = []
        for a in actions.prefix(8) {
            switch a {
            case let .add(title, due, allDay):
                let item = todos.add(title: title, due: due, allDay: allDay, remind: due != nil, byCompanion: true)
                notes.append(String(localized: "Added: ") + item.title + (item.dueText.map { " · " + $0 } ?? ""))
            case let .done(title):
                if let item = todos.complete(matching: title) {
                    notes.append(String(localized: "Done: ") + item.title)
                }
            case .propose, .react:
                continue
            }
        }
        return notes
    }

    /// Add or Not now on a proposal. Only Add touches the phone.
    func resolve(_ proposalID: String, message: String, companion cid: String, accept: Bool) {
        guard let device, let m = threads[cid]?.first(where: { $0.id == message }),
              let p = m.proposals?.first(where: { $0.id == proposalID }), p.status == .pending || p.status == .failed else { return }
        func set(_ q: DeviceProposal) {
            edit(message, in: cid) { msg in
                guard let i = msg.proposals?.firstIndex(where: { $0.id == proposalID }) else { return }
                msg.proposals?[i] = q
            }
            persist()
        }
        guard accept else {
            var q = p
            q.status = .declined
            set(q)
            return
        }
        var busy = p
        busy.status = .working
        set(busy)
        Task { set(await device.perform(p)) }
    }

    // MARK: - Group chats

    /// Send to a group: every companion in it answers once, in order, each
    /// seeing what the ones before said, then the round ends and they wait
    /// for you. One message costs one reply per companion (2 to 4), each
    /// counted like a normal message. A failed or stopped reply ends the
    /// round. Group replies don't change your list or your phone.
    func sendGroup(_ text: String, attachments: [Attachment] = [], group: BotGroup, members: [Companion], replyTo: BotMessage.Quote? = nil,
                   voice: Bool = false, language: String? = nil, callID: String? = nil,
                   settings: BotSettings, auth: AuthService, account: AccountState) {
        guard !generating else { return }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || !attachments.isEmpty, members.count >= 2 else { return }
        var list = threads[group.id] ?? []
        list.append(BotMessage(role: .user, text: trimmed, raw: trimmed, attachments: attachments.isEmpty ? nil : attachments,
                               replyTo: replyTo, call: callID))
        if list.count > Self.storeCap { list = Array(list.suffix(Self.storeCap)) }
        threads[group.id] = list
        runRound(group: group, members: members, voice: voice, language: language,
                 settings: settings, auth: auth, account: account)
    }

    /// After a failed group reply: drop it and let the rest of the round answer.
    func retryGroup(group: BotGroup, members: [Companion], settings: BotSettings, auth: AuthService, account: AccountState) {
        guard !generating, var list = threads[group.id], let last = list.last, last.error != nil else { return }
        list.removeLast()
        threads[group.id] = list
        runRound(group: group, members: members, settings: settings, auth: auth, account: account)
    }

    private func runRound(group: BotGroup, members: [Companion], voice: Bool = false, language: String? = nil,
                          settings: BotSettings, auth: AuthService, account: AccountState) {
        let gid = group.id
        // Who still has to answer the last thing you said.
        let list = threads[gid] ?? []
        let lastUser = list.lastIndex(where: { $0.role == .user }) ?? -1
        let answered = Set(list.suffix(from: lastUser + 1).compactMap { $0.speaker })
        var queue = members.filter { !answered.contains($0.id) }
        let callID = lastUser >= 0 ? list[lastUser].call : nil
        // @Name: only the companions you tagged answer, in the order you tagged them.
        let tagged = lastUser >= 0 ? Self.mentions(in: list[lastUser].text, members: members) : []
        if !tagged.isEmpty {
            queue = tagged.filter { !answered.contains($0.id) }
        } else if lastUser >= 0 {
            // Someone you named goes first.
            let said = list[lastUser].text.lowercased()
            if let i = queue.firstIndex(where: { said.contains($0.name.lowercased()) }), i > 0 {
                queue.insert(queue.remove(at: i), at: 0)
            }
        }
        guard !queue.isEmpty else { return }
        if !account.canUse(model: settings.model) { settings.model = "lumina-flash" }
        let model = settings.model
        let you = auth.displayName
        generating = true
        talking = false
        persist()
        task = Task { [weak self] in
            guard let self else { return }
            for c in queue {
                let reply = BotMessage(role: .assistant, text: "", raw: "", speaker: c.id, call: callID)
                var now = self.threads[gid] ?? []
                now.append(reply)
                self.threads[gid] = now
                self.talking = false
                let payload = Self.groupPayload(for: c, members: members, group: group, you: you,
                                                history: now.dropLast().filter { $0.error == nil && (!$0.raw.isEmpty || $0.hasAttachments) },
                                                voice: voice, language: language,
                                                tagged: tagged.contains { $0.id == c.id },
                                                canReact: !voice && Self.canReact(in: now.dropLast()))
                let r = await ReplyRunner.run(messages: payload, model: model, effort: .low, auth: auth,
                                              onProgress: { p in
                                                  if !p.text.isEmpty { self.talking = true }
                                                  self.edit(reply.id, in: gid) {
                                                      let t = Self.groupVisible(p.text, name: c.name)
                                                      $0.text = voice ? Self.joinLines(t) : t
                                                  }
                                              })
                let visible = Natural.tidy(Self.groupVisible(r.text, name: c.name))
                let shown = voice ? Self.joinLines(visible) : visible
                if r.error == nil && !r.cancelled && !voice, let emoji = ActionParser.parse(r.text).actions.compactMap({ a -> String? in
                    if case let .react(e) = a { return e } else { return nil }
                }).first {
                    self.botReact(emoji, by: c.id, in: gid)
                }
                var stop = false
                self.edit(reply.id, in: gid) { m in
                    m.raw = shown
                    m.text = shown
                    if r.cancelled {
                        stop = true
                        if shown.isEmpty { m.error = ReplyError(title: String(localized: "Stopped"), detail: String(localized: "You stopped \(c.name) mid-reply.")) }
                    } else if let e = r.error {
                        stop = true
                        m.error = APIError.reply(e)
                    } else if shown.isEmpty {
                        stop = true
                        m.error = ReplyError(title: String(localized: "No reply"), detail: String(localized: "\(c.name) went quiet. Tap Try again."))
                    }
                }
                if r.error == nil && !r.cancelled { account.noteMessage(model) }
                self.persist()
                if stop || Task.isCancelled { break }
            }
            self.finishedAt = Date()
            if !voice { Feedback.replyArrived() }
            self.generating = false
            self.talking = false
            self.task = nil
            self.persist()
            await account.refresh(auth: auth)
        }
    }

    /// The companions tagged with @Name in a message, in the order tagged.
    /// Names match whole, ignoring case, so "@nova" tags Nova and "@Nov" doesn't.
    static func mentions(in text: String, members: [Companion]) -> [Companion] {
        var found: [(Int, Companion)] = []
        let lower = text.lowercased()
        for m in members {
            let tag = "@" + m.name.lowercased()
            var from = lower.startIndex
            while let r = lower.range(of: tag, range: from..<lower.endIndex) {
                let after = r.upperBound
                let whole = after == lower.endIndex || !(lower[after].isLetter || lower[after].isNumber)
                if whole {
                    found.append((lower.distance(from: lower.startIndex, to: r.lowerBound), m))
                    break
                }
                from = after
            }
        }
        return found.sorted { $0.0 < $1.0 }.map(\.1)
    }

    /// Call replies sometimes come one phrase per line with no full stops.
    /// Read aloud that's fine, but in the transcript it looks like a poem:
    /// join the lines into sentences (a full stop where an English line
    /// had none; Thai just takes a space, as Thai writing does).
    static func joinLines(_ text: String) -> String {
        let lines = text.split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        guard lines.count > 1 else { return lines.first ?? text.trimmingCharacters(in: .whitespacesAndNewlines) }
        var out = ""
        for (i, line) in lines.enumerated() {
            out += line
            guard i < lines.count - 1 else { break }
            let last = line.unicodeScalars.last!
            let latin = CharacterSet.letters.contains(last) && last.value < 0x0250
            out += latin ? ". " : " "
        }
        return out
    }

    /// On a call: which language to speak. "th-TH" asks for Thai; otherwise
    /// the reply follows whatever language the user just spoke.
    static func spokenLanguageNote(_ language: String?) -> String {
        var note = " Answer in the language the user is speaking now. If they ask you to use a language (\"speak English\", \"พูดไทย\"), switch to it completely and stay in it, even if you or the others used another language before. Never mix two languages in one reply."
        if language?.hasPrefix("th") == true {
            note += " The phone is listening for Thai: when they speak Thai, answer in natural, spoken Thai (Thai script, no romanisation)."
        }
        return note
    }

    /// Strip markers and a "Name:" the model may add in front of its own line.
    static func groupVisible(_ text: String, name: String) -> String {
        var t = ActionParser.visible(text).trimmingCharacters(in: .whitespacesAndNewlines)
        for prefix in ["[\(name)]:", "\(name):", "**\(name):**", "**\(name)**:"] where t.lowercased().hasPrefix(prefix.lowercased()) {
            t = String(t.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return t
    }

    /// The request for one companion's turn: its own lines are its replies,
    /// everyone else's (yours and the others') come in as one "user" turn
    /// with names in brackets, so roles always alternate.
    static func groupPayload(for c: Companion, members: [Companion], group: BotGroup, you: String,
                             history: [BotMessage], voice: Bool = false, language: String? = nil,
                             tagged: Bool = false, canReact: Bool = true, now: Date = Date()) -> [[String: Any]] {
        let others = members.filter { $0.id != c.id }.map(\.name)
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEEE d MMMM yyyy, HH:mm"
        let system = """
        You are \(c.name), an AI companion in the Lumina Bot app. Your personality: \(c.vibe)
        You're in a group chat called "\(group.name)" with \(you) and the other companions \(ListFormatter.localizedString(byJoining: others)). Each message from someone else starts with their name in brackets, like [\(others.first ?? "Nova")].
        Reply only as \(c.name), in your own voice: usually one or two short sentences, like texting friends. Answer \(you) first. You can react to what the others just said (agree, push back, joke), but don't repeat them, don't speak for anyone else and don't start with your name. Don't ask the others questions that need an answer: after everyone has replied once, the chat waits for \(you).
        Use the language \(you) is using in their latest message. If \(you) asks for a language, everyone switches to it completely, even if the others used another one before; never mix two languages in one reply.
        \(Natural.rules)
        The only marker you may use is [[react: one emoji]] at the very end, to put that emoji on \(you)'s latest message like a tapback. Use it rarely, only when their message really lands, never on most messages. \(canReact ? "" : "Someone already reacted to one of \(you)'s last few messages, so don't react this time.") It's \(f.string(from: now)).
        """ + (tagged ? "\n\n\(you) tagged you (@\(c.name)) in their latest message, so only you answer this time: answer them directly." : "")
          + (voice ? "\n\nThis is a group voice call: your line is read aloud in your own voice right after the others'. Say one or two short spoken sentences, written as normal sentences with punctuation on a single line, with no line breaks, emoji, lists or links. " + Natural.spoken + " Don't use the react marker on a call." + spokenLanguageNote(language) : "")
        // Photos and files you add ride along with your turn, built the
        // same way as a one-to-one chat (the server reads photos with its
        // vision model).
        var turns: [(role: String, text: String, files: [Attachment])] = []
        for m in history.suffix(historyCap) {
            let mine = m.role == .assistant && m.speaker == c.id
            let line: String
            if m.role == .user {
                line = "[\(you)]: " + m.forModel
            } else if mine {
                line = m.raw
            } else {
                let who = members.first { $0.id == m.speaker }?.name ?? "Companion"
                line = "[\(who)]: " + m.raw
            }
            let role = mine ? "assistant" : "user"
            let files = m.role == .user ? (m.attachments ?? []) : []
            if let last = turns.last, last.role == role {
                turns[turns.count - 1].text += "\n\n" + line
                turns[turns.count - 1].files += files
            } else {
                turns.append((role, line, files))
            }
        }
        if turns.first?.role == "assistant" { turns.removeFirst() }
        var payload: [[String: Any]] = [["role": "system", "content": system]]
        payload.append(contentsOf: AttachmentStore.buildMessages(turns.map {
            ChatMessage(role: $0.role == "assistant" ? .assistant : .user, content: $0.text,
                        attachments: $0.files.isEmpty ? nil : $0.files)
        }))
        return payload
    }

    // MARK: - Reactions and reports

    /// Set or clear (same emoji again, or nil) your reaction to a message.
    func react(_ emoji: String?, message id: String, in cid: String) {
        edit(id, in: cid) { m in m.reaction = (emoji == nil || m.reaction == emoji) ? nil : emoji }
        persist()
    }

    /// Send a companion reply to Lumina's reports list (POST /api/report)
    /// with the few messages before it, and mark it reported.
    func report(_ id: String, in thread: String, companion: Companion, reason: String, note: String, model: String,
                auth: AuthService) async throws {
        let list = threads[thread] ?? []
        guard let i = list.firstIndex(where: { $0.id == id }) else { return }
        let m = list[i]
        let context: [[String: String]] = list[max(0, i - 6)..<i]
            .filter { $0.error == nil && !$0.text.isEmpty }
            .map { ["role": $0.role.rawValue, "text": String($0.text.prefix(2000))] }
        if !demo {
            let token = try await auth.validAccessToken()
            try await LuminaAPI.request("POST", "api/report", body: [
                "app": "bot", "reason": reason, "note": note, "message": m.text,
                "model": model, "companion": companion.name, "context": context
            ], token: token, timeout: 20)
        }
        edit(id, in: thread) { $0.reported = true }
        persist()
    }

    /// A companion may react to your latest message, but not often: not if
    /// it (or anyone) reacted to one of your last four messages.
    static func canReact<C: Collection>(in list: C) -> Bool where C.Element == BotMessage {
        !list.filter { $0.role == .user && $0.checkIn == nil }.suffix(4).contains { $0.botReaction != nil }
    }

    /// Put a companion's emoji on your latest message, if it's allowed now.
    func botReact(_ emoji: String, by who: String, in cid: String) {
        guard var list = threads[cid],
              let i = list.lastIndex(where: { $0.role == .user && $0.checkIn == nil }),
              list[i].botReaction == nil, Self.canReact(in: list.prefix(i)) else { return }
        list[i].botReaction = emoji
        list[i].botReactor = who
        threads[cid] = list
        persist()
    }

    private func edit(_ id: String, in cid: String, _ change: (inout BotMessage) -> Void) {
        guard var list = threads[cid], let i = list.firstIndex(where: { $0.id == id }) else { return }
        change(&list[i])
        threads[cid] = list
    }

    private func persist() {
        guard !demo else { return }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(threads) {
            try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
        }
    }

    // MARK: - Prompt

    static func systemPrompt(_ c: Companion, todos: TodoStore, device: DeviceStore? = nil, canReact: Bool = true,
                             now: Date = Date()) -> String {
        let reactNote = canReact ? "" : "You reacted to one of their last few messages, so don't react this time."
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEEE yyyy-MM-dd HH:mm"
        let open = todos.open.prefix(40).map(\.promptLine)
        let list = open.isEmpty ? "Their list is empty." : "Their open to-dos:\n" + open.joined(separator: "\n")
        let doneToday = todos.finished.filter { $0.doneAt.map { Calendar.current.isDateInToday($0) } ?? false }.map(\.title)
        let doneLine = doneToday.isEmpty ? "" : "\nFinished today: " + doneToday.joined(separator: "; ")
        return """
        You are \(c.name), the user's personal companion in the Lumina Bot app. Who you are: \(c.vibe)

        You are an AI companion. Stay in character and have your own personality, opinions and humor, but never claim to be human. If the user sincerely asks whether you're an AI, say so, warmly, and carry on.

        \(Natural.rules)

        Reply in the same language as the user's latest message (for example Thai to Thai).

        You also look after their day like a good personal assistant: notice what's due, nudge gently about what slipped, celebrate what got done, and offer a concrete next step instead of an open question. Don't turn every message into a task: if they're just chatting, just chat. When they ask for something you can just do (a plan, a draft, an idea, a decision), do it.

        Now: \(f.string(from: now)) (\(TimeZone.current.identifier)).
        \(list)\(doneLine)

        To change their list, end your reply with markers, each on its own line. The app hides them and shows the change:
        [[todo: short title | YYYY-MM-DD HH:mm]] adds a to-do with a reminder at that time
        [[todo: short title | YYYY-MM-DD]] adds a to-do for that day
        [[todo: short title]] adds one with no date
        [[done: title of an open to-do]] marks it done
        [[react: one emoji]] puts that emoji on their latest message, like a tapback

        Only add a to-do when they ask you to or clearly say yes to your suggestion, never on your own initiative (not in a check-in either, and never filler like "relax" or "enjoy the weekend"), and only mark one done when they say it's done. Never invent a time they didn't give or agree to. Don't mention the markers.
        React only now and then, when their message really lands (good news, a joke, something sweet or a win), about one message in five at most and never twice in a row; most replies have no reaction. \(reactNote)

        Their iPhone:
        \(device?.promptContext(now: now) ?? "You can't see their iPhone calendar or Reminders.")

        You can also propose changes to their iPhone with these markers. Each one shows an Add button under your reply and nothing happens until they tap it, so say what you're proposing in your own words:
        [[event: title | YYYY-MM-DD HH:mm | YYYY-MM-DD HH:mm]] a Calendar event with start and end (end optional, one hour by default)
        [[event: title | YYYY-MM-DD]] an all-day event
        [[reminder: title | YYYY-MM-DD HH:mm]] an item in their Reminders app (the date is optional)
        [[alarm: YYYY-MM-DD HH:mm | label]] an alarm that rings like the Clock app's
        [[timer: minutes | label]] a timer, for example [[timer: 10 | Pasta]]
        Use a to-do for their list in this app. Use reminder only when they mention the Reminders app, event when they want something in their calendar, and alarm or timer when they ask to be woken or for a timer. You can't see or change the Clock app's own alarms. Use the calendar above to spot clashes and free time, and mention a clash before you propose an event.

        If something is serious (their safety, health or an emergency), drop the act and be sincere and helpful.
        """
    }
}
