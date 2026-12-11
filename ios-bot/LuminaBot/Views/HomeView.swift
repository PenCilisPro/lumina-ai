import SwiftUI

/// The companion's screen: the avatar on top (large when the chat is new,
/// small once you're talking), today's card, the conversation and the
/// message box.
struct HomeView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CompanionStore.self) private var companions
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat

    @State private var draft = ""
    @State private var attachments: [Attachment] = DemoMode.screen == "attach" ? DemoMode.attachments() : []
    @State private var attaching = false
    @State private var attachTrigger: AttachSource? = nil
    @State private var showAdd = ["attach", "connectors", "skills", "models"].contains(DemoMode.screen)
    @State private var pendingSource: AttachSource? = nil
    @State private var connectors = ConnectorStore()
    @State private var calling = DemoMode.screen == "call"
    @FocusState private var focused: Bool
    @State private var showCompanions = DemoMode.screen == "companions" || DemoMode.screen == "companion-edit"
    @State private var cheer = false

    private var companion: Companion { companions.active }
    private var messages: [BotMessage] { chat.messages(companion.id) }

    var body: some View {
        ZStack {
            AmbientBackground()
            VStack(spacing: 0) {
                header
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 14) {
                            if messages.isEmpty {
                                stage(size: 210)
                                TodayCard(onBrief: { checkIn("morning") })
                                    .padding(.horizontal, 16)
                            } else {
                                stage(size: 118)
                                ForEach(messages) { m in
                                    MessageRow(message: m, companion: companion,
                                               onRetry: { chat.retry(companion: companion, settings: settings, todos: todos,
                                                                     auth: auth, account: account) },
                                               onProposal: { pid, accept in
                                                   chat.resolve(pid, message: m.id, companion: companion.id, accept: accept)
                                               })
                                        .id(m.id)
                                }
                            }
                            Color.clear.frame(height: 4).id("bottom")
                        }
                        .padding(.bottom, 8)
                        .animation(.spring(response: 0.45, dampingFraction: 0.85), value: messages.isEmpty)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onChange(of: messages.last?.text) { _, _ in
                        withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo("bottom", anchor: .bottom) }
                    }
                    .onChange(of: messages.count) { _, _ in
                        withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("bottom", anchor: .bottom) }
                    }
                    .onAppear { proxy.scrollTo("bottom", anchor: .bottom) }
                }
                if !chat.generating && !focused { chips }
                composer
            }
        }
        .foregroundStyle(Theme.text)
        .fullScreenCover(isPresented: $calling) {
            CallView(companion: companion)
                .environment(auth)
                .environment(settings)
                .environment(account)
                .environment(todos)
                .environment(chat)
        }
        .sheet(isPresented: $showCompanions) {
            CompanionsView()
                .presentationDetents([.large])
                .sheetBackground()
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

    // MARK: - Parts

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
            Button { showCompanions = true } label: {
                HStack(spacing: 6) {
                    Text(verbatim: companion.name).font(.system(size: 19, weight: .semibold))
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
            Button { calling = true } label: {
                Image(systemName: "phone").circleButton()
            }
            .disabled(chat.generating)
            .accessibilityLabel(Text("Call \(companion.name)"))
            Menu {
                Button { checkIn("morning") } label: { Label("Morning brief", systemImage: "sun.max") }
                Button { checkIn("evening") } label: { Label("Evening check-in", systemImage: "moon.stars") }
                Divider()
                Button(role: .destructive) { chat.clear(companion.id) } label: {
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
    }

    private func stage(size: CGFloat) -> some View {
        VStack(spacing: 6) {
            AvatarView(companion: companion, mood: mood, size: size)
            Text(mood.caption)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.muted)
                .contentTransition(.opacity)
            if messages.isEmpty {
                Text(greeting)
                    .font(.system(size: 22, weight: .semibold))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 32)
                    .padding(.top, 4)
            }
        }
        .padding(.top, 4)
    }

    private var greeting: String {
        let hour = Calendar.current.component(.hour, from: Date())
        let name = auth.displayName
        switch hour {
        case 5..<12: return String(localized: "Morning, \(name). What's first?")
        case 12..<18: return String(localized: "Hey \(name), how's the day going?")
        case 18..<23: return String(localized: "Evening, \(name). Want to wrap up today?")
        default: return String(localized: "Still up, \(name)? I'm here.")
        }
    }

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip("Plan my day", "sun.max") { checkIn("morning") }
                chip("What's on my list?", "checklist") { send(String(localized: "What's on my list?")) }
                chip("Remind me to…", "bell") {
                    draft = String(localized: "Remind me to ")
                    focused = true
                }
                chip("How was today?", "moon.stars") { checkIn("evening") }
            }
            .padding(.horizontal, 16)
        }
        .padding(.bottom, 8)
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

    private var composer: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let skill = BotSkill.key(settings.skill) {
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
        HStack(alignment: .bottom, spacing: 4) {
            AttachButton(attachments: $attachments, busy: $attaching, trigger: $attachTrigger,
                         disabled: chat.generating, onTap: { showAdd = true }) {
                Image(systemName: "plus")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(Theme.textSecondary)
                    .frame(width: 36, height: 36)
                    .contentShape(Circle())
            }
            .padding(.leading, 5)
            .padding(.bottom, 5)
            .sheet(isPresented: $showAdd, onDismiss: {
                if let s = pendingSource { pendingSource = nil; attachTrigger = s }
            }) {
                AddToChatSheet(connectors: connectors, attachments: $attachments) { source in
                    pendingSource = source
                    showAdd = false
                }
                .environment(auth)
                .environment(settings)
                .environment(account)
            }

            TextField(String(localized: "Message \(companion.name)"), text: $draft, axis: .vertical)
            .lineLimit(1...6)
            .focused($focused)
            .font(.system(size: 16))
            .padding(.horizontal, 6)
            .padding(.vertical, 10)
            .submitLabel(.send)
            .onSubmit { send(draft) }

            Button {
                if chat.generating { chat.stop() } else { send(draft) }
            } label: {
                Image(systemName: chat.generating ? "stop.fill" : "arrow.up")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.gradient))
                    .opacity(chat.generating || canSend ? 1 : 0.4)
            }
            .buttonStyle(PressableStyle())
            .padding(5)
            .accessibilityLabel(Text(chat.generating ? "Stop" : "Send"))
        }
        }
        .glass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }

    // MARK: - Actions

    private func send(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty || !attachments.isEmpty, !chat.generating, !attaching else { return }
        let files = attachments
        draft = ""
        attachments = []
        chat.send(t, attachments: files, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
    }

    private func checkIn(_ kind: String) {
        guard !chat.generating else { return }
        chat.checkIn(kind, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
    }
}

/// What's on today, shown before the first message.
private struct TodayCard: View {
    @Environment(TodoStore.self) private var todos
    @Environment(BotSettings.self) private var settings
    let onBrief: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Today").font(.system(size: 15, weight: .semibold))
                Spacer()
                if let next = settings.nextCheckIn() {
                    Label(next.date.formatted(date: .omitted, time: .shortened),
                          systemImage: next.kind == "morning" ? "sun.max" : "moon.stars")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.muted)
                        .accessibilityLabel(Text("Next check-in at \(next.date.formatted(date: .omitted, time: .shortened))"))
                }
            }
            let items = Array((todos.overdue + todos.today).prefix(3))
            if items.isEmpty {
                Text("Nothing due today. Tell me what's on your mind and I'll keep track of it.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
            } else {
                ForEach(items) { item in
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
            Button(action: onBrief) {
                Label("Plan my day", systemImage: "sparkles")
            }
            .buttonStyle(PrimaryButtonStyle())
        }
        .padding(16)
        .card()
    }
}

/// One message: yours on the right, the companion's on the left with a
/// small avatar, what it changed on your list under it, and errors with
/// a retry.
struct MessageRow: View {
    let message: BotMessage
    let companion: Companion
    var onRetry: () -> Void = {}
    /// Add (true) or Not now (false) on a proposed calendar event,
    /// reminder, alarm or timer.
    var onProposal: (String, Bool) -> Void = { _, _ in }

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
                    if let files = message.attachments, !files.isEmpty {
                        BotAttachments(attachments: files)
                    }
                    if !message.text.isEmpty {
                        Text(verbatim: message.text)
                            .font(.system(size: 16))
                            .padding(.horizontal, 14)
                            .padding(.vertical, 9)
                            .background(Theme.bubble, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                            .textSelection(.enabled)
                    }
                }
            }
            .padding(.horizontal, 14)
        } else {
            HStack(alignment: .top, spacing: 8) {
                AvatarView(companion: companion, mood: .idle, size: 30, animate: false)
                    .padding(.top, 2)
                VStack(alignment: .leading, spacing: 6) {
                    if !message.text.isEmpty {
                        Text(verbatim: message.text)
                            .font(.system(size: 16))
                            .textSelection(.enabled)
                    } else if message.error == nil {
                        TypingDots()
                    }
                    ForEach(message.notes ?? [], id: \.self) { note in
                        Label(note, systemImage: note.hasPrefix(String(localized: "Done: ")) ? "checkmark.circle.fill" : "plus.circle.fill")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.accent)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Capsule().fill(Theme.accent.opacity(0.12)))
                    }
                    ForEach(message.proposals ?? []) { p in
                        ProposalCard(proposal: p, onAnswer: { onProposal(p.id, $0) })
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
                Spacer(minLength: 24)
            }
            .padding(.horizontal, 14)
        }
    }
}

/// A change the companion proposed for the phone. Nothing is added until
/// you tap Add; the card then shows what happened.
struct ProposalCard: View {
    let proposal: DeviceProposal
    var onAnswer: (Bool) -> Void

    var body: some View {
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
                    Text(verbatim: proposal.title)
                        .font(.system(size: 16, weight: .semibold))
                    Text(verbatim: proposal.when)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.textSecondary)
                }
                Spacer(minLength: 0)
            }
            switch proposal.status {
            case .pending:
                HStack(spacing: 8) {
                    Button(String(localized: "Add")) { onAnswer(true) }
                        .buttonStyle(PrimaryButtonStyle())
                    Button(String(localized: "Not now")) { onAnswer(false) }
                        .buttonStyle(GhostButtonStyle())
                }
            case .working:
                ProgressView().frame(height: 42)
            case .added:
                Label(addedText, systemImage: "checkmark.circle.fill")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.accent)
            case .declined:
                Text("Not added")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.muted)
            case .failed:
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: proposal.detail ?? String(localized: "That didn't work."))
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.danger)
                    HStack(spacing: 8) {
                        Button(String(localized: "Try again")) { onAnswer(true) }
                            .buttonStyle(GhostButtonStyle())
                        if proposal.detail?.contains(String(localized: "Settings app")) == true {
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
        }
    }
}

/// Three dots that bounce while the reply is on its way.
private struct TypingDots: View {
    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 20.0)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { i in
                    let phase: Double = t * 6 - Double(i) * 0.6
                    Circle()
                        .fill(Theme.muted)
                        .frame(width: 7, height: 7)
                        .offset(y: CGFloat(sin(phase)) * -3)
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
