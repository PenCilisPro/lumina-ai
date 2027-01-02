import SwiftUI
import UIKit

/// The chat space: the conversation (or the welcome screen) above the
/// glass composer. The top bar and tab bar live in RootView.
struct ChatView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router
    @Environment(SkillStore.self) private var skills
    @Environment(ConnectorStore.self) private var connectors

    @State private var draft = ""
    @State private var attachments: [Attachment] = []
    @State private var attachTrigger: AttachSource?
    /// Photos or the camera, under the message box or the call.
    @State private var panel = AttachPanel()
    /// A photo picked on a call is being read.
    @State private var attaching = false
    /// Per session, like the website's pills.
    @State private var webSearch = false
    @State private var deepThink = false
    @State private var editingID: String?
    @State private var sendCount = 0
    /// A call with Lumi, if one is on, and the chat it belongs to.
    @State private var call: LumiCall?
    @State private var callChat: String?
    @Environment(ImagesStore.self) private var images
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var conversation: Conversation? { store.conversation(router.chatID) }
    private var isStreamingHere: Bool { router.chatID != nil && store.streamingID == router.chatID }
    private var model: String { LuminaModel.named(conversation?.model ?? settings.defaultModel).name }

    var body: some View {
        Group {
            if let conversation, !conversation.messages.isEmpty {
                messageList(conversation)
            } else {
                WelcomeView(name: auth.firstName, onPrompt: { prompt, source in
                    draft = prompt
                    if let source { attachTrigger = source }
                })
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .tapClosesAttachPanel()
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let call {
                CallBar(call: call, draft: $draft, attachments: $attachments, attaching: $attaching, panel: panel,
                        webSearch: $webSearch, deepThink: $deepThink,
                        writing: store.isStreaming, onSend: { sayOnCall($0, files: $1, typed: $2) }, onEnd: endCall)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            } else {
                ComposerView(draft: $draft, attachments: $attachments, attachTrigger: $attachTrigger, panel: panel,
                             webSearch: $webSearch, deepThink: $deepThink,
                             model: model, onModel: setModel,
                             context: context, onCompact: { compact("") },
                             isStreaming: store.isStreaming, editing: editingID != nil,
                             onCancelEdit: cancelEdit, onSend: send, onStop: { store.stop() },
                             onCall: startCall, lastWritten: lastWritten)
            }
        }
        // A reply to something said on the call: Lumi reads it out.
        .onChange(of: store.isStreaming) { _, on in
            guard !on, let call, let last = store.conversation(callChat)?.messages.last, last.role == .assistant else { return }
            call.reply(last.error?.title ?? last.content)
        }
        // iOS stops the microphone in the background, so the call ends there.
        .onChange(of: scenePhase) { _, p in if p == .background { endCall() } }
        .onChange(of: router.codeTalk) { _, on in if on { endCall() } }
        .onAppear {
            // So the first call or mic tap doesn't wait for the voice list.
            VoiceCatalog.warm()
            if DemoMode.screen.hasPrefix("call") { startCall() }
            // Screenshot mode: /compact for real, with a made-up summary.
            if ["context-run", "context-working"].contains(DemoMode.screen) { compact("") }
            if DemoMode.screen == "context-empty" { draft = "/compact"; send() }
        }
        .haptic(.impact(weight: .light), trigger: sendCount)
        // Which connectors the account has, so replies can use them.
        .task { if !connectors.loaded && account.canUse(space: "connectors") { await connectors.load(auth: auth) } }
        .onChange(of: account.plan) { _, _ in
            // A plan without the chosen model falls back to one it has.
            if !account.canUse(model: LuminaModel.named(settings.defaultModel).id),
               let ok = LuminaModel.all.first(where: { !$0.legacy && account.canUse(model: $0.id) }) {
                settings.defaultModel = ok.name
            }
        }
        .onChange(of: router.chatID) {
            AttachDock.shared.close()
            if call != nil && router.chatID != callChat { endCall() }
            if editingID != nil { cancelEdit() }
            ReadAloud.shared.stop()
            AttachmentStore.remove(attachments.map(\.id))
            attachments = []
        }
    }

    // MARK: - Pieces

    private func messageList(_ conv: Conversation) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 26) {
                    ForEach(conv.messages) { m in
                        MessageView(message: m,
                                    isStreaming: isStreamingHere && m.id == store.streamingMessageID,
                                    statusText: store.statusText,
                                    thinkingNote: settings.effort.label + (deepThink ? " · Deep Think" : ""),
                                    onEdit: m.role == .user && !store.isStreaming ? { startEdit(m) } : nil,
                                    onRegenerate: m.role == .assistant && !store.isStreaming ? { regenerate(m.id) } : nil,
                                    onUpgrade: { router.upgrade() },
                                    isLast: m.id == conv.messages.last?.id && editingID == nil,
                                    before: { Array(conv.messages.prefix { $0.id != m.id }) },
                                    onJob: sendJob,
                                    pendingCommand: isStreamingHere && m.id == store.streamingMessageID ? store.pendingCommand : nil,
                                    onCommand: { store.answerCommand($0, always: $1) })
                            .id(m.id)
                            .opacity(editingID != nil && isAfterEdit(m, in: conv) ? 0.45 : 1)
                            .transition(.asymmetric(insertion: .opacity.combined(with: .offset(y: 14)),
                                                    removal: .opacity))
                    }
                    if isStreamingHere && store.compacting {
                        CompactingRow { store.stop() }.transition(.opacity)
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .animation(.spring(response: 0.42, dampingFraction: 0.86), value: conv.messages.count)
                .padding(.horizontal, 12)
                .padding(.top, 14)
                .padding(.bottom, 16)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
            }
            .id(conv.id)
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: conv.messages.count) {
                withAnimation { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: store.compacting) {
                withAnimation { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: conv.messages.last?.content) {
                if isStreamingHere { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: thingsShown(conv)) {
                if isStreamingHere { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
            }
        }
    }

    /// Rows, files and a command waiting for Allow in the latest reply: each
    /// makes it taller, so the chat follows.
    private func thingsShown(_ conv: Conversation) -> Int {
        let last = conv.messages.last
        let steps: Int = last?.steps?.count ?? 0
        let made: Int = last?.made?.count ?? 0
        let waiting: Int = store.pendingCommand == nil ? 0 : 1
        return steps + made + waiting
    }

    private func isAfterEdit(_ m: ChatMessage, in conv: Conversation) -> Bool {
        guard let e = conv.messages.firstIndex(where: { $0.id == editingID }),
              let i = conv.messages.firstIndex(where: { $0.id == m.id }) else { return false }
        return i >= e
    }

    // MARK: - Actions

    private var options: ConversationStore.Options {
        ConversationStore.Options(model: model, effort: settings.effort, webSearch: webSearch,
                                  deepThink: deepThink,
                                  systemPrompt: settings.systemPromptText(installed: skills.get(settings.skill)),
                                  connectors: useConnectors,
                                  tools: .of(account),
                                  images: images)
    }

    // MARK: - Context window

    private var context: ContextEstimate? {
        guard let conversation else { return nil }
        let skill = ContextWindow.tokens(settings.skillPrompt(installed: skills.get(settings.skill)))
        let all = ContextWindow.tokens(settings.systemPromptText(installed: skills.get(settings.skill)))
        let e = ContextEstimate(conversation.messages, model: LuminaModel.named(model).id, skill: skill, system: max(0, all - skill),
                                connectors: useConnectors ? connectors.count : 0)
        return e.isEmpty ? nil : e
    }

    private func compact(_ focus: String) {
        guard editingID == nil, canUseModel() else { return }
        store.compact(router.chatID, focus: focus, options: options, auth: auth, account: account)
    }

    private func canUseModel() -> Bool {
        let m = LuminaModel.named(model)
        if account.canUse(model: m.id) { return true }
        router.upgrade(String(localized: "\(m.name) is included with \(Plans.cheapest(forModel: m.id).label) and above."))
        return false
    }

    // MARK: - Calls

    private var lastWritten: String? { conversation?.messages.last { $0.role == .user }?.content }

    private func startCall() {
        guard call == nil, !store.isStreaming else { return }
        hideKeyboard()
        ReadAloud.shared.stop()
        let c = LumiCall(language: VoiceLanguage.preferred(recent: lastWritten))
        c.onUtterance = { said($0) }
        c.onHangUp = { endCall() }
        let auth = auth
        c.token = { try? await auth.validAccessToken() }
        callChat = router.chatID
        router.inCall = true
        withAnimation(.spring(duration: 0.4, bounce: 0.15)) { call = c }
        Task { await c.start() }
    }

    private func endCall() {
        guard let c = call else { return }
        c.end()
        if store.streamingID != nil && store.streamingID == callChat { store.stop() }
        router.inCall = false
        withAnimation(.spring(duration: 0.35, bounce: 0)) { call = nil }
    }

    /// A photo with nothing typed goes with what you say about it.
    private func said(_ text: String) {
        guard draft.isEmpty, attaching || !attachments.isEmpty else { sayOnCall(text); return }
        Task {
            for _ in 0..<50 where attaching { try? await Task.sleep(for: .milliseconds(200)) }
            guard call?.phase == .thinking else { return }
            let files = attachments
            attachments = []
            sayOnCall(text, files: files)
        }
    }

    /// What you said goes into the chat like a message. Calls want quick
    /// answers, so they skip Deep Think and slow models.
    private func sayOnCall(_ text: String, files: [Attachment] = [], typed: Bool = false) {
        var o = options
        o.voice = true
        o.typed = typed
        o.deepThink = false
        o.connectors = false
        o.effort = .low
        if LuminaModel.named(o.model).id.hasPrefix("lumina-eclipse") || !account.canUse(model: LuminaModel.named(o.model).id) {
            o.model = LuminaModel.named("lumina-flash").name
        }
        router.chatID = store.send(text: text, attachments: files, to: router.chatID, options: o, auth: auth, account: account)
        callChat = router.chatID
    }

    /// The same switch as Lumina Code (Library → Connectors → "Use in chats
    /// and Lumina Code"), on a plan that has connectors, with one connected.
    private var useConnectors: Bool {
        settings.codeConnectors && account.canUse(space: "connectors") && connectors.count > 0
    }

    private func setModel(_ name: String) {
        settings.defaultModel = name
        store.setModel(name, for: router.chatID)
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !attachments.isEmpty, !store.isStreaming else { return }
        if editingID == nil, attachments.isEmpty, let focus = ContextWindow.command(text) {
            draft = ""
            compact(focus)
            return
        }
        guard canUseModel() else { return }
        if let editingID, let id = router.chatID {
            ReadAloud.shared.stop()
            store.edit(editingID, in: id, text: text, options: options, auth: auth, account: account)
            self.editingID = nil
        } else {
            router.chatID = store.send(text: text, attachments: attachments, to: router.chatID,
                                       options: options, auth: auth, account: account)
        }
        draft = ""
        attachments = []
        sendCount += 1
    }

    /// A tap on the questions or on "Keep going" (JobCards).
    private func sendJob(_ text: String, _ jobs: JobsLeft?) {
        guard let id = router.chatID, !store.isStreaming, canUseModel() else { return }
        ReadAloud.shared.stop()
        store.send(text: text, attachments: [], to: id, options: options, jobs: jobs, auth: auth, account: account)
        sendCount += 1
    }

    private func startEdit(_ m: ChatMessage) {
        editingID = m.id
        draft = m.content
    }

    private func cancelEdit() {
        editingID = nil
        draft = ""
    }

    private func regenerate(_ messageID: String) {
        guard let id = router.chatID else { return }
        ReadAloud.shared.stop()
        store.regenerate(messageID, in: id, options: options, auth: auth, account: account)
    }
}

// MARK: - Welcome

/// The empty chat, the same page as the website's: the glass moon, a hello,
/// one big line, and a few quick starts right above the message box.
struct WelcomeView: View {
    var name: String?
    let onPrompt: (_ prompt: String, _ source: AttachSource?) -> Void
    @Environment(\.locale) private var locale

    private struct Chip: Identifiable {
        let title: LocalizedStringKey
        let icon: String
        let prompt: String
        var source: AttachSource?
        var id: String { icon }
    }

    private let chips: [Chip] = [
        Chip(title: "Ask about a photo", icon: "photo", prompt: "What's in this photo?", source: .photos),
        Chip(title: "Summarize a PDF", icon: "doc.text", prompt: "Summarize this PDF in five bullet points.", source: .files),
        Chip(title: "Make a study plan", icon: "book.closed", prompt: "Create a study plan")
    ]

    var body: some View {
        GeometryReader { room in
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                VStack(spacing: 0) {
                    // with the keyboard up the line comes first, then the quick starts
                    if room.size.height > 340 {
                        Image("GlassMoon")
                            .resizable()
                            .scaledToFit()
                            .frame(width: 56)
                            .padding(.bottom, 18)
                            .accessibilityHidden(true)
                            .transition(.opacity.combined(with: .scale(scale: 0.7)))
                    }
                    if let name {
                        Text("Hi \(name)")
                            .font(DisplayFont.font(18, locale: locale))
                            .foregroundStyle(Theme.textSecondary)
                            .lineLimit(1)
                            .padding(.bottom, 4)
                    }
                    GreetingView()
                }
                .padding(.horizontal, 20)
                Spacer(minLength: 0)
                if room.size.height > 260 {
                    FlowLayout(spacing: 8) {
                        ForEach(chips) { chip in
                            Button { onPrompt(chip.prompt, chip.source) } label: {
                                HStack(spacing: 8) {
                                    Icon(chip.icon, size: 18).foregroundStyle(Theme.textSecondary)
                                    Text(chip.title)
                                        .font(.system(size: 15))
                                        .foregroundStyle(Theme.text)
                                        .lineLimit(1)
                                }
                                .padding(.horizontal, 15)
                                .frame(height: 44)
                                .background(Theme.surface, in: Capsule())
                                .contentShape(Capsule())
                            }
                            .buttonStyle(PressableStyle())
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.bottom, 12)
                    .transition(.opacity)
                }
            }
            .frame(width: room.size.width, height: room.size.height)
            // What doesn't fit over the keyboard fades instead of vanishing.
            .animation(.easeOut(duration: 0.2), value: room.size.height > 340)
            .animation(.easeOut(duration: 0.2), value: room.size.height > 260)
        }
        .contentShape(Rectangle())
        .onTapGesture { hideKeyboard() }
    }
}

/// "Good morning. What can I help with?", typed in letter by letter. Every
/// letter is laid out from the start (the rest are clear) so the text
/// never jumps while it types.
struct GreetingView: View {
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }
    @Environment(\.locale) private var locale
    @State private var shown = 0
    @State private var line = GreetingView.lineForNow()

    private static let slots: [(Int, String)] = [
        (0, "Burning the midnight oil?"),
        (5, "Up early. What’s first?"),
        (8, "Good morning. What can I help with?"),
        (12, "Midday already. What do you need?"),
        (14, "Good afternoon. What are we working on?"),
        (18, "Good evening. What’s on your mind?"),
        (21, "Winding down? I’m still here.")
    ]

    static func lineForNow() -> String {
        let h = Calendar.current.component(.hour, from: Date())
        let key = slots.last { h >= $0.0 }?.1 ?? slots[0].1
        return NSLocalizedString(key, comment: "Welcome greeting")
    }

    var body: some View {
        let chars = Array(line)
        let visible = reduceMotion ? chars.count : shown
        Text(Self.attributed(chars, visible: visible))
            .font(DisplayFont.font(33, locale: locale))
            .tracking(DisplayFont.tracking(33, locale: locale))
            .multilineTextAlignment(.center)
            .accessibilityLabel(line)
            .task(id: line) {
                guard !reduceMotion else { return }
                shown = 0
                try? await Task.sleep(for: .milliseconds(260))
                for i in chars.indices {
                    shown = i + 1
                    var ms = Int.random(in: 34...60)
                    if ".?!。？！".contains(chars[i]) { ms += 220 } else if chars[i] == "," { ms += 120 }
                    try? await Task.sleep(for: .milliseconds(ms))
                    if Task.isCancelled { return }
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
                line = Self.lineForNow()
            }
    }

    private static func attributed(_ chars: [Character], visible: Int) -> AttributedString {
        var seen = AttributedString(String(chars.prefix(visible)))
        seen.foregroundColor = Theme.text
        var rest = AttributedString(String(chars.dropFirst(visible)))
        rest.foregroundColor = Color.clear
        return seen + rest
    }
}

/// Lays chips out in centered rows that wrap, like the web's flex-wrap.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let heights: CGFloat = rows.reduce(CGFloat(0)) { $0 + $1.height }
        let gaps: CGFloat = spacing * CGFloat(max(0, rows.count - 1))
        let widest: CGFloat = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? widest, height: heights + gaps)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX + (bounds.width - row.width) / 2
            for i in row.indices {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row { var indices: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for i in subviews.indices {
            let size = subviews[i].sizeThatFits(.unspecified)
            let needed = row.indices.isEmpty ? size.width : row.width + spacing + size.width
            if needed > width, !row.indices.isEmpty {
                rows.append(row)
                row = Row()
            }
            row.width = row.indices.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.indices.append(i)
        }
        if !row.indices.isEmpty { rows.append(row) }
        return rows
    }
}
