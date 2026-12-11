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

    var hasAttachments: Bool { !(attachments ?? []).isEmpty }

    init(role: Role, text: String, raw: String, createdAt: Date = Date(), checkIn: String? = nil,
         notes: [String]? = nil, attachments: [Attachment]? = nil, proposals: [DeviceProposal]? = nil) {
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
        persist()
    }

    func clearAll() {
        stop()
        if !demo { AttachmentStore.removeAll() }
        threads = [:]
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
            ask = "(Morning check-in) Greet me and give me a quick plan for today from my list: anything overdue, what's due today, and the one thing to start with. Keep it short."
        }
        send(ask, checkIn: kind, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
    }

    func send(_ text: String, checkIn: String? = nil, attachments: [Attachment] = [], voice: Bool = false, companion: Companion,
              settings: BotSettings, todos: TodoStore, auth: AuthService, account: AccountState) {
        guard !generating else { return }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || !attachments.isEmpty else { return }
        let cid = companion.id
        let shown = checkIn == nil ? trimmed : (checkIn == "evening" ? String(localized: "Evening check-in") : String(localized: "Morning check-in"))
        var list = threads[cid] ?? []
        list.append(BotMessage(role: .user, text: shown, raw: trimmed, checkIn: checkIn, attachments: attachments))
        if list.count > Self.storeCap { list = Array(list.suffix(Self.storeCap)) }

        // History: everything that went well, newest last.
        // Photos go as images (the server switches to its vision model) and
        // files as text, built the same way as the main app.
        let history = list.filter { $0.error == nil && (!$0.raw.isEmpty || $0.hasAttachments) }.suffix(Self.historyCap)
        let asChat = history.map { m in
            ChatMessage(role: m.role == .user ? .user : .assistant, content: m.raw, attachments: m.attachments)
        }
        var system = Self.systemPrompt(companion, todos: todos, device: device)
        if let skill = BotSkill.key(settings.skill) {
            system += "\n\nSkill for this chat (\(skill.label)): \(skill.prompt) Keep your own name and personality while you use it, and keep using the to-do markers above."
        }
        if voice {
            system += "\n\nYou're on a voice call right now: the user is talking to you and your reply is read aloud by the phone. Answer in one to three short spoken sentences. No emoji, lists, markdown or links. The to-do markers still work and aren't read aloud. If you propose a calendar event, reminder, alarm or timer, say they can tap Add under your message in the chat."
        }
        var payload: [[String: Any]] = [["role": "system", "content": system]]
        payload.append(contentsOf: AttachmentStore.buildMessages(Array(asChat)))

        let reply = BotMessage(role: .assistant, text: "", raw: "")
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
                                              self.edit(reply.id, in: cid) { $0.text = ActionParser.visible(p.text) }
                                          })
            let parsed = ActionParser.parse(r.text)
            var notes: [String] = []
            var proposals: [DeviceProposal] = []
            if r.error == nil && !r.cancelled {
                notes = self.apply(parsed.actions, todos: todos)
                proposals = parsed.actions.compactMap { if case let .propose(p) = $0 { return p } else { return nil } }
                    .prefix(6).map { $0 }
            }
            self.edit(reply.id, in: cid) { m in
                m.raw = r.text
                m.text = parsed.text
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
        send(ask.raw, checkIn: ask.checkIn, attachments: ask.attachments ?? [], companion: companion, settings: settings, todos: todos, auth: auth, account: account)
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
            case .propose:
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

    static func systemPrompt(_ c: Companion, todos: TodoStore, device: DeviceStore? = nil, now: Date = Date()) -> String {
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

        Talk like a friend texting: short, warm and natural, one to three sentences unless they ask for more (a plan, a draft, ideas). Plain prose, no markdown headings or tables. Reply in the same language as the user's latest message (for example Thai to Thai).

        You also look after their day like a good personal assistant: notice what's due, nudge gently about what slipped, celebrate what got done, and offer a concrete next step instead of an open question. When they ask for something you can just do (a plan, a draft, an idea, a decision), do it.

        Now: \(f.string(from: now)) (\(TimeZone.current.identifier)).
        \(list)\(doneLine)

        To change their list, end your reply with markers, each on its own line. The app hides them and shows the change:
        [[todo: short title | YYYY-MM-DD HH:mm]] adds a to-do with a reminder at that time
        [[todo: short title | YYYY-MM-DD]] adds a to-do for that day
        [[todo: short title]] adds one with no date
        [[done: title of an open to-do]] marks it done
        Only add a to-do when they ask you to or clearly say yes to your suggestion, and only mark one done when they say it's done. Never invent a time they didn't give or agree to. Don't mention the markers.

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
