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

/// A tool call waiting for the user's OK (Lumina Code on your VM).
struct PendingApproval: Identifiable {
    let id = UUID()
    let title: String
    let detail: String
    let preview: String
    let risk: String
}

enum ApprovalChoice { case once, always, deny }

/// Lumina Code sessions (js/code.js): their own history, apart from chats,
/// kept on this device only (not synced, like the website).
/// With LuminaConfig.runnerURL set, replies can use tools on the user's VM
/// (RunnerAgent); otherwise Code is chat-only.
@MainActor
@Observable
final class CodeStore {
    private(set) var sessions: [Conversation] = []
    /// The open session (may be new and not yet listed).
    private(set) var current: Conversation = CodeStore.blank()
    private(set) var generating = false
    /// It is /compact writing its summary, not a reply.
    private(set) var compacting = false
    private(set) var sysLines: [SysLine] = []
    private var task: Task<Void, Never>? = nil
    /// A VM tool call waiting for Allow / Deny.
    private(set) var pendingApproval: PendingApproval? = nil
    /// Questions Lumina asked with its tool, waiting for your answers.
    private(set) var pendingQuestions: [JobQuestion]? = nil
    private var questionWaiter: CheckedContinuation<String?, Never>? = nil
    private var approvalWaiter: CheckedContinuation<ApprovalChoice, Never>? = nil
    /// Risks allowed with "Always" until the app closes.
    private var granted: Set<String> = []
    /// A yes to the screen covers the rest of that reply's screen steps.
    private var screenAllowedThisTurn = false
    /// The VM's live screen (VMScreenSheet): shown when asked (/screen, the
    /// monitor button) and when Lumina starts using the screen.
    var showScreen = DemoMode.screen == "code-vm-screen"
    /// A line under the sheet's title ("Lumina is using the screen").
    private(set) var screenNote = ""

    var usesVM: Bool { RunnerClient.isConfigured || DemoMode.screen.hasPrefix("code-vm") }
    static let maxSessions = 100
    static let maxMessages = 400

    static let commands: [(cmd: String, args: String, desc: String)] = {
        var list: [(cmd: String, args: String, desc: String)] = [
            ("/model", "[name]", "Switch model, or list them"),
            ("/clear", "", "Start a new session"),
            ("/compact", "[focus]", "Swap the older messages for a summary, to free up context"),
            ("/help", "", "Show commands and shortcuts")
        ]
        if RunnerClient.isConfigured {
            list.append(("/computer", "", "Check that Lumina's computer is on, and its limits"))
            list.append(("/screen", "", "Watch Lumina's screen, or take control of it"))
            list.append(("/reset", "", "Delete all of Lumina Code's files on its computer"))
        }
        return list
    }()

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
        // Screenshot mode: a finished session.
        if DemoMode.screen == "code-chat" || DemoMode.screen == "code-context" || DemoMode.screen == "code-talk" {
            current = Self.blank()
            current.messages = [
                ChatMessage(role: .user, content: "Write me a debounce function"),
                ChatMessage(role: .assistant, content: "Here's a small debounce:\n\n```js\nconst debounce = (fn, ms = 250) => {\n  let t;\n  return (...a) => {\n    clearTimeout(t);\n    t = setTimeout(() => fn(...a), ms);\n  };\n};\n```\n\nIt waits until you stop typing, then runs once.")
            ]
        }
        if DemoMode.screen == "code-vm" || DemoMode.screen.hasPrefix("code-vm-") { showVMDemo() }
    }

    /// Screenshot mode: a VM session waiting on the user's OK for a command.
    private func showVMDemo() {
        var c = Self.blank()
        c.title = "Fix the failing test"
        c.messages = [
            ChatMessage(role: .user, content: "Clone my todo app and fix the failing test"),
            ChatMessage(role: .assistant, content: "I'll clone it, run the tests, and look at the failure.")
        ]
        current = c
        sysLines = [
            SysLine(text: "● bash: git clone https://github.com/example/todo-app", after: 2),
            SysLine(text: "  ⎿ Done", after: 2),
            SysLine(text: "● read_file: todo-app/src/list.js", after: 2)
        ]
        pendingApproval = PendingApproval(title: "Run command on Lumina's computer",
                                          detail: "cd todo-app && npm install && npm test",
                                          preview: "", risk: "exec")
        if DemoMode.screen.hasPrefix("code-vm-ask") || DemoMode.screen.hasPrefix("code-vm-steps") {
            c.messages = [ChatMessage(role: .user, content: "Build me a site for my coffee shop"),
                          ChatMessage(role: .assistant, content: "Let me check two things first.")]
            pendingApproval = nil
            sysLines = []
            if DemoMode.screen.hasPrefix("code-vm-ask") {
                generating = true
                pendingQuestions = [
                    JobQuestion(q: "Which pages do you need?", many: true, options: [.init(text: "Menu"), .init(text: "Opening hours and map"), .init(text: "Online orders", note: "needs a payment account")]),
                    JobQuestion(q: "Which look?", options: [.init(text: "Warm and hand-made"), .init(text: "Clean and modern")])
                ]
            } else {
                c.messages[1].content = "The menu and the map are in. The order form still needs its test."
                c.messages[1].plan = [JobStep(title: "Set up the project", state: .done), JobStep(title: "Menu page", state: .done),
                                      JobStep(title: "Hours and map", state: .done), JobStep(title: "Order form", state: .todo), JobStep(title: "Run the tests", state: .todo)]
                sysLines = [SysLine(text: "● write_file: shop/menu.html", after: 1), SysLine(text: "● bash: npm test", after: 1), SysLine(text: "  ⎿ 1 failing", after: 1)]
            }
            current = c
        }
        if DemoMode.screen == "code-vm-screen" {
            c.title = "Find a flight"
            c.messages = [
                ChatMessage(role: .user, content: "Find me the cheapest flight from Bangkok to Tokyo next Friday"),
                ChatMessage(role: .assistant, content: "I'll open Google Flights and look.")
            ]
            current = c
            sysLines = [
                SysLine(text: "● screen: screenshot", after: 2),
                SysLine(text: "  ⎿ 1280×800", after: 2),
                SysLine(text: "● screen: click 742,496", after: 2)
            ]
            screenNote = "Lumina is using the screen. Watch, or take control."
            pendingApproval = nil
        }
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
    func command(_ text: String, settings: AppSettings, auth: AuthService? = nil) {
        let parts = text.trimmingCharacters(in: .whitespaces).split(separator: " ", omittingEmptySubsequences: true)
        let cmd = parts.first.map { $0.lowercased() } ?? ""
        let arg = parts.dropFirst().joined(separator: " ")
        switch cmd {
        case "/clear":
            newSession()
            sys(String(localized: "Started a new session."))
        case "/compact":
            if let auth { compact(focus: arg, settings: settings, auth: auth) }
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
        case "/computer" where usesVM, "/vm" where usesVM:   // /vm: its old name
            guard let auth else { return }
            Task {
                do {
                    let i = try await RunnerClient.info(token: try await auth.validAccessToken())
                    let l = i.limits
                    sys("Lumina's computer is on · \(l?.cpus ?? "?") CPU · \(l?.memory ?? "?") memory · commands stop after \(l?.maxTimeoutSec ?? 300)s · internet \(i.network == "none" ? "off" : "on").")
                } catch {
                    sys("Lumina's computer isn't available: " + APIError.describe(error))
                }
            }
        case "/screen" where usesVM:
            screenNote = ""
            showScreen = true
        case "/reset" where usesVM:
            guard let auth else { return }
            if arg.lowercased() != "confirm" {
                sys("This deletes every file Lumina Code made on its computer and stops anything running there. Type /reset confirm to do it.")
                return
            }
            Task {
                do {
                    try await RunnerClient.reset(token: try await auth.validAccessToken())
                    sys("Done. Lumina's computer is empty again.")
                } catch {
                    sys(APIError.describe(error))
                }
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

    /// Added when you're talking instead of typing (js/code.js, TALK_PROMPT).
    static let talkPrompt = "The user is talking with you out loud and your reply is read aloud. Say what you did or found in one to four short spoken sentences, with no markdown, lists or tables around them. "
        + "Put any code in a code block: it is shown on the screen and not read out. If you need a decision, ask one short question. " + HangUp.prompt

    /// `skill` is the skill that's on (its instructions go first, as a
    /// system message, like js/code.js); `connectors` lets the server read
    /// from the user's connected apps.
    func send(_ text: String, attachments: [Attachment], settings: AppSettings,
              auth: AuthService, account: AccountState,
              skill: InstalledSkill? = nil, connectors: Bool = false, talking: Bool = false, jobs: JobsLeft? = nil) {
        guard !generating else { return }
        if text.hasPrefix("/"), !talking { command(text, settings: settings, auth: auth); return }
        // A checklist with something left goes on (Lumina's computer).
        let open = usesVM ? current.messages.last { $0.plan != nil }?.plan ?? [] : []
        let plan = Jobs.left(open).isEmpty ? [] : open
        var mine = ChatMessage(role: .user, content: text, attachments: attachments)
        mine.jobs = jobs
        current.messages.append(mine)
        save()
        screenAllowedThisTurn = false

        let model = CodeModel.key(settings.codeModel)
        let fits = estimate(model.id, skill: skill, connectors: connectors ? 1 : 0)
        var payload = AttachmentStore.buildMessages(fits.forModel, room: fits.docTokens)
        if talking { payload.insert(["role": "system", "content": Self.talkPrompt], at: 0) }
        if let skill { payload.insert(["role": "system", "content": SkillStore.prompt(for: skill)], at: 0) }
        if let via = AttachmentStore.describeReaders(current.messages.last, payload: payload) { sys(via) }

        let reply = ChatMessage(role: .assistant, content: "")
        current.messages.append(reply)
        generating = true
        let sessionID = current.id
        let effort = settings.effort
        let vm = usesVM

        task = Task { [weak self] in
            guard let self else { return }
            let onProgress: (ReplyResult) -> Void = { p in
                self.update(reply.id, in: sessionID) { m in
                    m.content = p.text
                    m.reasoning = p.reasoning.isEmpty ? nil : p.reasoning
                }
            }
            var r = ReplyResult()
            if vm {
                // Lumina Code on your VM: the model gets the VM's tools.
                var wire = payload
                do {
                    let info = try await RunnerClient.info(token: try await auth.validAccessToken())
                    wire.insert(["role": "system", "content": RunnerClient.systemPrompt(info) + "\n" + JobTools.rules(ask: !talking)], at: 0)
                    r = await RunnerAgent.run(messages: wire, model: model.id, effort: effort, auth: auth,
                                              approve: { call, d in await self.askApproval(call, d) },
                                              onActivity: { line in self.sys(line) },
                                              onScreen: {
                                                  self.screenNote = String(localized: "Lumina is using the screen. Watch, or take control.")
                                                  if !self.showScreen { self.showScreen = true }
                                              },
                                              onControl: { held in
                                                  if held { self.sys(String(localized: "You have control of the screen, so Lumina is waiting. Tap Hand back when you're done.")) }
                                                  self.screenNote = held ? String(localized: "You have control. Lumina is waiting.") : ""
                                              },
                                              plan: plan,
                                              // Out loud, it just asks.
                                              onAsk: talking ? nil : { await self.askQuestions($0) },
                                              onPlan: { list in self.update(reply.id, in: sessionID) { $0.plan = list } },
                                              onProgress: onProgress)
                } catch {
                    r.error = APIError.message("Lumina's computer isn't available: " + APIError.describe(error))
                }
            } else {
                r = await ReplyRunner.run(messages: payload, model: model.id, effort: effort,
                                          connectors: connectors, jobs: talking ? nil : jobs?.body ?? true, auth: auth, onProgress: onProgress)
            }
            self.update(reply.id, in: sessionID) { m in
                m.content = r.text
                m.reasoning = r.reasoning.isEmpty ? nil : r.reasoning
                m.thinkMs = r.thinkMs
                if r.cut { m.cut = true }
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

    func stop() {
        answer(.deny)
        answerQuestions(nil)
        task?.cancel()
    }

    /// A link to the VM's live screen, for VMScreenSheet.
    func screenLink(auth: AuthService) async throws -> RunnerScreen {
        try await RunnerClient.desktop(token: try await auth.validAccessToken())
    }

    // MARK: - Questions (Lumina Code on your VM)

    private func askQuestions(_ list: [JobQuestion]) async -> String? {
        showScreen = false      // the questions are under it
        return await withCheckedContinuation { cont in
            questionWaiter = cont
            pendingQuestions = list
        }
    }

    /// Your answers; "" when you skipped them, nil when you stopped it.
    func answerQuestions(_ said: String?) {
        let w = questionWaiter
        questionWaiter = nil
        pendingQuestions = nil
        w?.resume(returning: said)
    }

    // MARK: - Approvals (Lumina Code on your VM)

    private func askApproval(_ call: RunnerCall, _ d: RunnerDescription) async -> Bool {
        if granted.contains(d.risk) { return true }
        if screenAllowedThisTurn, d.risk == "screen" || d.risk == "computer" { return true }
        let choice: ApprovalChoice = await withCheckedContinuation { cont in
            approvalWaiter = cont
            pendingApproval = PendingApproval(title: d.title.isEmpty ? call.name : d.title,
                                              detail: d.detail.isEmpty ? call.label : d.detail,
                                              preview: d.preview, risk: d.risk)
        }
        if choice == .always { granted.insert(d.risk) }
        // Seeing the screen and using its mouse and keyboard are one thing
        // to the person: one yes covers both, for the rest of this reply.
        if choice != .deny, d.risk == "screen" || d.risk == "computer" { screenAllowedThisTurn = true }
        return choice != .deny
    }

    /// The user's answer to `pendingApproval`.
    func answer(_ choice: ApprovalChoice) {
        let w = approvalWaiter
        approvalWaiter = nil
        pendingApproval = nil
        w?.resume(returning: choice)
    }

    // MARK: - Context window

    /// The VM's tools and its instructions take room too: about this much.
    private static let vmTokens = 2600

    func estimate(_ model: String, skill: InstalledSkill? = nil, connectors: Int = 0) -> ContextEstimate {
        ContextEstimate(current.messages, model: model, skill: skill.map { ContextWindow.tokens(SkillStore.prompt(for: $0)) } ?? 0,
                        system: usesVM ? Self.vmTokens : 0, connectors: connectors)
    }

    /// The older lines stay; from here on the model reads a summary of them.
    func compact(focus: String = "", settings: AppSettings, auth: AuthService) {
        guard !generating else { return }
        let model = CodeModel.key(settings.codeModel)
        let fits = estimate(model.id), was = fits.shortens
        guard was >= ContextWindow.compactFrom else { sys(String(localized: "Nothing to compact yet.")); return }
        let payload = AttachmentStore.buildMessages(fits.forModel, room: fits.docTokens)
        let sessionID = current.id
        generating = true
        compacting = true
        task = Task { [weak self] in
            let r = await ContextWindow.summary(of: payload, focus: focus, model: model.id, auth: auth)
            guard let self else { return }
            self.generating = false
            self.compacting = false
            self.task = nil
            guard self.current.id == sessionID else { return }
            if let e = r.error {
                self.sys(String(localized: "Couldn't compact this chat.") + " " + APIError.describe(e))
            } else if !r.cancelled {
                self.current.messages.append(ContextEstimate.mark(r.text, was: was, model: model.id))
                self.save()
            }
        }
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
