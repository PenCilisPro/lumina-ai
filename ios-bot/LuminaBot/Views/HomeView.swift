import SwiftUI

/// The companion's screen. An empty chat is a quiet hello: the companion,
/// one line, what's on today and two suggestions. Once you're talking, the
/// companion sits small in the header and the chat gets the whole screen.
struct HomeView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CompanionStore.self) private var companions
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(NavState.self) private var nav

    @State private var draft = DemoMode.screen == "slash" ? "/" : ""
    /// The mic beside Send types what you say into the box; nothing sends on its own.
    @State private var dictation = Dictation()
    @State private var draftBeforeDictation = ""
    @State private var attachments: [Attachment] = ["attach", "group-attach"].contains(DemoMode.screen) ? DemoMode.attachments() : []
    @State private var attaching = false
    @State private var attachTrigger: AttachSource? = nil
    /// Photos or the camera, under the message box.
    @State private var panel = AttachPanel()
    /// The + menu above the message box, like the main Lumina app's.
    @State private var menuOpen = (DemoMode.screen.hasPrefix("attach") || DemoMode.screen == "group-thinking") && DemoMode.screen != "attach-camera-off"
    /// The model list, from the model's name in the message box.
    @State private var modelsOpen = DemoMode.screen.hasPrefix("models")
    /// What fills the context window, from the ring in the message box.
    @State private var contextOpen = ["context", "context-thai"].contains(DemoMode.screen)
    /// The + menu was opened from the open message box: it stays open under it.
    @State private var stayOpen = false
    /// Connectors and skills (PluginsView), from the + menu.
    @State private var showPlugins = DemoMode.screen.hasPrefix("plugins")
    /// A model your plan doesn't have, tapped in the list.
    @State private var lockedModel: ModelChoice? = nil
    @State private var connectors = ConnectorStore()
    /// The talk under way, if any. The chat owns it, so it starts and ends
    /// only when asked, not when SwiftUI redraws the bar.
    @State private var talk: VoiceCall? = nil
    @FocusState private var focused: Bool
    @State private var cheer = false
    /// The message held down, with its menu open.
    @State private var selected: BotMessage? = nil
    /// The message you're replying to, shown above the composer.
    @State private var replying: BotMessage.Quote? = nil
    @State private var reporting: BotMessage? = nil
    /// Your message being changed, with its words in the box.
    @State private var editing: BotMessage? = nil
    /// What was in the box before you started changing a message.
    @State private var draftBeforeEdit = ""
    /// Search over every chat (ChatSearchView), and the row a result opens.
    @State private var searching = DemoMode.screen == "search"
    @State private var jump: String? = nil
    @State private var found: String? = nil
    /// A call's transcript, opened from its row in the chat.
    /// The one-time "Meet Lumi" hello.
    @State private var meetLumi = false
    @State private var openCall: CallRef? = DemoMode.screen == "call-transcript-sheet" ? CallRef(id: "demo-call") : nil
    @State private var showHistory = ["group-history", "group-transcript"].contains(DemoMode.screen)
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Bumped on each send, for the arrow's little hop.
    @State private var sendBounce = 0

    struct CallRef: Identifiable { let id: String }

    /// The chat, with each call's lines folded into one row.
    private enum ChatItem: Identifiable {
        case message(BotMessage)
        case call(String, [BotMessage])
        var id: String {
            switch self {
            case .message(let m): return m.id
            case .call(let id, _): return "call-" + id
            }
        }
    }

    private var items: [ChatItem] {
        var out: [ChatItem] = []
        var at: [String: Int] = [:]
        for m in messages {
            guard let c = m.call else { out.append(.message(m)); continue }
            if let i = at[c], case .call(_, let lines) = out[i] {
                out[i] = .call(c, lines + [m])
            } else {
                at[c] = out.count
                out.append(.call(c, [m]))
            }
        }
        return out
    }

    /// In a group, "@No" at the end of what you're typing: the "No".
    private var mentionQuery: String? {
        guard group != nil, let r = draft.range(of: #"(?:^|\s)@([^\s@]*)$"#, options: .regularExpression) else { return nil }
        let token = draft[r].trimmingCharacters(in: .whitespaces)
        return String(token.dropFirst())
    }

    private var mentionMatches: [Companion] {
        guard let q = mentionQuery?.lowercased() else { return [] }
        return members.filter { q.isEmpty || $0.name.lowercased().hasPrefix(q) }
    }

    private func insertMention(_ c: Companion) {
        guard let q = mentionQuery else { return }
        draft = String(draft.dropLast(q.count + 1)) + "@" + c.name + " "
        Feedback.tap()
    }

    private var companion: Companion { companions.active }
    /// A group chat, when one is picked instead of a single companion.
    private var group: BotGroup? { companions.activeGroup }
    private var members: [Companion] {
        guard let group else { return [] }
        return companions.members(of: group)
    }
    private var threadID: String { group?.id ?? companion.id }
    private var messages: [BotMessage] { chat.messages(threadID) }
    private var title: String { group?.name ?? companion.name }

    /// The voice button: talk here in the chat.
    private func startTalking() {
        guard talk == nil else { return }
        dictation.cancel()
        focused = false
        closeMenu()
        if editing != nil { cancelEdit() }
        Feedback.tap(.medium)
        let call = VoiceCall(companionID: members.first?.id ?? companion.id, language: settings.resolvedCallLanguage,
                             auto: true, autoLanguages: settings.autoLanguages)
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : Motion.settle) { talk = call }
    }

    private func endTalking() {
        guard let call = talk else { return }
        call.end()
        LiveCall.shared.end()
        UIApplication.shared.isIdleTimerDisabled = false
        withAnimation(reduceMotion ? .easeOut(duration: 0.15) : Motion.settle) { talk = nil }
    }

    /// Siri, the Action Button or the Control Center button: call Lumi.
    private func startLumiCall() {
        // Behind the Face ID lock the call waits until you've unlocked.
        guard !AppLock.shared.locked else { LumiCallBridge.pendingStart = true; return }
        LumiCallBridge.pendingStart = false
        guard talk == nil else { return }
        let before = threadID, tab = nav.tab
        nav.tab = .bot
        companions.activeGroupID = nil
        if companions.all.contains(where: { $0.id == "lumi" }) { companions.activeID = "lumi" }
        guard before != threadID || tab != .bot else { startTalking(); return }
        // Once the switch to Lumi's chat is done: changing chats ends a talk.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(250))
            startTalking()
        }
    }

    private func speaker(of m: BotMessage) -> Companion {
        if let id = m.speaker, let c = (members.first { $0.id == id } ?? companions.all.first { $0.id == id }) { return c }
        return companion
    }

    private func name(for q: BotMessage.Quote) -> String {
        q.role == .user ? String(localized: "You") : (q.name ?? companion.name)
    }

    var body: some View {
        screen
        .sheet(item: $reporting) { m in
            let who = speaker(of: m)
            ReportSheet(message: m, companionName: who.name) { reason, note in
                try await chat.report(m.id, in: threadID, companion: who, reason: reason, note: note,
                                      model: settings.model, auth: auth)
            }
            .presentationDetents([.large])
            .sheetBackground()
        }
        .sheet(item: $openCall) { ref in
            CallTranscriptView(callID: ref.id, thread: threadID, companion: companion, members: members)
                .environment(chat)
                .environment(companions)
                .presentationDetents([.large])
                .sheetBackground()
        }
        .sheet(isPresented: $showHistory) {
            CallHistoryView(thread: threadID, companion: companion, members: members)
                .environment(chat)
                .environment(companions)
                .presentationDetents([.large])
                .sheetBackground()
        }
        .sheet(isPresented: Binding(get: { chat.showScreen }, set: { chat.showScreen = $0 })) {
            VMScreenSheet(note: chat.screenNote,
                          load: { try await RunnerClient.desktop(token: try await auth.validAccessToken()) }) {
                EmptyView()
            }
        }
        .task { demoSetup() }
        .task {
            // Say hello once, when Lumi is the one you're talking to.
            if LumiCharacter.shouldIntroduce && group == nil && companion.id == LumiCharacter.id {
                try? await Task.sleep(for: .milliseconds(DemoMode.isOn ? 300 : 900))
                meetLumi = true
            }
        }
        .task {
            // "Hey Siri, talk to Lumi" that opened the app from cold.
            if LumiCallBridge.pendingStart { startLumiCall() }
        }
        .onReceive(NotificationCenter.default.publisher(for: LumiCallBridge.startCall)) { _ in startLumiCall() }
        .sheet(isPresented: $meetLumi, onDismiss: LumiCharacter.markMet) {
            MeetLumiView(lumi: Companion.presets[0]) { meetLumi = false }
                .presentationDetents([.large])
                .sheetBackground()
        }
        .sheet(isPresented: $showPlugins) { PluginsView(connectors: connectors) }
        .alert(Text(verbatim: lockedModel?.name ?? ""),
               isPresented: Binding(get: { lockedModel != nil }, set: { if !$0 { lockedModel = nil } }),
               presenting: lockedModel) { _ in
            Button("OK", role: .cancel) {}
        } message: { m in
            Text("Included with \(m.plan ?? "Pro") and above.")
        }
        .onChange(of: chat.generating) { _, now in
            guard !now, chat.finishedAt != nil else { return }
            cheer = true
            Task {
                try? await Task.sleep(for: .seconds(2.5))
                cheer = false
            }
        }
    }

    /// The chat itself. Apart from `body` and its sheets, so the compiler
    /// gets two shorter expressions instead of one it gives up on.
    private var screen: some View {
        ZStack {
            AmbientBackground()
            VStack(spacing: 0) {
                header
                ScrollViewReader { proxy in
                    ScrollView {
                        // Lazy: only the rows on screen are built, so a long chat
                        // stays quick, and a streaming reply redraws one row.
                        LazyVStack(spacing: 14) {
                            if messages.isEmpty {
                                hello
                                if group == nil {
                                    TodayCard { nav.tab = .tasks }
                                        .padding(.horizontal, 16)
                                        .padding(.top, 10)
                                }
                            } else {
                                ForEach(items) { item in
                                  switch item {
                                  case .call(let id, let lines):
                                    CallRow(record: CallLog.shared.record(id), lines: lines) {
                                        focused = false
                                        openCall = CallRef(id: id)
                                    }
                                    .id(item.id)
                                    .background { foundMark(item.id) }
                                    .transition(.opacity.combined(with: .scale(scale: 0.96)))
                                  case .message(let m): messageRow(m)
                                  }
                                }
                            }
                            if chat.compacting == threadID {
                                CompactingRow { chat.stopReply() }.padding(.horizontal, 16).transition(.opacity)
                            }
                            Color.clear.frame(height: 4).id("bottom")
                        }
                        .padding(.bottom, 8)
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                        // Tap anywhere that isn't a button or a message to put the keyboard away.
                        .onTapGesture { focused = false }
                        .animation(Motion.settle, value: messages.isEmpty)
                        // A new bubble rises in and settles, on the same curve as the scroll.
                        .animation(reduceMotion ? nil : Motion.settle, value: messages.count)
                    }
                    .scrollDismissesKeyboard(.immediately)
                    // A reply lands whole, so scroll once, on the same curve as
                    // the bubble growing, rather than chasing every word.
                    .onChange(of: messages.last?.text.isEmpty) { _, _ in
                        toBottom(proxy, Motion.reveal)
                    }
                    .onChange(of: messages.count) { _, _ in
                        toBottom(proxy, Motion.settle)
                    }
                    // Questions, or a checklist, arrived under it.
                    .onChange(of: [messages.last?.ask?.count, messages.last?.jobSteps?.count]) { _, _ in toBottom(proxy, Motion.settle) }
                    .onChange(of: chat.compacting) { _, _ in toBottom(proxy, Motion.settle) }
                    .onChange(of: panel.isOpen) { _, open in if open { toBottom(proxy, AttachDock.motion) } }
                    .onAppear { proxy.scrollTo("bottom", anchor: .bottom) }
                    // Talking: the bar is taller than the message box, and a
                    // reply fills in word by word.
                    .onChange(of: talk == nil) { _, _ in toBottom(proxy, Motion.settle) }
                    .onChange(of: messages.last?.text) { _, _ in if talk != nil { toBottom(proxy, Motion.reveal) } }
                    .task(id: jump) { await show(jump, proxy) }
                }
                if messages.isEmpty && !focused && !panel.isOpen && group == nil { chips }
                talkOrType
                // Taps here keep the keyboard up; anywhere else puts it away.
                .keepsKeyboard("composer")
            }
            if let m = selected {
                MessageActionsOverlay(message: m, speaker: m.role == .assistant ? speaker(of: m) : nil,
                                      onReact: { e in
                                          chat.react(e, message: m.id, in: threadID)
                                          withAnimation(.easeOut(duration: 0.2)) { selected = nil }
                                      },
                                      onReply: {
                                          withAnimation(.easeOut(duration: 0.2)) { selected = nil }
                                          startReply(to: m)
                                      },
                                      onReport: {
                                          selected = nil
                                          reporting = m
                                      },
                                      onEdit: editAction(m),
                                      onRedo: redoAction(m),
                                      onClose: { withAnimation(.easeOut(duration: 0.2)) { selected = nil } })
                    .transition(.opacity)
                    .zIndex(2)
            }
        }
        .foregroundStyle(Theme.text)
    }

    /// The talk bar while you're talking, else the message box and what
    /// sits on it.
    private var talkOrType: some View {
        VStack(spacing: 0) {
            if let talk {
                TalkBar(companion: companion, group: group, members: members, call: talk, draft: $draft,
                        attachments: $attachments, attaching: $attaching, panel: panel, onEnd: endTalking)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            } else {
                if !mentionMatches.isEmpty { mentionBar }
                if editing != nil {
                    EditBar { cancelEdit() }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 6)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                if let q = replying {
                    ReplyBar(quote: q, name: name(for: q)) { withAnimation { replying = nil } }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 6)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                composer
                AttachPanelSlot(panel: panel, side: 12)
            }
        }
    }

    @ViewBuilder private func messageRow(_ m: BotMessage) -> some View {
        if m.compact == true {
            CompactMark(summary: m.raw, was: m.was, now: m.now).padding(.horizontal, 16).id(m.id)
        } else {
            bubbleRow(m)
        }
    }

    private func bubbleRow(_ m: BotMessage) -> some View {
        MessageRow(message: m, companion: speaker(of: m), showName: group != nil,
                   quoteName: m.replyTo.map(name(for:)),
                   lookingUp: chat.lookingUp && m.id == messages.last(where: { $0.role == .assistant })?.id,
                   writing: m.id == messages.last(where: { $0.role == .assistant })?.id ? chat.writingFile : nil,
                   onRetry: retry,
                   onProposal: { pid, accept in
                       chat.resolve(pid, message: m.id, companion: companion.id, accept: accept, auth: auth,
                                    model: settings.model)
                   },
                   onWatch: { chat.showScreen = true },
                   demoSwipe: DemoMode.screen == "swipe-reply" && m.id == messages.last(where: { $0.role == .assistant })?.id,
                   onSwipeReply: { startReply(to: m) },
                   onLongPress: {
                       focused = false
                       Feedback.tap(.medium)
                       withAnimation(.spring(duration: 0.3)) { selected = m }
                   },
                   onDoubleTap: {
                       Feedback.tap(.medium)
                       withAnimation(.spring(response: 0.3, dampingFraction: 0.6)) {
                           chat.react("❤️", message: m.id, in: threadID)
                       }
                   },
                   reactorName: m.botReactor.flatMap { id in companions.all.first { $0.id == id }?.name },
                   waitsForConnection: m.queued == true && !chat.generating,
                   lastWaiting: m.queued == true && m.id == messages.last(where: { $0.queued == true })?.id, threadID: threadID,
                   isLast: m.id == messages.last?.id,
                   onJob: group != nil ? nil : sendJob)
            .equatable()
            .id(m.id)
            .background { foundMark(m.id) }
            .opacity(fades(m) ? 0.45 : 1)
            .transition(rowTransition(m))
    }

    // MARK: - Parts

    /// Scrolls to the newest message. Asked again on the next frame, because
    /// the lazy list hasn't laid out a row that was just added (a sent message
    /// could stay below the screen until the reply arrived).
    private func toBottom(_ proxy: ScrollViewProxy, _ curve: Animation) {
        // A search result is being shown further up.
        guard jump == nil else { return }
        let anim = reduceMotion ? nil : curve
        withAnimation(anim) { proxy.scrollTo("bottom", anchor: .bottom) }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(40))
            withAnimation(anim) { proxy.scrollTo("bottom", anchor: .bottom) }
        }
    }

    /// Yours rises from the composer; a companion's fades and grows in.
    private func rowTransition(_ m: BotMessage) -> AnyTransition {
        guard !reduceMotion else { return .opacity }
        if m.role == .user {
            // A short rise and fade, no bounce: big moves and springy scales
            // looked jumpy next to the scroll.
            return .asymmetric(insertion: .modifier(active: Rise(y: 18, scale: 0.97, anchor: .bottomTrailing, opacity: 0),
                                                    identity: Rise(y: 0, scale: 1, anchor: .bottomTrailing, opacity: 1)),
                               removal: .opacity)
        }
        return .asymmetric(insertion: .modifier(active: Rise(y: 8, scale: 0.98, anchor: .topLeading, opacity: 0),
                                                identity: Rise(y: 0, scale: 1, anchor: .topLeading, opacity: 1)),
                           removal: .opacity)
    }

    private var mood: Mood {
        if chat.generating { return chat.talking ? .talking : .thinking }
        if cheer { return .happy }
        if focused || !draft.isEmpty { return .listening }
        let hour = Calendar.current.component(.hour, from: Date())
        if hour >= 23 || hour < 5 { return .sleepy }
        return .idle
    }

    private var header: some View {
        HStack(spacing: 10) {
            Button { nav.showCompanions(true) } label: {
                HStack(spacing: 6) {
                    if group != nil {
                        GroupFaces(members: members, size: 24)
                    } else if !messages.isEmpty {
                        // Its face still shows what it's doing: listening, thinking, talking.
                        AvatarView(companion: companion, mood: mood, size: 36)
                            .padding(.trailing, 2)
                            .accessibilityHidden(true)
                            .transition(reduceMotion ? .opacity : .scale(scale: 0.5).combined(with: .opacity))
                    }
                    Text(verbatim: title).font(.system(size: 19, weight: .semibold)).lineLimit(1)
                    Image(systemName: "chevron.down").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.muted)
                }
            }
            .buttonStyle(PressableStyle())
            .accessibilityHint(Text("Switch companion"))
            Spacer()
            if let p = account.usedPercent {
                Text(verbatim: "\(p)%")
                    .font(.system(size: 13, weight: .medium).monospacedDigit())
                    .foregroundStyle(Theme.muted)
                    .accessibilityLabel(Text("Today's usage \(p) percent"))
            }
            Menu {
                if chat.generating {
                    Button { chat.stopReply() } label: { Label("Stop response", systemImage: "stop.circle") }
                    Divider()
                }
                if group == nil {
                    Button { checkIn("morning") } label: { Label("Morning brief", systemImage: "sun.max") }
                    Button { checkIn("evening") } label: { Label("Evening check-in", systemImage: "moon.stars") }
                    Divider()
                }
                Button { searching = true } label: { Label("Search chats", systemImage: "magnifyingglass") }
                Button { showHistory = true } label: {
                    Label("Call history", systemImage: "phone.arrow.down.left")
                }
                Divider()
                Button(role: .destructive) { chat.clear(threadID) } label: {
                    Label("Clear this chat", systemImage: "trash")
                }
            } label: {
                Image(systemName: "ellipsis").circleButton()
            }
            .accessibilityLabel(Text("More"))
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 4)
        .animation(reduceMotion ? nil : Motion.settle, value: messages.isEmpty)
        .sheet(isPresented: $searching) {
            ChatSearchView { hit in open(hit) }
                .environment(chat)
                .environment(companions)
                .presentationDetents([.large])
                .sheetBackground()
        }
        .onChange(of: threadID) { _, _ in
            if editing != nil { cancelEdit() }
            panel.close()
            endTalking()
        }
        // Leaving the chat ends the talk: nothing listens out of sight.
        .onChange(of: nav.tab) { _, tab in if tab != .bot { endTalking(); panel.close() } }
        .onChange(of: AppLock.shared.locked) { _, locked in
            if !locked && LumiCallBridge.pendingStart { startLumiCall() }
        }
    }

    /// An empty chat: the companion (or the group's faces) and one line.
    private var hello: some View {
        VStack(spacing: 14) {
            if group != nil {
                HStack(spacing: -16) {
                    ForEach(members) { m in
                        AvatarView(companion: m, mood: groupMood(m), size: 88)
                    }
                }
            } else {
                AvatarView(companion: companion, mood: mood, size: 132)
            }
            Text(greeting)
                .font(.system(size: 22, weight: .semibold))
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
        }
        .padding(.top, 36)
        .padding(.bottom, 8)
    }

    /// In a group, the one writing right now talks; the others listen.
    private func groupMood(_ m: Companion) -> Mood {
        guard chat.generating else { return mood == .listening ? .listening : .idle }
        let writing = messages.last?.speaker
        if writing == m.id { return chat.talking ? .talking : .thinking }
        return .listening
    }

    private var greeting: String {
        if let group { return String(localized: "\(group.name) is here. Say hi to everyone.") }
        let hour = Calendar.current.component(.hour, from: Date())
        let name = auth.displayName
        if companion.id == LumiCharacter.id { return LumiCharacter.greeting(name: name) }
        switch hour {
        case 5..<12: return String(localized: "Morning, \(name). What's first?")
        case 12..<18: return String(localized: "Hey \(name), how's the day going?")
        case 18..<23: return String(localized: "Evening, \(name). Want to wrap up today?")
        default: return String(localized: "Still up, \(name)? I'm here.")
        }
    }

    /// Two suggestions that fit the time of day. The rest is in the ⋯ menu,
    /// and what's on your list is in the card above.
    private var chips: some View {
        HStack(spacing: 8) {
            if Calendar.current.component(.hour, from: Date()) < 17 {
                chip("Plan my day", "sun.max") { checkIn("morning") }
            } else {
                chip("How was today?", "moon.stars") { checkIn("evening") }
            }
            chip("Remind me to…", "bell") {
                draft = String(localized: "Remind me to ")
                focused = true
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 16)
        .padding(.bottom, 10)
    }

    private func chip(_ title: LocalizedStringKey, _ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon).pill()
        }
        .buttonStyle(PressableStyle())
    }

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty
    }

    /// Tag a companion: the group's companions that match what you typed after @.
    private var mentionBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(mentionMatches) { c in
                    Button { insertMention(c) } label: {
                        HStack(spacing: 6) {
                            AvatarView(companion: c, mood: .idle, size: 22, animate: false)
                            Text(verbatim: "@" + c.name).font(.system(size: 15, weight: .medium))
                        }
                        .padding(.leading, 6).padding(.trailing, 12).padding(.vertical, 6)
                        .background(Capsule().fill(Theme.surface))
                        .overlay(Capsule().strokeBorder(Theme.edge))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text("Tag \(c.name)"))
                }
            }
            .padding(.horizontal, 14)
        }
        .padding(.bottom, 8)
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Skills only apply to one-to-one chats; group replies don't use them.
            if group == nil, let skill = BotSkill.key(settings.skill) {
                Button { settings.skill = "" } label: {
                    HStack(spacing: 6) {
                        Image(systemName: skill.icon).font(.system(size: 12, weight: .semibold))
                        Text(verbatim: skill.label).font(.system(size: 13, weight: .medium))
                        Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Theme.muted)
                    }
                    .foregroundStyle(Theme.accent)
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .background(Theme.accent.opacity(0.12), in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Turn off \(skill.label)")
                .padding(.horizontal, 12)
                .padding(.top, 8)
            }
            if !attachments.isEmpty || attaching {
                AttachTray(attachments: $attachments, busy: attaching)
                    .padding(.horizontal, 12)
                    .padding(.top, 6)
            }
            line
        }
        .glass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .background {
            if settings.effort == .ultra {
                UltraAura(shape: RoundedRectangle(cornerRadius: 24, style: .continuous), strength: 0.7)
                    .transition(.opacity)
            }
        }
        .overlay(alignment: .topLeading) { menus }
        .zIndex(1)
        .overlay(alignment: .top) {
            if let problem = dictation.problem ?? chat.compactNote {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .glass(Capsule())
                    .offset(y: -40)
                    .onTapGesture { dictation.problem = nil; chat.compactNote = nil }
            }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .closesMenuOutside(menuOpen || modelsOpen || contextOpen, close: closeMenu)
        // Out here, so the glass opens up together with what's in it.
        .animation(MenuLook.keyboard(reduceMotion), value: expanded)
        .animation(.easeOut(duration: 0.35), value: settings.effort == .ultra)
        .sensoryFeedback(trigger: menuOpen || modelsOpen || contextOpen) { _, _ in settings.haptics ? .impact(weight: .light) : nil }
        .onChange(of: focused) { _, on in if on { closeMenu() } }
        .onChange(of: draft) { _, _ in chat.typing(canSend, in: threadID) }
        .onChange(of: attachments.count) { _, _ in chat.typing(canSend, in: threadID) }
        .onDisappear { dictation.cancel() }
        // Why /compact did nothing: gone again after a moment.
        .task(id: chat.compactNote) {
            guard chat.compactNote != nil else { return }
            try? await Task.sleep(for: .seconds(5))
            if !Task.isCancelled { chat.compactNote = nil }
        }
    }

    // MARK: - + menu

    private var menuAnimation: Animation { MenuLook.motion(reduceMotion) }

    /// What hangs over the message box: the + menu, the models or the / list.
    private var menus: some View {
        MenuPerch {
            if menuOpen {
                PlusMenu(attachments: attachments,
                         onPlugins: group == nil ? { after { showPlugins = true } } : nil,
                         onScreen: group == nil && (RunnerClient.isConfigured || DemoMode.isOn) ? { after { chat.showScreen = true } } : nil,
                         onPick: { pick($0) })
                    .transition(.menuGrow(still: reduceMotion))
            } else if modelsOpen {
                ModelMenu(choices: modelChoices, current: settings.modelInfo.id,
                          effort: Binding(get: { settings.effort }, set: { settings.effort = $0 }),
                          onPick: pickModel)
                    .keepsKeyboard("add-menu")
                    .transition(.menuGrow(still: reduceMotion))
            } else if contextOpen, let context {
                ContextMenuCard(estimate: context, busy: chat.generating || chat.pause != nil) { closeMenu(); compact("") }
                    .keepsKeyboard("add-menu")
                    .transition(.menuGrow(still: reduceMotion))
            } else if slashOpen {
                slashMenu.transition(.opacity.combined(with: .scale(scale: 0.97, anchor: .bottomLeading)))
            }
        }
        .animation(.easeOut(duration: 0.15), value: slashOpen)
    }

    private func closeMenu() {
        guard menuOpen || modelsOpen || contextOpen else { return }
        withAnimation(menuAnimation) {
            menuOpen = false
            modelsOpen = false
            contextOpen = false
        }
    }

    /// Closes the menu, then opens something once it has gone.
    private func after(_ open: @escaping () -> Void) {
        closeMenu()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: open)
    }

    private func plusTapped() {
        if panel.isOpen { panel.close(); return }
        // The whole menu doesn't fit above the keyboard on a small iPhone.
        if !menuOpen { stayOpen = expanded; focused = false }
        withAnimation(menuAnimation) {
            modelsOpen = false
            contextOpen = false
            menuOpen.toggle()
        }
    }

    private func modelTapped() {
        panel.close()
        if !modelsOpen { focused = false }
        withAnimation(menuAnimation) {
            menuOpen = false
            contextOpen = false
            modelsOpen.toggle()
        }
    }

    // MARK: - Context window

    /// What this chat takes of the model's window; nil in an empty chat.
    private var context: ContextEstimate? {
        let uses = settings.useConnectors && account.canUse(space: "connectors") ? connectors.count : 0
        return chat.context(threadID, companion: members.first ?? companion, settings: settings, todos: todos, connectors: uses)
    }

    private func contextTapped() {
        panel.close()
        if !contextOpen { focused = false }
        withAnimation(menuAnimation) {
            menuOpen = false
            modelsOpen = false
            contextOpen.toggle()
        }
    }

    private func compact(_ focus: String) {
        let names: [String: String] = Dictionary(members.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        withAnimation(reduceMotion ? nil : Motion.settle) {
            chat.compact(threadID, focus: focus, companion: companion, settings: settings, todos: todos, names: names,
                         auth: auth, account: account)
        }
    }

    private var modelChoices: [ModelChoice] {
        BotSettings.models.map { m in
            ModelChoice(id: m.id, name: m.shortName, summary: m.summary, cost: m.cost, more: m.more,
                        plan: account.canUse(model: m.id) ? nil : Plans.cheapest(forModel: m.id).label)
        }
    }

    private func pickModel(_ m: ModelChoice) {
        closeMenu()
        if m.plan == nil { settings.model = m.id } else { lockedModel = m }
    }

    // MARK: - The message box

    /// The box opened up: while you type, or with something in it.
    private var expanded: Bool {
        focused || !draft.isEmpty || !attachments.isEmpty || attaching || editing != nil || modelsOpen || (menuOpen && stayOpen)
    }

    /// The text and the buttons, as in the main app: one line at rest, and
    /// when you tap it the text gets the whole width with the buttons under
    /// it. One text field in both shapes, so opening up keeps the keyboard.
    private var line: some View {
        ZStack(alignment: .bottom) {
            TextField(String(localized: "Message \(title)"), text: $draft, prompt: .hint("Message \(title)"), axis: .vertical)
                .lineLimit(1...6)
                .focused($focused)
                .font(.system(size: 16))
                .submitLabel(.send)
                .onSubmit { send(draft); focused = true }
                .onChange(of: dictation.text) { _, said in
                    guard dictation.listening || !said.isEmpty else { return }
                    let base = draftBeforeDictation.trimmingCharacters(in: .whitespaces)
                    draft = base.isEmpty ? said : base + " " + said
                }
                .padding(.vertical, 13)
                .padding(.leading, expanded ? 16 : 52)
                .padding(.trailing, expanded ? 16 : context == nil ? 92 : 128)
                .padding(.bottom, expanded ? 38 : 0)
            HStack(alignment: .bottom, spacing: 4) {
                AttachButton(attachments: $attachments, busy: $attaching, trigger: $attachTrigger,
                             panel: panel, onTap: plusTapped) {
                    Icon("plus", size: 21)
                        .foregroundStyle(Theme.text)
                        .rotationEffect(.degrees(menuOpen || panel.isOpen ? 45 : 0))
                        .frame(width: 38, height: 38)
                        .background(Circle().fill(Theme.surface))
                        .contentShape(Circle())
                }
                // Always there and only faded: a chip that appeared with the
                // box still closed would show below it for a moment.
                ModelChip(name: settings.modelInfo.shortName, effort: settings.effort, action: modelTapped)
                    .scaleEffect(expanded || reduceMotion ? 1 : 0.85, anchor: .leading)
                    .opacity(expanded ? 1 : 0)
                    .allowsHitTesting(expanded)
                    .accessibilityHidden(!expanded)
                Spacer(minLength: 0)
                if let context { ContextRing(estimate: context, side: 36, action: contextTapped) }
                micButton
                sendOrTalk
            }
            .padding(5)
        }
    }

    private var micButton: some View {
        Button { toggleDictation() } label: {
            Icon("mic", size: 20)
                .foregroundStyle(dictation.listening ? Color.red : Theme.textSecondary)
                .frame(width: 38, height: 38)
                .background(Circle().fill(dictation.listening ? Color.red.opacity(0.15) : Color.clear))
                .contentShape(Circle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(Text(dictation.listening ? "Stop dictating" : "Dictate"))
    }

    /// With something written it's Send, also while a reply is being written
    /// (stopping one is in the ⋯ menu). With an empty box it's the voice button.
    private var sendOrTalk: some View {
        let talks = !canSend
        let off = talks && (chat.generating || chat.pause != nil)
        return Button { if talks { startTalking() } else { send(draft) } } label: {
            Image(systemName: talks ? "waveform" : "arrow.up")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(.white)
                .symbolEffect(.bounce.up, options: .speed(1.4), value: sendBounce)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 38, height: 38)
                .background(Circle().fill(Theme.gradient))
                .opacity(off ? 0.4 : 1)
        }
        .buttonStyle(PressableStyle())
        .disabled(off)
        .animation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.65), value: talks)
        .accessibilityLabel(talks ? Text("Talk to \(title)") : Text("Send"))
    }

    // MARK: - / skills

    /// Skills matching what's typed after a leading "/" (one word), in one-to-one chats.
    private var slashMatches: [BotSkill] {
        guard group == nil, draft.hasPrefix("/"), !draft.contains(" "), !draft.contains("\n") else { return [] }
        let q = String(draft.dropFirst()).lowercased()
        return q.isEmpty ? BotSkill.all : BotSkill.all.filter { $0.label.lowercased().contains(q) || $0.key.contains(q) }
    }

    /// /compact is a command, not a skill: only in a chat that has something in it.
    private var offersCompact: Bool {
        guard draft.hasPrefix("/"), !messages.isEmpty else { return false }
        return "/compact".hasPrefix(draft.lowercased())
    }

    private var slashOpen: Bool { offersCompact || !slashMatches.isEmpty }

    /// Typing / in the box: the skills, narrowed as you type; picking one
    /// turns it on and clears the /word.
    private var slashMenu: some View {
        SlashMenu(count: slashMatches.count + (offersCompact ? 1 : 0)) {
            if offersCompact {
                MenuRow(Text(verbatim: "/compact"), icon: "compact", detail: String(localized: "Shorten this chat")) {
                    draft = ""
                    compact("")
                }
            }
            ForEach(slashMatches) { s in
                MenuRow(Text(verbatim: s.label), icon: PluginTopic.icon(s.topic), checked: settings.skill == s.key) {
                    settings.skill = s.key
                    draft = ""
                }
            }
        }
    }

    /// Camera, Photos or Files: close the menu, then open the picker.
    private func pick(_ source: AttachSource) {
        closeMenu()
        // Photos and the camera come up as the menu goes; the file picker waits for it.
        guard source == .files else { attachTrigger = source; return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { attachTrigger = source }
    }

    private func toggleDictation() {
        if dictation.listening { dictation.stop(); return }
        draftBeforeDictation = draft
        dictation.problem = nil
        let langs = settings.listeningLanguages
        let preferred = settings.resolvedCallLanguage
        Task { await dictation.start(languages: langs, preferred: preferred) }
    }

    // MARK: - Actions

    /// Quote a message above the composer (hold menu's Reply, or a swipe left).
    private func startReply(to m: BotMessage) {
        if editing != nil { cancelEdit() }
        let who: String? = m.role == .assistant ? speaker(of: m).name : nil
        withAnimation(.spring(duration: 0.3)) {
            replying = .init(id: m.id, role: m.role, text: String(m.text.prefix(200)), name: who)
        }
        focused = true
    }

    // MARK: - Edit, redo and search

    /// Your words go back in the box; what was there comes back after.
    private func startEdit(_ m: BotMessage) {
        draftBeforeEdit = draft
        withAnimation(.spring(duration: 0.3)) {
            replying = nil
            editing = m
        }
        draft = m.text
        focused = true
    }

    private func cancelEdit() {
        withAnimation(.easeOut(duration: 0.2)) { editing = nil }
        draft = draftBeforeEdit
        draftBeforeEdit = ""
    }

    /// Send while changing a message: the message changes and its reply is
    /// written again. The same words close the edit and change nothing.
    private func finishEdit(_ m: BotMessage, _ t: String) {
        let files = attachments
        // The chat moved on while you were typing (a call, Siri): keep your words.
        guard chat.canEdit(m.id, in: threadID) else {
            withAnimation(.easeOut(duration: 0.2)) { editing = nil }
            return
        }
        cancelEdit()
        guard t != m.text || !files.isEmpty else { return }
        attachments = []
        Feedback.tap(.light)
        sendBounce += 1
        if let group {
            chat.editGroup(m.id, text: t, adding: files, group: group, members: members, settings: settings, todos: todos,
                           auth: auth, account: account)
        } else {
            chat.edit(m.id, text: t, adding: files, companion: companion, settings: settings, todos: todos,
                      auth: auth, account: account)
        }
    }

    private func redo(_ m: BotMessage) {
        if editing != nil { cancelEdit() }
        if let group {
            chat.redoGroup(m.id, group: group, members: members, settings: settings, todos: todos, auth: auth, account: account)
        } else {
            chat.redo(m.id, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
        }
    }

    /// Edit and Try again in the hold menu, where they apply.
    private func editAction(_ m: BotMessage) -> (() -> Void)? {
        guard chat.canEdit(m.id, in: threadID) else { return nil }
        return {
            withAnimation(.easeOut(duration: 0.2)) { selected = nil }
            startEdit(m)
        }
    }

    private func redoAction(_ m: BotMessage) -> (() -> Void)? {
        guard chat.canRedo(m.id, in: threadID) else { return nil }
        return {
            withAnimation(.easeOut(duration: 0.2)) { selected = nil }
            redo(m)
        }
    }

    /// While you change a message, the replies it will replace are dimmed.
    private func fades(_ m: BotMessage) -> Bool {
        guard editing != nil, m.role == .assistant else { return false }
        return chat.canRedo(m.id, in: threadID)
    }

    private func open(_ hit: ChatHit) {
        searching = false
        focused = false
        if hit.isGroup {
            companions.activeGroupID = hit.thread
        } else {
            companions.activeGroupID = nil
            companions.activeID = hit.thread
        }
        jump = hit.message.call.map { "call-" + $0 } ?? hit.message.id
    }

    /// Scroll to a search result once the sheet is gone and the right chat is
    /// on screen, and tint the row for a moment.
    private func show(_ id: String?, _ proxy: ScrollViewProxy) async {
        guard let id else { return }
        try? await Task.sleep(for: .milliseconds(450))
        guard !Task.isCancelled else { return }
        // Twice, like toBottom: the lazy list only knows a far row's place
        // once the rows around it have been laid out.
        proxy.scrollTo(id, anchor: .center)
        try? await Task.sleep(for: .milliseconds(80))
        withAnimation(reduceMotion ? nil : Motion.settle) {
            proxy.scrollTo(id, anchor: .center)
            found = id
        }
        try? await Task.sleep(for: .seconds(1.8))
        withAnimation(.easeOut(duration: 0.5)) { found = nil }
        jump = nil
    }

    @ViewBuilder private func foundMark(_ id: String) -> some View {
        if found == id {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(Theme.accent.opacity(0.16))
                .padding(.horizontal, 6)
                .padding(.vertical, -6)
                .transition(.opacity)
        }
    }

    private func send(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let m = editing {
            guard !attaching, !t.isEmpty || m.hasAttachments || !attachments.isEmpty else { return }
            dictation.cancel()
            finishEdit(m, t)
            return
        }
        // While a reply is being written this still sends: the message waits
        // in the chat and the next reply answers it.
        guard !t.isEmpty || !attachments.isEmpty, !attaching else { return }
        panel.close()
        if attachments.isEmpty, let focus = ContextWindow.command(t) {
            draft = ""
            compact(focus)
            return
        }
        let files = attachments
        let quote = replying
        dictation.cancel()
        Feedback.tap(.light)
        sendBounce += 1
        draft = ""
        draftBeforeDictation = ""
        attachments = []
        replying = nil
        if let group {
            chat.sendGroup(t, attachments: files, group: group, members: members, replyTo: quote,
                           settings: settings, auth: auth, account: account)
        } else {
            chat.send(t, attachments: files, replyTo: quote, companion: companion, settings: settings, todos: todos,
                      auth: auth, account: account)
        }
    }

    /// A tap on the questions or on "Keep going" (JobCards).
    private func sendJob(_ text: String, _ jobs: JobsLeft?) {
        guard !chat.generating, editing == nil else { return }
        Feedback.tap(.light)
        chat.send(text, jobs: jobs, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
    }

    private func retry() {
        if let group {
            chat.retryGroup(group: group, members: members, settings: settings, auth: auth, account: account)
        } else {
            chat.retry(companion: companion, settings: settings, todos: todos, auth: auth, account: account)
        }
    }

    /// Screenshot mode opens the menu, the reply bar or the report sheet.
    /// Screen recordings: the message box, the + menu up to Ultra Brain, or
    /// the companions coming out, a few times over.
    private func playDemo() {
        Task {
            func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
            await wait(2)
            for _ in 0..<3 {
                switch DemoMode.screen {
                case "anim-focus":
                    focused = true
                    await wait(1.8)
                    focused = false
                case "anim-plus":
                    settings.effort = .medium
                    withAnimation(menuAnimation) { menuOpen = true }
                    await wait(1)
                    for level in [Effort.high, .xhigh, .ultra] {
                        settings.effort = level
                        await wait(level == .ultra ? 2.6 : 0.8)
                    }
                    closeMenu()
                default:
                    nav.showCompanions(true)
                    await wait(1.6)
                    nav.showCompanions(false)
                }
                await wait(1.3)
            }
        }
    }

    private func demoSetup() {
        guard DemoMode.isOn else { return }
        let lastReply = messages.last { $0.role == .assistant }
        switch DemoMode.screen {
        case "message-actions", "emoji-picker": selected = lastReply
        case "message-actions-mine": selected = messages.last { $0.role == .user }
        case "edit-message":
            if let m = messages.last(where: { $0.role == .user }) { startEdit(m) }
        case "edit-demo":
            // Change what you said, then ask for another version of the reply.
            Task {
                try? await Task.sleep(for: .seconds(1.2))
                guard let m = messages.last(where: { $0.role == .user }) else { return }
                startEdit(m)
                try? await Task.sleep(for: .seconds(1.4))
                draft = "ugh ok. also remind me to buy a gift for dad before the weekend"
                try? await Task.sleep(for: .seconds(1.2))
                send(draft)
                focused = false
                try? await Task.sleep(for: .seconds(4.5))
                if let r = messages.last, r.role == .assistant { redo(r) }
            }
        case "search-jump":
            Task {
                try? await Task.sleep(for: .seconds(1))
                if let hit = ChatSearch.find("istanbul", in: chat.threads, companions: companions).first { open(hit) }
            }
        case "report": reporting = lastReply
        case "group-mention": draft = "@"
        case "chat-typing": focused = true
        case "attach-ultra", "attach-thinking-max": settings.effort = .ultra
        case "anim-focus", "anim-plus", "anim-companions": playDemo()
        case "composer-mic":
            draftBeforeDictation = ""
            dictation.demo("remind me to call mum at six")
        case "call", "call-thai", "call-auto", "call-added", "call-quiet", "call-loud", "call-island", "call-ringing", "call-menu", "group-call": startTalking()
        #if DEBUG
        case "selftest": SelfTest.run(chat: chat, todos: todos, companions: companions)
        #endif
        case "icon-live":
            Task {
                try? await Task.sleep(for: .seconds(1.5))
                try? await UIApplication.shared.setAlternateIconName("AppIcon-Frosted")
            }
        case "send-queue":
            // Two in a row, then another while the reply is still being written.
            Task {
                try? await Task.sleep(for: .seconds(1.2))
                sendBounce += 1
                chat.demoSend("ok im up", to: threadID, more: true)
                try? await Task.sleep(for: .seconds(0.8))
                sendBounce += 1
                chat.demoSend("what should I do first today?", to: threadID)
                try? await Task.sleep(for: .seconds(1.0))
                draft = "also skip the gym?"
                try? await Task.sleep(for: .seconds(0.7))
                draft = ""
                sendBounce += 1
                chat.demoSend("also skip the gym?", to: threadID)
            }
        case "search-demo":
            Task {
                try? await Task.sleep(for: .seconds(1.2))
                sendBounce += 1
                chat.demoSend("can u pull up the sonnet 5.6 benchmarks", to: threadID,
                              answer: "Sonnet 5.6 is out, Anthropic shipped it this month. Their announcement has the benchmark table, and it's a clear step up from 5.5 on coding and agent tasks. Want the link?",
                              searching: true)
            }
        case "send-demo":
            Task {
                try? await Task.sleep(for: .seconds(1.5))
                draft = "what should I do first today?"
                try? await Task.sleep(for: .seconds(0.8))
                draft = ""
                sendBounce += 1
                chat.demoSend("what should I do first today?", to: threadID)
            }
        case "reply-compose":
            if let m = lastReply {
                replying = .init(id: m.id, role: .assistant, text: String(m.text.prefix(200)), name: group == nil ? nil : speaker(of: m).name)
            }
        default: break
        }
    }

    private func checkIn(_ kind: String) {
        guard !chat.generating else { return }
        chat.checkIn(kind, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
    }
}

/// What's on today, shown before the first message. Tap it to open Tasks.
private struct TodayCard: View {
    @Environment(TodoStore.self) private var todos
    let onOpen: () -> Void

    var body: some View {
        let due = todos.overdue + todos.today
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Today").font(.system(size: 15, weight: .semibold))
                    Spacer()
                    if due.count > 3 {
                        Text(verbatim: "\(due.count)")
                            .font(.system(size: 13, weight: .medium)).monospacedDigit()
                            .foregroundStyle(Theme.muted)
                    }
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.muted)
                }
                if due.isEmpty {
                    Text("Nothing due today.")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.textSecondary)
                } else {
                    ForEach(due.prefix(3)) { item in
                        HStack(spacing: 10) {
                            Image(systemName: "circle")
                                .foregroundStyle(item.isOverdue() ? Theme.danger : Theme.accent)
                            Text(verbatim: item.title).font(.system(size: 15)).lineLimit(1)
                            Spacer()
                            if let d = item.dueText {
                                Text(verbatim: d)
                                    .font(.system(size: 13))
                                    .foregroundStyle(item.isOverdue() ? Theme.danger : Theme.muted)
                            }
                        }
                    }
                }
            }
            .padding(16)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(PressableStyle())
        .accessibilityHint(Text("Opens Tasks"))
    }
}

/// One message: yours on the right, the companion's on the left with a
/// small avatar, what it changed on your list under it, and errors with
/// a retry.
struct MessageRow: View {
    let message: BotMessage
    /// Who wrote it (in a group, the companion who spoke).
    let companion: Companion
    /// Group chats show each companion's name over its line.
    var showName = false
    /// Who wrote the message this one replies to.
    var quoteName: String? = nil
    /// The server is searching the web for this reply.
    var lookingUp = false
    /// The file being written in this reply.
    var writing: String? = nil
    var onRetry: () -> Void = {}
    /// Add (true) or Not now (false) on a proposed calendar event,
    /// reminder, alarm or timer.
    var onProposal: (String, Bool) -> Void = { _, _ in }
    /// Watch on a screen task: open the VM's live screen.
    var onWatch: () -> Void = {}
    /// Screenshot mode: show this one pulled to the left.
    var demoSwipe = false
    /// Swipe a message left to reply to it.
    var onSwipeReply: (() -> Void)? = nil
    /// Hold a message for reactions, Reply, Copy and Report.
    var onLongPress: (() -> Void)? = nil
    /// Double-tap a message to heart it.
    var onDoubleTap: (() -> Void)? = nil
    /// The companion who reacted to your message, for its badge.
    var reactorName: String? = nil
    /// Messages here wait for a connection, not for the reply before them.
    var waitsForConnection = false
    /// The newest of the messages that wait: it says so for all of them.
    var lastWaiting = false
    var threadID = ""
    /// Nothing was said after it: its questions wait for a tap, and a
    /// checklist with something left can go on.
    var isLast = false
    /// A tap on the questions or the checklist, sent as a message of yours.
    var onJob: ((String, JobsLeft?) -> Void)? = nil

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Still being written: a reply lands whole.
    private var writes: Bool { message.text.isEmpty && message.error == nil && message.ask == nil }

    /// The bubble's hold gesture: only on finished, error-free messages.
    private var holdable: Bool { onLongPress != nil && message.error == nil && !message.text.isEmpty }
    /// "@Nova" in the accent colour, light enough to read on your bubble.
    static func tagged(_ text: String) -> AttributedString {
        var a = AttributedString(text)
        guard text.contains("@") else { return a }
        var from = text.startIndex
        while let r = text.range(of: #"@[\p{L}\p{N}]+"#, options: .regularExpression, range: from..<text.endIndex) {
            if let lo = AttributedString.Index(r.lowerBound, within: a), let hi = AttributedString.Index(r.upperBound, within: a) {
                a[lo..<hi].foregroundColor = Theme.onBubble
                a[lo..<hi].font = .system(size: 16, weight: .semibold)
            }
            from = r.upperBound
        }
        return a
    }

    /// What was said aloud starts with a small voice icon.
    private func voiced(_ text: Text) -> Text {
        guard message.voice == true else { return text }
        return Text(Image(systemName: "waveform")).font(.system(size: 13, weight: .semibold))
            .foregroundColor(Theme.muted) + Text(verbatim: " ") + text
    }

    private var swipeable: Bool { onSwipeReply != nil && message.error == nil && !message.text.isEmpty }

    var body: some View {
        if message.checkIn != nil {
            Label(message.text, systemImage: message.checkIn == "evening" ? "moon.stars" : "sun.max")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Capsule().fill(Theme.elevated))
                .frame(maxWidth: .infinity)
                .padding(.top, 4)
        } else if message.role == .user {
            HStack {
                Spacer(minLength: 56)
                VStack(alignment: .trailing, spacing: 6) {
                    if let q = message.replyTo {
                        QuoteView(quote: q, name: quoteName ?? "")
                    }
                    if let files = message.attachments, !files.isEmpty {
                        BotAttachments(attachments: files)
                    }
                    if !message.text.isEmpty {
                        voiced(Text(Self.tagged(message.text)))
                            .font(.system(size: 16))
                            .padding(.horizontal, 14)
                            .padding(.vertical, 9)
                            .background(Theme.bubble, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                            .onTapGesture(count: 2) { if holdable { onDoubleTap?() } }
                            .onLongPressGesture(minimumDuration: 0.35) { if holdable { onLongPress?() } }
                            .overlay(alignment: .bottomLeading) {
                                if message.reaction != nil || message.botReaction != nil {
                                    HStack(spacing: 4) {
                                        if let b = message.botReaction { ReactionBadge(emoji: b, by: reactorName) }
                                        if let r = message.reaction { ReactionBadge(emoji: r) }
                                    }
                                    .offset(x: -10, y: 12)
                                    .transition(.scale.combined(with: .opacity))
                                }
                            }
                            .padding(.bottom, message.reaction == nil && message.botReaction == nil ? 0 : 10)
                    }
                    if message.queued == true && waitsForConnection {
                        // The last one says it for all of them.
                        if message.replyId != nil { HeldMessageNote(thread: threadID) }
                    } else if message.queued == true && lastWaiting {
                        // Sent while the companion was still answering.
                        Label(showName ? String(localized: "Waiting for the round to end")
                                       : String(localized: "\(companion.name) answers this next"),
                              systemImage: "clock")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(Theme.muted)
                            .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .top)))
                    }
                }
                .animation(reduceMotion ? .easeOut(duration: 0.15) : Motion.settle, value: message.queued)
            }
            .padding(.horizontal, 14)
            .modifier(SwipeToReply(enabled: swipeable, demo: demoSwipe, onReply: { onSwipeReply?() }))
        } else {
            HStack(alignment: .top, spacing: 8) {
                // One to one, the header already shows who this is.
                if showName {
                    AvatarView(companion: companion, mood: .idle, size: 30, animate: false)
                        .padding(.top, 2)
                }
                VStack(alignment: .leading, spacing: 6) {
                    if showName {
                        Text(verbatim: companion.name)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Theme.muted)
                    }
                    if let steps = message.steps, !steps.isEmpty {
                        ActivityRow(steps: steps, live: message.text.isEmpty && message.error == nil)
                    }
                    if !message.text.isEmpty || writes {
                        // One bubble: the typing dots while the reply is written,
                        // then it grows to fit and the whole reply fades up into it.
                        ZStack(alignment: .topLeading) {
                            if message.text.isEmpty {
                                TypingDots()
                                    .transition(.opacity.animation(.easeOut(duration: 0.12)))
                            } else {
                                voiced(Text(verbatim: message.text))
                                    .font(.system(size: 16))
                                    .fixedSize(horizontal: false, vertical: true)
                                    // The reply is written line by line, top to bottom.
                                    .transition(reduceMotion ? .opacity : .writeIn)
                            }
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(Theme.companionBubble(companion, inGroup: showName),
                                    in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                        .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                        .onTapGesture(count: 2) { if holdable { onDoubleTap?() } }
                        .onLongPressGesture(minimumDuration: 0.35) { if holdable { onLongPress?() } }
                        .overlay(alignment: .bottomTrailing) {
                            if let r = message.reaction {
                                ReactionBadge(emoji: r).offset(x: 10, y: 12)
                                    .transition(.scale.combined(with: .opacity))
                            }
                        }
                        .padding(.bottom, message.reaction == nil ? 0 : 10)
                        .animation(reduceMotion ? .easeOut(duration: 0.2) : Motion.reply(message.text), value: message.text.isEmpty)
                        if lookingUp && message.text.isEmpty && (message.steps ?? []).isEmpty {
                            ShimmerLabel(text: String(localized: "Looking it up"), icon: "globe")
                                .transition(.opacity)
                        } else if let writing, message.text.isEmpty {
                            ShimmerLabel(text: String(localized: "Writing \(writing)"), icon: "doc.text")
                                .transition(.opacity)
                        }
                        if message.reported == true {
                            Label("Reported", systemImage: "flag.fill")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(Theme.muted)
                        }
                    }
                    ForEach(message.notes ?? [], id: \.self) { note in
                        Label(note, systemImage: note == ChatStore.memoryNote ? "lightbulb.fill"
                              : note.hasPrefix(String(localized: "Done: ")) ? "checkmark.circle.fill" : "plus.circle.fill")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.accent)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Capsule().fill(Theme.accent.opacity(0.12)))
                    }
                    ForEach(message.made ?? []) { MadeFileCard(file: $0, message: message.id, thread: threadID) }
                    if let job = message.work { WorkCard(job: job, message: message.id) }
                    JobCards(id: message.id, ask: message.ask, asking: message.asking == true, steps: message.jobSteps, live: writes,
                             last: isLast && !writes && onJob != nil, onSend: { onJob?($0, $1) })
                    ForEach(message.proposals ?? []) { p in
                        ProposalCard(proposal: p, onAnswer: { onProposal(p.id, $0) }, onWatch: onWatch)
                    }
                    if let e = message.error {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(verbatim: e.title).font(.system(size: 14, weight: .semibold))
                            Text(verbatim: e.detail).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                            Button("Try again", action: onRetry)
                                .buttonStyle(GhostButtonStyle())
                        }
                        .padding(12)
                        .card(radius: 14)
                    }
                }
                Spacer(minLength: 40)
            }
            .padding(.horizontal, 14)
            .modifier(SwipeToReply(enabled: swipeable, demo: demoSwipe, onReply: { onSwipeReply?() }))
        }
    }
}

/// A group's companions, overlapping, for headers and lists.
struct GroupFaces: View {
    let members: [Companion]
    var size: CGFloat = 28

    var body: some View {
        HStack(spacing: -size * 0.35) {
            ForEach(members.prefix(4)) { m in
                AvatarView(companion: m, mood: .idle, size: size, animate: false)
                    .background(Circle().fill(Theme.background).padding(-1.5))
            }
        }
        .accessibilityHidden(true)
    }
}

/// A change the companion proposed for the phone. Nothing is added until
/// you tap Add; the card then shows what happened.
struct ProposalCard: View {
    let proposal: DeviceProposal
    var onAnswer: (Bool) -> Void
    /// Screen tasks: open the VM's live screen.
    var onWatch: () -> Void = {}

    var body: some View {
        if let step = proposal.activity {
            activity(step)
        } else {
            card
        }
    }

    /// Once you've tapped Run, the card becomes a row: "Running a command
    /// 12s", then "Ran a command 46s" with the output inside.
    private func activity(_ step: ActivityStep) -> some View {
        // Nothing runs this long: the app was closed while it ran.
        let live = proposal.status == .working && step.elapsed(at: Date()) < 30 * 60 * 1000
        return VStack(alignment: .leading, spacing: 8) {
            ActivityRow(steps: [step], live: live)
            if live && proposal.kind == .screen {
                HStack(spacing: 8) {
                    Button(String(localized: "Watch")) { onWatch() }.buttonStyle(PrimaryButtonStyle())
                    Button(String(localized: "Stop")) { onAnswer(false) }.buttonStyle(GhostButtonStyle())
                }
            } else if proposal.status == .failed {
                Button(String(localized: "Try again")) { onAnswer(true) }.buttonStyle(GhostButtonStyle())
            }
        }
        .padding(.leading, 2)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: proposal.icon)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.accent)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: proposal.verb)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.muted)
                        .textCase(.uppercase)
                    Text(verbatim: proposal.headline)
                        .font(proposal.kind == .vm ? .system(size: 14, weight: .medium, design: .monospaced)
                                                   : .system(size: 16, weight: .semibold))
                    Text(verbatim: proposal.when)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.textSecondary)
                }
                Spacer(minLength: 0)
            }
            if proposal.kind == .text, let words = proposal.input {
                // All of it: this is what Messages gets.
                Text(verbatim: words)
                    .font(.system(size: 15))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Theme.accent.opacity(0.08)))
            }
            if let output = proposal.output, !output.isEmpty {
                let text = Text(verbatim: output)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(Theme.textSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                // Short output keeps its own height; long output scrolls.
                // A flexible frame would always stretch to its full height.
                Group {
                    if output.count <= 500 && output.split(separator: "\n", omittingEmptySubsequences: false).count <= 8 {
                        text
                    } else {
                        ScrollView { text }.frame(height: 160)
                    }
                }
                .padding(8)
                .background(RoundedRectangle(cornerRadius: 10).fill(Theme.accent.opacity(0.06)))
            }
            switch proposal.status {
            case .pending where proposal.kind == .text:
                TextStart(proposal: proposal, onAnswer: onAnswer)
            case .pending:
                HStack(spacing: 8) {
                    Button(proposal.action) { onAnswer(true) }
                        .buttonStyle(PrimaryButtonStyle())
                    Button(String(localized: "Not now")) { onAnswer(false) }
                        .buttonStyle(GhostButtonStyle())
                }
            case .working:
                if proposal.kind == .screen {
                    // Lumi is working on the VM's screen: watch it, or stop it.
                    HStack(spacing: 8) {
                        ProgressView()
                        Spacer(minLength: 0)
                        Button(String(localized: "Watch")) { onWatch() }
                            .buttonStyle(PrimaryButtonStyle())
                        Button(String(localized: "Stop")) { onAnswer(false) }
                            .buttonStyle(GhostButtonStyle())
                    }
                    .frame(minHeight: 42)
                } else if proposal.kind == .shortcut {
                    // Shortcuts calls back when it finishes; if it never does
                    // (the app was closed), this lets the card go.
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Running in Shortcuts")
                            .font(.system(size: 14))
                            .foregroundStyle(Theme.textSecondary)
                        Spacer(minLength: 0)
                        Button(String(localized: "Dismiss")) { onAnswer(false) }
                            .buttonStyle(GhostButtonStyle())
                    }
                    .frame(minHeight: 42)
                } else {
                    ProgressView().frame(height: 42)
                }
            case .added where proposal.kind == .contact:
                ContactMatches(name: proposal.title)
            case .added:
                Label(addedText, systemImage: "checkmark.circle.fill")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.accent)
            case .declined:
                Text(verbatim: proposal.isPhoneTool ? String(localized: "Skipped") : proposal.isRun ? String(localized: "Not run") : String(localized: "Not added"))
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.muted)
            case .failed:
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: proposal.detail ?? String(localized: "That didn't work."))
                        .font(.system(size: 13))
                        .fixedSize(horizontal: false, vertical: true)
                        .foregroundStyle(Theme.danger)
                    HStack(spacing: 8) {
                        Button(String(localized: "Try again")) { onAnswer(true) }
                            .buttonStyle(GhostButtonStyle())
                        if proposal.kind == .contact || proposal.detail?.contains(String(localized: "Settings app")) == true {
                            Button(String(localized: "Open Settings")) {
                                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                            }
                            .buttonStyle(GhostButtonStyle())
                        }
                    }
                }
            }
        }
        .padding(14)
        .frame(maxWidth: 320, alignment: .leading)
        .card(radius: 16)
    }

    private var addedText: String {
        switch proposal.kind {
        case .event: String(localized: "Added to your calendar")
        case .reminder: String(localized: "Added to Reminders")
        case .alarm: String(localized: "Alarm set")
        case .timer: String(localized: "Timer started")
        case .vm: proposal.detail.map { String(localized: "Done · ") + $0 } ?? String(localized: "Done")
        case .shortcut: String(localized: "Shortcut finished")
        case .screen: String(localized: "Done on Lumina's computer")
        case .contact: String(localized: "Done")
        case .text: String(localized: "Sent from Messages")
        case .directions: String(localized: "Opened in Maps")
        }
    }
}

/// Three dots that bounce while the reply is on its way.
private struct TypingDots: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(paused: reduceMotion)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { i in
                    // Each dot lifts and brightens a beat after the one before,
                    // on a full smooth wave at the screen's frame rate (no flat
                    // stretches or 30 fps steps, which read as stutter).
                    let wave = (1 + sin(t * 4.6 - Double(i) * 0.9)) / 2
                    Circle()
                        .fill(Theme.muted)
                        .frame(width: 7, height: 7)
                        .scaleEffect(reduceMotion ? 1 : 0.85 + 0.25 * wave)
                        .opacity(reduceMotion ? 0.7 : 0.45 + 0.55 * wave)
                        .offset(y: reduceMotion ? 0 : CGFloat(wave) * -3)
                }
            }
            .frame(height: 22)
        }
        .accessibilityLabel(Text("Typing"))
    }
}

/// Photos and files you sent, above your bubble; tap a photo to see it large.
private struct BotAttachments: View {
    let attachments: [Attachment]
    @State private var viewing: Attachment?

    private var images: [Attachment] { attachments.filter { $0.kind == .image } }
    private var files: [Attachment] { attachments.filter { $0.kind != .image } }

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if !images.isEmpty {
                HStack(spacing: 6) {
                    ForEach(images) { a in
                        Button { viewing = a } label: { AttachmentChip(attachment: a, big: images.count == 1) }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Open image")
                    }
                }
            }
            ForEach(files) { AttachmentChip(attachment: $0) }
        }
        .fullScreenCover(item: $viewing) { a in ImageViewer(attachment: a) }
    }
}

/// Rows compare by what they show, not their closures, so a streaming reply
/// redraws only its own row instead of the whole chat.
extension MessageRow: Equatable {
    static func == (a: MessageRow, b: MessageRow) -> Bool {
        a.message == b.message && a.companion == b.companion && a.showName == b.showName
            && a.quoteName == b.quoteName && a.demoSwipe == b.demoSwipe && a.reactorName == b.reactorName
            && a.lookingUp == b.lookingUp && a.writing == b.writing && a.waitsForConnection == b.waitsForConnection
            && a.lastWaiting == b.lastWaiting && a.isLast == b.isLast
    }
}

/// The chat's motion: smooth curves with no bounce, so things glide and
/// settle instead of springing.
enum Motion {
    /// Bubbles arriving and the scroll that follows them.
    static let settle = Animation.smooth(duration: 0.38)
    /// A reply replacing the typing dots: the bubble grows, the text fades up.
    static let reveal = Animation.smooth(duration: 0.45)
    /// The same, a little longer for a long reply, so its lines are written
    /// in at a steady pace instead of all in one blink.
    static func reply(_ text: String) -> Animation {
        .smooth(duration: min(1.1, 0.45 + Double(text.count) / 700))
    }
}

/// Shows the text from the top down behind a soft edge, like it's being
/// written, while it fades up from a light blur.
struct WriteIn: ViewModifier, Animatable {
    var progress: CGFloat
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }
    func body(content: Content) -> some View {
        let edge: CGFloat = 0.22
        let solid = min(1, max(0, progress * (1 + edge) - edge))
        let clear = min(1, max(solid + 0.0001, progress * (1 + edge)))
        content
            .mask {
                LinearGradient(stops: [.init(color: .black, location: solid), .init(color: .clear, location: clear)],
                               startPoint: .top, endPoint: .bottom)
            }
            .opacity(Double(min(1, 0.35 + progress)))
            .blur(radius: (1 - progress) * 3)
            .offset(y: (1 - progress) * 4)
    }
}

/// A small status line with a highlight that sweeps across it.
private struct ShimmerLabel: View {
    let text: String
    let icon: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let label = Label(text, systemImage: icon)
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(Theme.muted)
        label
            .overlay {
                if !reduceMotion {
                    TimelineView(.animation) { tl in
                        let t = tl.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.6) / 1.6
                        LinearGradient(colors: [.clear, Theme.text.opacity(0.9), .clear],
                                       startPoint: .leading, endPoint: .trailing)
                            .frame(width: 60)
                            .offset(x: CGFloat(t) * 220 - 110)
                            // As wide as the words, or the mask cuts a long line short.
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    .mask(label)
                    .allowsHitTesting(false)
                }
            }
            .accessibilityLabel(Text(verbatim: text))
    }
}

/// Rises a little, grows slightly and fades in.
struct Rise: ViewModifier {
    var y: CGFloat
    var scale: CGFloat
    var anchor: UnitPoint
    var opacity: Double
    func body(content: Content) -> some View {
        content.scaleEffect(scale, anchor: anchor).offset(y: y).opacity(opacity)
    }
}

/// Text that fades up from a soft blur, the way a finished reply appears.
struct Reveal: ViewModifier {
    var on: Bool
    func body(content: Content) -> some View {
        content.opacity(on ? 1 : 0).blur(radius: on ? 0 : 6).offset(y: on ? 0 : 6)
    }
}

extension AnyTransition {
    static var reveal: AnyTransition {
        .asymmetric(insertion: .modifier(active: Reveal(on: false), identity: Reveal(on: true)), removal: .opacity)
    }
    /// A finished reply arriving: written in from the top (WriteIn).
    static var writeIn: AnyTransition {
        .asymmetric(insertion: .modifier(active: WriteIn(progress: 0), identity: WriteIn(progress: 1)), removal: .opacity)
    }
}
