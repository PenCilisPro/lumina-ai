import SwiftUI

/// Lumina Code (js/code.js, css/code.css): a terminal-style session with
/// its own models (Code, Code Fast, Guard), slash commands, thinking,
/// attachments and a status bar with the model and context used.
struct CodeView: View {
    @Environment(AuthService.self) private var auth
    @Environment(CodeStore.self) private var code
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router
    @Environment(SkillStore.self) private var skills
    @Environment(ConnectorStore.self) private var connectors

    @State private var input = ""
    @State private var attachments: [Attachment] = []
    @State private var attachBusy = false
    @State private var attachTrigger: AttachSource?
    /// Photos or the camera, under the terminal.
    @State private var panel = AttachPanel()
    @State private var historyIndex = -1
    /// The + menu, the chat's own (PlusMenu).
    @State private var menuOpen = DemoMode.screen == "code-add"
    @State private var modelSheet = DemoMode.screen == "code-model"
    /// A talk with Lumina Code, if one is on, and its session.
    @State private var call: LumiCall?
    @State private var callSession: String?
    @FocusState private var focused: Bool
    @State private var contextOpen = DemoMode.screen == "code-context"
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private var reduceMotion: Bool { systemReduceMotion || settings.reduceMotion }

    private static let termBG = Color(hex: 0x131316)
    private static let termHead = Color(hex: 0x17171a)
    private static let termText = Color(hex: 0xe8e8ec)
    private static let termDim = Color(hex: 0x8a8a93)

    private static let corner: CGFloat = 24
    private static let look = JobLook(scale: 0.95, terminal: true)

    /// The clock's strip, above the navigation bar.
    private static var statusBar: CGFloat {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        return (windows.first(where: \.isKeyWindow) ?? windows.first)?.safeAreaInsets.top ?? 0
    }

    private var model: CodeModel { CodeModel.key(settings.codeModel) }

    var body: some View {
        VStack(spacing: 0) {
            terminal
            AttachPanelSlot(panel: panel, side: 10)
        }
    }

    /// In three pieces, so the compiler gets shorter expressions.
    private var terminal: some View {
        watched
        .sheet(isPresented: $modelSheet) { CodeModelSheet() }
        .sheet(isPresented: Binding(get: { code.showScreen }, set: { code.showScreen = $0 })) {
            VMScreenSheet(note: code.screenNote, load: { try await code.screenLink(auth: auth) }) {
                if let a = code.pendingApproval { approvalCard(a) }
            }
        }
        .task { await connectors.load(auth: auth) }
        .haptic(.impact(weight: .light), trigger: menuOpen)
        .onChange(of: focused) { _, on in if on { closeMenu() } }
        .onAppear { if DemoMode.screen == "code-talk" { startCall() } }
    }

    private var rows: some View {
        VStack(spacing: 0) {
            output
                .tapClosesAttachPanel()
            if let a = code.pendingApproval { approvalCard(a) }
            if !commandMatches.isEmpty { commandMenu }
            AttachTray(attachments: $attachments, busy: attachBusy)
                .padding(.horizontal, 12)
            if let s = activeSkill { skillChip(s) }
            if let call {
                // The chat's talk bar, in the prompt's place.
                CallBar(call: call, draft: $input, attachments: $attachments, attaching: $attachBusy, panel: panel,
                        writing: code.generating, onSend: { text, files, _ in talk(text, files) },
                        onEnd: endCall, onDark: true)
                    .environment(\.colorScheme, Theme.scheme)
                    .zIndex(1)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            } else {
                inputRow.zIndex(1)
            }
            statusBar
        }
    }

    private var watched: some View {
        rows
        .overlay(alignment: .top) { Rectangle().fill(Color.white.opacity(0.07)).frame(height: 1) }
        .clipShape(UnevenRoundedRectangle(bottomLeadingRadius: Self.corner, bottomTrailingRadius: Self.corner, style: .continuous))
        // The terminal reaches up behind the top bar, which is its title
        // row (CodeTitle), and almost to the edges of the screen.
        .background {
            GeometryReader { g in
                let bar: CGFloat = max(0, g.safeAreaInsets.top - Self.statusBar)
                RoundedRectangle(cornerRadius: Self.corner, style: .continuous)
                    .fill(Self.termBG)
                    .overlay(RoundedRectangle(cornerRadius: Self.corner, style: .continuous).strokeBorder(Color.white.opacity(0.08), lineWidth: 1))
                    .frame(height: g.size.height + bar)
                    .offset(y: -bar)
            }
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 4)
        .environment(\.colorScheme, .dark)
        // What Lumina Code answered to something you said: read it out.
        .onChange(of: code.generating) { _, on in
            guard !on, let call, let last = code.current.messages.last, last.role == .assistant else { return }
            call.reply(last.error?.title ?? Self.spoken(Jobs.plain(last.content)))
        }
        // It's waiting for your OK: you may not be looking at the screen.
        .onChange(of: code.pendingApproval?.id) { _, id in
            guard id != nil, let call else { return }
            call.notice(call.language.hasPrefix("th") ? "ต้องกดอนุญาตบนหน้าจอก่อนนะ" : "I need your OK on the screen.")
        }
        // The talk ends when you leave the session, the tab or the app.
        .onChange(of: code.current.id) { _, id in
            ReadAloud.shared.stop()
            if id != callSession { endCall() }
        }
        .onChange(of: router.tab) { _, tab in if tab != .code { endCall(); closeMenu() } }
        .onChange(of: scenePhase) { _, p in if p == .background { endCall() } }
    }

    // MARK: - Talking

    private func startCall() {
        guard call == nil, !code.generating else { return }
        guard account.canUse(model: model.id) || DemoMode.isOn else {
            router.upgrade(String(localized: "Lumina Code is included with Pro and above."))
            return
        }
        focused = false
        closeMenu()
        ReadAloud.shared.stop()
        let c = LumiCall(language: VoiceLanguage.preferred(recent: code.prompts.last))
        c.onUtterance = { text in
            // A photo with nothing typed goes with what you say about it.
            guard input.isEmpty, attachBusy || !attachments.isEmpty else { talk(text, []); return }
            Task {
                for _ in 0..<50 where attachBusy { try? await Task.sleep(for: .milliseconds(200)) }
                guard call?.phase == .thinking else { return }
                let files = attachments
                attachments = []
                talk(text, files)
            }
        }
        c.onHangUp = { endCall() }
        c.token = { [auth] in try? await auth.validAccessToken() }
        callSession = code.current.id
        router.codeTalk = true
        withAnimation(.spring(duration: 0.4, bounce: 0.15)) { call = c }
        Task { await c.start() }
    }

    private func talk(_ text: String, _ files: [Attachment]) {
        code.send(text, attachments: files, settings: settings, auth: auth, account: account,
                  skill: activeSkill, connectors: useConnectors, talking: true)
    }

    /// Ends the talk. What Lumina Code is doing goes on.
    private func endCall() {
        guard let c = call else { return }
        c.end()
        router.codeTalk = false
        withAnimation(.spring(duration: 0.35, bounce: 0)) { call = nil }
    }

    /// A reply as it's read out: no markdown, and one line in place of code.
    static func spoken(_ markdown: String) -> String {
        let thai = SpeechLanguages.share(markdown, in: .thai) > 0
        var out: [String] = [], inCode = false, noted = false
        for line in markdown.components(separatedBy: "\n") {
            if line.trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                inCode.toggle()
                if inCode, !noted {
                    noted = true
                    out.append(thai ? "โค้ดอยู่บนหน้าจอแล้วนะ" : "The code is on the screen.")
                }
            } else if !inCode {
                out.append(line)
            }
        }
        return SpokenText.plainLines(out.joined(separator: "\n")).joined(separator: " ")
    }

    // MARK: - + menu

    private func closeMenu() {
        guard menuOpen else { return }
        withAnimation(MenuLook.motion(reduceMotion)) { menuOpen = false }
    }

    private func pick(_ source: AttachSource) {
        closeMenu()
        // Photos and the camera come up as the menu goes; the file picker
        // waits until it has gone.
        guard source == .files else { attachTrigger = source; return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { attachTrigger = source }
    }

    private func plusTapped() {
        if panel.isOpen { panel.close(); return }
        if !menuOpen { focused = false }
        withAnimation(MenuLook.motion(reduceMotion)) { menuOpen.toggle() }
    }

    private var activeSkill: InstalledSkill? { skills.get(settings.codeSkill) }

    /// Lumina Code reads from connected apps when the switch is on and
    /// there's something connected (js/chat.js sends `connectors` the same way).
    private var useConnectors: Bool {
        settings.codeConnectors && account.canUse(space: "connectors") && connectors.count > 0
    }

    /// "◆ Frontend design ✕": the skill that's on; tap to turn it off.
    private func skillChip(_ s: InstalledSkill) -> some View {
        HStack(spacing: 0) {
            Button { settings.codeSkill = "" } label: {
                HStack(spacing: 6) {
                    Icon("square.stack.3d.up", size: 13).foregroundStyle(Theme.accent)
                    Text(verbatim: s.name).foregroundStyle(Self.termText).lineLimit(1)
                    Icon("xmark", size: 11).foregroundStyle(Self.termDim)
                }
                .font(.system(size: 12.5, design: .monospaced))
                .padding(.horizontal, 10)
                .frame(height: 28)
                .background(Self.termHead, in: Capsule())
                .overlay(Capsule().strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1))
            }
            .buttonStyle(.plain)
            .disabled(code.generating)
            .accessibilityLabel(Text("\(s.name) skill is on. Turn off"))
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
    }

    // MARK: - Pieces

    private var output: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if code.current.messages.isEmpty && code.sysLines.isEmpty {
                        welcome
                    }
                    ForEach(Array(code.current.messages.enumerated()), id: \.element.id) { i, m in
                        ForEach(code.sysLines.filter { $0.after == i }) { sysLine($0.text) }
                        if m.compact == true {
                            CompactMark(summary: m.content, was: m.was, now: m.now)
                        } else if m.role == .user {
                            userLine(m)
                        } else {
                            assistant(m, streaming: code.generating && !code.compacting && i == code.current.messages.count - 1)
                        }
                    }
                    ForEach(code.sysLines.filter { $0.after >= code.current.messages.count }) { sysLine($0.text) }
                    if let list = code.pendingQuestions {
                        AskCard(id: "code-tool", list: list, look: Self.look) { code.answerQuestions($0 ?? "") }
                    }
                    if code.compacting { CompactingRow { code.stop() } }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(14)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: code.current.messages.last?.content) { proxy.scrollTo("bottom", anchor: .bottom) }
            .onChange(of: code.pendingQuestions) { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
            .onChange(of: code.sysLines.count) { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
            .onChange(of: code.current.messages.count) { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
        }
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: "✻ Welcome to Lumina Code")
                .font(.system(size: 15.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(Self.termText)
            if code.usesVM {
                Text("Lumina works on its own computer and asks before it changes anything.")
                Text("/screen shows what Lumina is doing · /reset starts over with no files.")
            } else {
                Text("Ask Lumina Code to build, fix or explain something.")
                Text("Type / for commands · switch models from the status bar below.")
            }
        }
        .font(.system(size: 14, design: .monospaced))
        .foregroundStyle(Self.termDim)
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Self.termHead, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1))
    }

    /// "Run command on Lumina's computer" with Allow / Always / Deny.
    private func approvalCard(_ a: PendingApproval) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: "? " + a.title)
                .font(.system(size: 14.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(Self.termText)
            // Short commands keep their own height; long ones scroll.
            let detailText = Text(verbatim: a.preview.isEmpty ? a.detail : a.detail + "\n" + a.preview)
                .font(.system(size: 13.5, design: .monospaced))
                .foregroundStyle(Color(hex: 0xc8c8d0))
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
            if Self.isShort(a.preview.isEmpty ? a.detail : a.detail + "\n" + a.preview) {
                detailText
            } else {
                ScrollView { detailText }.frame(height: 160)
            }
            HStack(spacing: 8) {
                Button("Allow") { code.answer(.once) }
                    .buttonStyle(PrimaryButtonStyle())
                Button(a.risk == "exec" ? "Always for commands"
                       : a.risk == "screen" || a.risk == "computer" ? "Always for the screen" : "Always for edits") { code.answer(.always) }
                    .buttonStyle(.bordered)
                Button("Deny", role: .destructive) { code.answer(.deny) }
                    .buttonStyle(.bordered)
            }
            .font(.system(size: 13))
        }
        .padding(12)
        .background(Self.termHead, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.accent.opacity(0.5), lineWidth: 1))
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }

    /// Fits in the card without scrolling (a flexible frame would always
    /// stretch to its full height).
    static func isShort(_ text: String) -> Bool {
        text.count <= 500 && text.split(separator: "\n", omittingEmptySubsequences: false).count <= 8
    }

    private func sysLine(_ text: String) -> some View {
        // Tool activity ("● bash: …", "  ⎿ Done", "✗ …") reads like the
        // desktop transcript, without the info mark.
        let lead = text.trimmingCharacters(in: .whitespaces)
        let activity = lead.hasPrefix("●") || lead.hasPrefix("⎿") || lead.hasPrefix("✗")
        return HStack(alignment: .firstTextBaseline, spacing: 6) {
            if !activity { Text(verbatim: "ℹ").foregroundStyle(Theme.accent) }
            Text(verbatim: text).foregroundStyle(Color(hex: 0x9a9aa4))
        }
        .font(.system(size: 14, design: .monospaced))
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Self.termHead, in: RoundedRectangle(cornerRadius: 8))
    }

    private func userLine(_ m: ChatMessage) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(verbatim: "❯").foregroundStyle(Theme.accent).fontWeight(.bold)
            VStack(alignment: .leading, spacing: 6) {
                if !m.content.isEmpty {
                    Text(verbatim: m.content)
                        .foregroundStyle(Color(hex: 0xf0f0f2))
                        .textSelection(.enabled)
                }
                MessageAttachments(message: m, alignment: .leading)
            }
        }
        .font(.system(size: 15.5, design: .monospaced))
    }

    /// A tap on the questions or the checklist, sent as a message of yours.
    private func sendJob(_ text: String, _ jobs: JobsLeft?) {
        guard !code.generating else { return }
        guard account.canUse(model: model.id) else {
            router.upgrade(String(localized: "Lumina Code is included with Pro and above."))
            return
        }
        code.send(text, attachments: [], settings: settings, auth: auth, account: account,
                  skill: activeSkill, connectors: useConnectors, jobs: jobs)
    }

    private func assistant(_ m: ChatMessage, streaming: Bool) -> some View {
        let list = code.current.messages
        let job = MessageView.job(m, live: streaming, before: m.content.contains("```") ? Array(list.prefix { $0.id != m.id }) : [])
        return VStack(alignment: .leading, spacing: 10) {
            if let r = m.reasoning, !r.isEmpty {
                ThinkBlock(reasoning: r,
                           label: m.content.isEmpty && streaming ? "✻ " + String(localized: "Thinking…")
                               : "✻ " + String(localized: "Thought for \(max(1, Int((Double(m.thinkMs ?? 0) / 1000).rounded())))s"),
                           startOpen: streaming && m.content.isEmpty, mono: true)
            }
            if streaming && m.content.isEmpty && (m.reasoning ?? "").isEmpty {
                Text(verbatim: "✻ " + String(localized: "Thinking") + "…")
                    .font(.system(size: 14.5, design: .monospaced))
                    .foregroundStyle(Self.termDim)
                    .phaseAnimator([0.4, 1.0]) { v, p in v.opacity(p) } animation: { _ in .easeInOut(duration: 0.7) }
            }
            if !m.content.isEmpty {
                MarkdownText(job.text)
                    .font(.system(size: 16))
                    .lineSpacing(5)
                    .foregroundStyle(Color(hex: 0xd6d6d6))
                if !streaming { readButton(m) }
            }
            JobCards(id: m.id, ask: job.ask, asking: job.asking, steps: m.plan ?? job.steps, live: streaming,
                     last: !streaming && m.id == list.last?.id, look: Self.look, onSend: sendJob)
            if m.cut == true && !streaming {
                sysLine("✻ " + String(localized: "This reply was cut short."))
            }
            if m.stopped == true && !streaming && m.error == nil {
                sysLine("✻ " + String(localized: "Interrupted by user"))
            }
            if let e = m.error {
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: "✗ " + e.title + (e.detail.isEmpty ? "" : " — " + e.detail))
                        .font(.system(size: 14.5, design: .monospaced))
                        .foregroundStyle(Color(hex: 0xf8a5a5))
                    if e.action == "upgrade" {
                        Button("See plans") { router.upgrade() }.buttonStyle(PrimaryButtonStyle())
                    }
                }
                .padding(10)
                .background(Color(hex: 0xf87171).opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    /// The chat's "Read aloud", under a finished reply.
    private func readButton(_ m: ChatMessage) -> some View {
        let reading = ReadAloud.shared.messageID == m.id
        return Button {
            ReadAloud.shared.toggle(m.id, text: Jobs.plain(m.content))
        } label: {
            Icon(reading ? "stop.circle" : "speaker.wave.2", size: 17)
                .foregroundStyle(reading ? Theme.accent : Self.termDim)
                .frame(width: 32, height: 28, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(call != nil)
        .accessibilityLabel(LocalizedStringKey(reading ? "Stop reading" : "Read aloud"))
    }

    // MARK: - Commands

    struct CommandItem: Identifiable {
        let cmd: String
        let desc: String
        let run: Bool
        var id: String { cmd }
    }

    private var commandMatches: [CommandItem] {
        guard focused else { return [] }
        if let r = input.range(of: #"^/model\s+(\S*)$"#, options: [.regularExpression, .caseInsensitive]) {
            let q = input[r].split(separator: " ").dropFirst().first.map { $0.lowercased() } ?? ""
            return CodeModel.all.filter { q.isEmpty || $0.key.hasPrefix(q) }.map {
                CommandItem(cmd: "/model " + $0.key, desc: $0.name + ($0.key == settings.codeModel ? " · current" : ""), run: true)
            }
        }
        guard input.range(of: #"^/\S*$"#, options: .regularExpression) != nil else { return [] }
        let q = input.lowercased()
        let cmds = CodeStore.commands.filter { $0.cmd.hasPrefix(q) }.map {
            CommandItem(cmd: $0.cmd + ($0.args.isEmpty ? "" : " " + $0.args), desc: $0.desc, run: $0.args.isEmpty)
        }
        // Skills follow the commands; a command wins a name clash (js/code.js).
        let taken = Set(CodeStore.commands.map { $0.cmd })
        let sk = skills.all.filter { ("/" + $0.id).hasPrefix(q) && !taken.contains("/" + $0.id) }.prefix(8).map {
            CommandItem(cmd: "/" + $0.id, desc: String(localized: "Skill") + " · " + ($0.description.isEmpty ? $0.name : $0.description), run: true)
        }
        return cmds + sk
    }

    private var commandMenu: some View {
        VStack(spacing: 0) {
            ForEach(commandMatches) { c in
                Button {
                    if c.run, let s = skills.get(String(c.cmd.dropFirst())),
                       !CodeStore.commands.contains(where: { $0.cmd == c.cmd }) {
                        input = ""
                        settings.codeSkill = s.id
                    } else if c.run {
                        input = ""
                        code.command(c.cmd, settings: settings)
                    } else {
                        input = (c.cmd.split(separator: " ").first.map(String.init) ?? c.cmd) + " "
                    }
                } label: {
                    HStack {
                        Text(verbatim: c.cmd).foregroundStyle(Self.termText)
                        Spacer()
                        Text(verbatim: c.desc).foregroundStyle(Self.termDim).lineLimit(1)
                    }
                    .font(.system(size: 14.5, design: .monospaced))
                    .padding(.horizontal, 12)
                    .frame(height: 36)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .background(Self.termHead)
        .overlay(alignment: .top) { Rectangle().fill(Color.white.opacity(0.06)).frame(height: 1) }
    }

    // MARK: - Input

    private var canSend: Bool {
        !attachBusy && (!input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty)
    }

    private var inputRow: some View {
        HStack(alignment: .bottom, spacing: 8) {
            AttachButton(attachments: $attachments, busy: $attachBusy, trigger: $attachTrigger,
                         panel: panel,
                         disabled: code.generating, onTap: plusTapped) {
                Icon("plus", size: 19)
                    .foregroundStyle(Theme.text)
                    .rotationEffect(.degrees(menuOpen || panel.isOpen ? 45 : 0))
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.surface))
            }
            .buttonStyle(.plain)
            Text(verbatim: "❯")
                .font(.system(size: 15, weight: .bold, design: .monospaced))
                .foregroundStyle(Theme.accent)
                .frame(height: 36)
            TextField(model.placeholder, text: $input, prompt: Text(verbatim: model.placeholder).foregroundStyle(Self.termDim), axis: .vertical)
                .font(.system(size: 16, design: .monospaced))
                .foregroundStyle(Self.termText)
                .tint(Theme.accent)
                .lineLimit(1...8)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($focused)
                .padding(.vertical, 8)
                .onSubmit(submit)
            if !code.prompts.isEmpty && input.isEmpty && !code.generating {
                Button(action: recall) {
                    Image(systemName: "arrow.up.to.line")
                        .font(.system(size: 14))
                        .foregroundStyle(Self.termDim)
                        .frame(width: 30, height: 36)
                }
                .accessibilityLabel("Earlier prompt")
            }
            // With nothing to send, this is the talk button, as in the chat.
            if canSend || code.generating || attachBusy {
                SendButton(canSend: canSend, isStreaming: code.generating, onSend: submit, onStop: { code.stop() })
                    .scaleEffect(0.85)
                    .offset(y: 3)   // level with the + button
            } else {
                Button(action: startCall) {
                    Icon("waveform", size: 20)
                        .foregroundStyle(Theme.text)
                        .frame(width: 42, height: 42)
                        .background(Circle().fill(Theme.surface))
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .scaleEffect(0.85)
                .offset(y: 3)
                .accessibilityLabel(Text("Talk to Lumina Code"))
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .overlay(alignment: .top) { Rectangle().fill(Color.white.opacity(0.06)).frame(height: 1) }
        .overlay(alignment: .topLeading) {
            MenuPerch(gap: 8) {
                if menuOpen {
                    PlusMenu(attachments: attachments, onPick: pick, onClose: closeMenu)
                        .transition(.menuGrow(still: reduceMotion))
                } else if contextOpen {
                    ContextMenuCard(estimate: context, busy: code.generating) {
                        toggleContext()
                        code.compact(settings: settings, auth: auth)
                    }
                    .transition(.menuGrow(still: reduceMotion))
                }
            }
            .padding(.leading, 8)
        }
        .closesMenuOutside(menuOpen || contextOpen) { closeMenu(); if contextOpen { toggleContext() } }
    }

    private var context: ContextEstimate {
        code.estimate(model.id, skill: activeSkill, connectors: useConnectors ? connectors.count : 0)
    }

    private func toggleContext() {
        hideKeyboard()
        withAnimation(MenuLook.motion(reduceMotion)) { contextOpen.toggle() }
    }

    private var statusBar: some View {
        HStack(spacing: 10) {
            Button { modelSheet = true } label: {
                HStack(spacing: 4) {
                    Text(verbatim: model.name)
                    Text(verbatim: "· " + settings.effort.label).foregroundStyle(Self.termDim)
                    Image(systemName: "chevron.up").font(.system(size: 9, weight: .bold))
                }
                .foregroundStyle(Self.termText)
                .lineLimit(1)
            }
            .buttonStyle(.plain)
            .disabled(code.generating)
            .accessibilityLabel(Text("Model and thinking"))
            if !context.isEmpty {
                HStack(spacing: 0) {
                    ContextRing(estimate: context, side: 26, track: Self.termDim.opacity(0.45), action: toggleContext)
                    Text(verbatim: context.percentText).foregroundStyle(Self.termDim)
                }
            }
            Spacer(minLength: 0)
            Text(LocalizedStringKey(code.generating ? "Tap ■ to stop" : "/ for commands"))
                .foregroundStyle(Self.termDim)
                .lineLimit(1)
        }
        .font(.system(size: 11.5, design: .monospaced))
        .padding(.horizontal, 12)
        .frame(height: 30)
        .background(Self.termHead)
    }

    private func submit() {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (!text.isEmpty || !attachments.isEmpty), !code.generating, !attachBusy else { return }
        panel.close()
        // "/skill-name [message]": turn the skill on, then send the rest
        // (js/code.js). A command wins a name clash.
        if text.hasPrefix("/") {
            let head = text.dropFirst().prefix { !$0.isWhitespace }.lowercased()
            if !CodeStore.commands.contains(where: { $0.cmd == "/" + head }), let s = skills.get(head) {
                settings.codeSkill = s.id
                text = String(text.dropFirst(1 + head.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                if text.isEmpty && attachments.isEmpty { input = ""; return }
            }
        }
        if !text.hasPrefix("/") && !account.canUse(model: model.id) {
            router.upgrade(String(localized: "Lumina Code is included with Pro and above."))
            return
        }
        input = ""
        historyIndex = -1
        closeMenu()
        let atts = attachments
        attachments = []
        code.send(text, attachments: text.hasPrefix("/") ? [] : atts, settings: settings, auth: auth, account: account,
                  skill: activeSkill, connectors: useConnectors)
    }

    /// ↑ recalls earlier prompts, like a terminal.
    private func recall() {
        let p = code.prompts
        guard !p.isEmpty else { return }
        historyIndex = historyIndex < 0 ? p.count - 1 : max(0, historyIndex - 1)
        input = p[historyIndex]
        focused = true
    }
}

/// The terminal's title row. It sits in the top bar, between ☰ and the
/// buttons, so the terminal has the whole screen under it.
struct CodeTitle: View {
    var body: some View {
        HStack(spacing: 9) {
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { _ in Circle().fill(Color(hex: 0x2c2c32)).frame(width: 9, height: 9) }
            }
            Text(verbatim: "✦ Lumina Code")
                .font(.system(size: 14, weight: .semibold, design: .monospaced))
                .foregroundStyle(Color(hex: 0xe8e8ec))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "Lumina Code"))
        .accessibilityAddTraits(.isHeader)
    }
}
