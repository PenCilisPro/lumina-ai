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
    @State private var historyIndex = -1
    @State private var showAdd = DemoMode.screen.hasPrefix("code-") && DemoMode.screen != "code-model" && !DemoMode.screen.hasPrefix("code-vm")
    @State private var showModel = DemoMode.screen == "code-model"
    /// Camera, Photos or Files picked in the + sheet; opened once it's gone.
    @State private var pendingPick: AttachSource?
    @FocusState private var focused: Bool

    private static let termBG = Color(hex: 0x131316)
    private static let termHead = Color(hex: 0x17171a)
    private static let termText = Color(hex: 0xe8e8ec)
    private static let termDim = Color(hex: 0x8a8a93)

    private var model: CodeModel { CodeModel.key(settings.codeModel) }

    var body: some View {
        VStack(spacing: 0) {
            head
            output
            if let a = code.pendingApproval { approvalCard(a) }
            if !commandMatches.isEmpty { commandMenu }
            AttachTray(attachments: $attachments, busy: attachBusy)
                .padding(.horizontal, 12)
            if let s = activeSkill { skillChip(s) }
            inputRow
            statusBar
        }
        .background(Self.termBG, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.white.opacity(0.08), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .padding(.horizontal, 10)
        .padding(.bottom, 8)
        .environment(\.colorScheme, .dark)
        .sheet(isPresented: $showAdd, onDismiss: {
            if let p = pendingPick {
                pendingPick = nil
                attachTrigger = p
            }
        }) {
            CodeAddSheet(imagesFull: roomForImages == 0, filesFull: attachments.count >= AttachmentStore.maxFiles) { source in
                pendingPick = source
                showAdd = false
            }
        }
        .sheet(isPresented: $showModel) { CodeModelSheet() }
        .sheet(isPresented: Binding(get: { code.showScreen }, set: { code.showScreen = $0 })) {
            VMScreenSheet(note: code.screenNote, load: { try await code.screenLink(auth: auth) }) {
                if let a = code.pendingApproval { approvalCard(a) }
            }
        }
        .task { await connectors.load(auth: auth) }
    }

    private var activeSkill: InstalledSkill? { skills.get(settings.codeSkill) }

    private var roomForImages: Int {
        let images = attachments.filter { $0.kind == .image }.count
        return max(0, min(AttachmentStore.maxImages - images, AttachmentStore.maxFiles - attachments.count))
    }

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

    private var head: some View {
        HStack(spacing: 10) {
            HStack(spacing: 6) {
                ForEach(0..<3, id: \.self) { _ in Circle().fill(Color(hex: 0x2c2c32)).frame(width: 10, height: 10) }
            }
            Text(verbatim: "✦ Lumina Code")
                .font(.system(size: 13, weight: .semibold, design: .monospaced))
                .foregroundStyle(Self.termText)
                .lineLimit(1)
                .fixedSize()
            Text(verbatim: "v1.0 · " + model.tagline)
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(Self.termDim)
                .lineLimit(1)
            Spacer(minLength: 4)
            if code.usesVM {
                Button {
                    code.command("/screen", settings: settings, auth: auth)
                } label: {
                    Image(systemName: "display")
                        .font(.system(size: 15))
                        .foregroundStyle(code.showScreen ? Theme.accent : Self.termDim)
                        .frame(width: 32, height: 32)
                }
                .accessibilityLabel("Show Lumina's screen")
            }
            Button {
                code.command("/clear", settings: settings)
            } label: {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 15))
                    .foregroundStyle(Self.termDim)
                    .frame(width: 32, height: 32)
            }
            .disabled(code.generating)
            .accessibilityLabel("New session")
        }
        .padding(.horizontal, 12)
        .frame(height: 42)
        .background(Self.termHead)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.white.opacity(0.06)).frame(height: 1) }
    }

    private var output: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if code.current.messages.isEmpty && code.sysLines.isEmpty {
                        welcome
                    }
                    ForEach(Array(code.current.messages.enumerated()), id: \.element.id) { i, m in
                        ForEach(code.sysLines.filter { $0.after == i }) { sysLine($0.text) }
                        if m.role == .user {
                            userLine(m)
                        } else {
                            assistant(m, streaming: code.generating && i == code.current.messages.count - 1)
                        }
                    }
                    ForEach(code.sysLines.filter { $0.after >= code.current.messages.count }) { sysLine($0.text) }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(14)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: code.current.messages.last?.content) { proxy.scrollTo("bottom", anchor: .bottom) }
            .onChange(of: code.sysLines.count) { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
            .onChange(of: code.current.messages.count) { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
        }
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: "✻ Welcome to Lumina Code")
                .font(.system(size: 14, weight: .semibold, design: .monospaced))
                .foregroundStyle(Self.termText)
            if code.usesVM {
                Text("Lumina works on its own computer and asks before it changes anything.")
                Text("/screen shows what Lumina is doing · /reset starts over with no files.")
            } else {
                Text("Ask Lumina Code to build, fix or explain something.")
                Text("Type / for commands · switch models from the status bar below.")
            }
        }
        .font(.system(size: 12.5, design: .monospaced))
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
                .font(.system(size: 13, weight: .semibold, design: .monospaced))
                .foregroundStyle(Self.termText)
            // Short commands keep their own height; long ones scroll.
            let detailText = Text(verbatim: a.preview.isEmpty ? a.detail : a.detail + "\n" + a.preview)
                .font(.system(size: 12, design: .monospaced))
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
        .font(.system(size: 12.5, design: .monospaced))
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
        .font(.system(size: 14, design: .monospaced))
    }

    private func assistant(_ m: ChatMessage, streaming: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if let r = m.reasoning, !r.isEmpty {
                ThinkBlock(reasoning: r,
                           label: m.content.isEmpty && streaming ? "✻ " + String(localized: "Thinking…")
                               : "✻ " + String(localized: "Thought for \(max(1, Int((Double(m.thinkMs ?? 0) / 1000).rounded())))s"),
                           startOpen: streaming && m.content.isEmpty, mono: true)
            }
            if streaming && m.content.isEmpty && (m.reasoning ?? "").isEmpty {
                Text(verbatim: "✻ " + String(localized: "Thinking") + "…")
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(Self.termDim)
                    .phaseAnimator([0.4, 1.0]) { v, p in v.opacity(p) } animation: { _ in .easeInOut(duration: 0.7) }
            }
            if !m.content.isEmpty {
                MarkdownText(m.content)
                    .font(.system(size: 14.5))
                    .lineSpacing(5)
                    .foregroundStyle(Color(hex: 0xd6d6d6))
            }
            if m.stopped == true && !streaming && m.error == nil {
                sysLine("✻ " + String(localized: "Interrupted by user"))
            }
            if let e = m.error {
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: "✗ " + e.title + (e.detail.isEmpty ? "" : " — " + e.detail))
                        .font(.system(size: 13, design: .monospaced))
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
                    .font(.system(size: 13, design: .monospaced))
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
                         disabled: code.generating, onTap: { showAdd = true }) {
                Icon("plus", size: 19)
                    .foregroundStyle(Self.termDim)
                    .frame(width: 32, height: 36)
            }
            Text(verbatim: "❯")
                .font(.system(size: 15, weight: .bold, design: .monospaced))
                .foregroundStyle(Theme.accent)
                .frame(height: 36)
            TextField(model.placeholder, text: $input, prompt: Text(verbatim: model.placeholder).foregroundStyle(Self.termDim), axis: .vertical)
                .font(.system(size: 14.5, design: .monospaced))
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
            SendButton(canSend: canSend, isStreaming: code.generating, onSend: submit, onStop: { code.stop() })
                .scaleEffect(0.85)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .overlay(alignment: .top) { Rectangle().fill(Color.white.opacity(0.06)).frame(height: 1) }
    }

    private var statusBar: some View {
        HStack(spacing: 10) {
            Button { showModel = true } label: {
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
            if let pct = code.contextPercent {
                Text(verbatim: "≈" + (pct > 0 && pct < 1 ? "<1%" : "\(Int(pct.rounded()))%") + " " + String(localized: "context"))
                    .foregroundStyle(Self.termDim)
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
