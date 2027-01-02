import SwiftUI

/// A to-do's own chat with your companion. Opened from the to-do; a plain
/// one never needs it. When another task knows something this one needs, the
/// companion asks it, and what they told each other shows as rows in the
/// chats of both (TaskTalk).
struct TaskChatView: View {
    let taskID: String

    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CompanionStore.self) private var companions
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(NavState.self) private var nav
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var draft = ""
    @State private var selected: BotMessage? = nil
    @State private var replying: BotMessage.Quote? = nil
    @State private var reporting: BotMessage? = nil
    @State private var editingTodo: TodoItem? = nil
    @State private var showShared = false
    @FocusState private var focused: Bool

    private var item: TodoItem? { todos.items.first { $0.id == taskID } }
    private var thread: String { TaskTalk.thread(taskID) }
    private var messages: [BotMessage] { chat.messages(thread) }
    private var companion: Companion { companions.active }
    private var canSend: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        ZStack {
            AmbientBackground()
            if let item {
                VStack(spacing: 0) {
                    conversation(item)
                    VStack(spacing: 0) {
                        if let q = replying {
                            ReplyBar(quote: q, name: name(for: q)) { withAnimation { replying = nil } }
                                .padding(.horizontal, 12)
                                .padding(.bottom, 6)
                                .transition(.move(edge: .bottom).combined(with: .opacity))
                        }
                        if let note = chat.compactNote {
                            Text(verbatim: note).font(.footnote).foregroundStyle(Theme.textSecondary).padding(.bottom, 6)
                                .task {
                                    try? await Task.sleep(for: .seconds(5))
                                    chat.compactNote = nil
                                }
                        }
                        composer(item)
                    }
                    .keepsKeyboard("task-composer")
                }
            } else {
                Text("This to-do is gone.").foregroundStyle(Theme.muted)
            }
            if let m = selected {
                MessageActionsOverlay(message: m,
                                      onReact: { e in
                                          chat.react(e, message: m.id, in: thread)
                                          closeActions()
                                      },
                                      onReply: {
                                          closeActions()
                                          startReply(to: m)
                                      },
                                      onReport: {
                                          selected = nil
                                          reporting = m
                                      },
                                      onRedo: chat.canRedo(m.id, in: thread) ? {
                                          closeActions()
                                          chat.redo(m.id, companion: companion, settings: settings, todos: todos, auth: auth,
                                                    account: account, task: item)
                                      } : nil,
                                      onClose: closeActions)
                    .transition(.opacity)
                    .zIndex(2)
            }
        }
        .foregroundStyle(Theme.text)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) { heading }
            ToolbarItem(placement: .topBarTrailing) { if let item { menu(item) } }
        }
        .sheet(item: $editingTodo) { t in
            TodoEditor(item: t).presentationDetents([.medium, .large]).sheetBackground()
        }
        .sheet(isPresented: $showShared) { TaskTalkSheet().presentationDetents([.medium, .large]).sheetBackground() }
        .sheet(item: $reporting) { m in
            ReportSheet(message: m, companionName: companion.name) { reason, note in
                try await chat.report(m.id, in: thread, companion: companion, reason: reason, note: note,
                                      model: settings.model, auth: auth)
            }
            .presentationDetents([.large])
            .sheetBackground()
        }
        .onAppear { chat.markSeen(task: taskID) }
        .onChange(of: item == nil) { _, gone in if gone { nav.taskPath = [] } }
        .onChange(of: messages.count) { _, _ in chat.markSeen(task: taskID) }
    }

    // MARK: - Parts

    private var heading: some View {
        VStack(spacing: 1) {
            Text(verbatim: item?.title ?? "").font(.system(size: 16, weight: .semibold)).lineLimit(1)
            HStack(spacing: 4) {
                if item?.keepPrivate == true { Image(systemName: "lock.fill").font(.system(size: 9)) }
                Text(verbatim: item?.dueText ?? String(localized: "With \(companion.name)"))
            }
            .font(.system(size: 12))
            .foregroundStyle(item?.isOverdue() == true ? Theme.danger : Theme.muted)
        }
        .accessibilityElement(children: .combine)
    }

    private func menu(_ item: TodoItem) -> some View {
        Menu {
            if chat.generating {
                Button { chat.stopReply() } label: { Label("Stop response", systemImage: "stop.circle") }
                Divider()
            }
            Button { todos.toggle(item.id) } label: {
                Label(item.done ? "Mark not done" : "Mark done", systemImage: item.done ? "arrow.uturn.backward" : "checkmark")
            }
            Button { editingTodo = item } label: { Label("Edit to-do", systemImage: "pencil") }
            Divider()
            Toggle(isOn: Binding(get: { item.keepPrivate == true }, set: { on in
                var t = item
                t.keepPrivate = on ? true : nil
                todos.update(t)
            })) { Label("Keep private", systemImage: "lock") }
            Button { showShared = true } label: { Label("Shared between tasks", systemImage: "arrow.left.arrow.right") }
            Divider()
            Button(role: .destructive) { chat.clear(thread) } label: { Label("Clear this chat", systemImage: "trash") }
        } label: {
            Image(systemName: "ellipsis")
        }
        .accessibilityLabel(Text("More"))
    }

    /// A tap on the questions or on "Keep going" (JobCards).
    private func sendJob(_ text: String, _ jobs: JobsLeft?, _ item: TodoItem) {
        guard !chat.generating else { return }
        Feedback.tap(.light)
        chat.send(text, jobs: jobs, companion: companion, settings: settings, todos: todos, auth: auth, account: account, task: item)
    }

    private func conversation(_ item: TodoItem) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 14) {
                    if !messages.contains(where: { $0.between == nil }) { empty(item) }
                    ForEach(messages) { m in
                        if let note = m.between {
                            BetweenTasksRow(note: note, task: taskID, companion: companion) { open($0) }
                                .id(m.id)
                                .transition(.opacity)
                        } else if m.compact == true {
                            CompactMark(summary: m.raw, was: m.was, now: m.now).padding(.horizontal, 16).id(m.id)
                        } else {
                            MessageRow(message: m, companion: companion,
                                       quoteName: m.replyTo.map(name(for:)),
                                       lookingUp: chat.lookingUp && m.id == messages.last(where: { $0.role == .assistant })?.id,
                                       writing: m.id == messages.last(where: { $0.role == .assistant })?.id ? chat.writingFile : nil,
                                       onRetry: {
                                           chat.retry(companion: companion, settings: settings, todos: todos, auth: auth,
                                                      account: account, task: item)
                                       },
                                       onProposal: { pid, accept in
                                           chat.resolve(pid, message: m.id, companion: thread, accept: accept, auth: auth,
                                                        model: settings.model)
                                       },
                                       onSwipeReply: { startReply(to: m) },
                                       onLongPress: {
                                           focused = false
                                           Feedback.tap(.medium)
                                           withAnimation(.spring(duration: 0.3)) { selected = m }
                                       },
                                       onDoubleTap: {
                                           Feedback.tap(.medium)
                                           chat.react("❤️", message: m.id, in: thread)
                                       },
                                       reactorName: m.botReactor.flatMap { id in companions.all.first { $0.id == id }?.name },
                                       waitsForConnection: m.queued == true && !chat.generating,
                                       lastWaiting: m.queued == true && m.id == messages.last(where: { $0.queued == true })?.id,
                                       threadID: thread,
                                       isLast: m.id == messages.last?.id,
                                       onJob: { sendJob($0, $1, item) })
                                .equatable()
                                .id(m.id)
                                .transition(.opacity)
                        }
                    }
                    if chat.compacting == thread { CompactingRow { chat.stopReply() }.padding(.horizontal, 16) }
                    Color.clear.frame(height: 4).id("bottom")
                }
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity)
                .animation(reduceMotion ? nil : Motion.settle, value: messages.count)
            }
            .scrollDismissesKeyboard(.immediately)
            .onChange(of: messages.count) { _, _ in toBottom(proxy) }
            .onChange(of: messages.last?.text) { _, _ in toBottom(proxy) }
            .onChange(of: [messages.last?.ask?.count, messages.last?.jobSteps?.count]) { _, _ in toBottom(proxy) }
            .onAppear { proxy.scrollTo("bottom", anchor: .bottom) }
        }
    }

    private func toBottom(_ proxy: ScrollViewProxy) {
        withAnimation(reduceMotion ? nil : Motion.settle) { proxy.scrollTo("bottom", anchor: .bottom) }
        // Again once the lazy list has laid out the new row.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(40))
            withAnimation(reduceMotion ? nil : Motion.settle) { proxy.scrollTo("bottom", anchor: .bottom) }
        }
    }

    private func empty(_ item: TodoItem) -> some View {
        VStack(spacing: 10) {
            AvatarView(companion: companion, mood: focused ? .listening : .idle, size: 120)
            Text("Let's get “\(item.title)” done.")
                .font(.system(size: 20, weight: .semibold))
                .multilineTextAlignment(.center)
            Text(item.keepPrivate == true || !TaskTalk.shared.isOn
                 ? "What you say here stays in this task."
                 : "If one of your other tasks already knows something, I'll ask it instead of you.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 36)
        .padding(.top, 24)
        .padding(.bottom, 8)
    }

    private func composer(_ item: TodoItem) -> some View {
        HStack(alignment: .bottom, spacing: 4) {
            TextField("Message \(companion.name)", text: $draft, prompt: .hint("Message \(companion.name)"), axis: .vertical)
                .lineLimit(1...6)
                .focused($focused)
                .font(.system(size: 16))
                .padding(.leading, 16)
                .padding(.vertical, 12)
                .submitLabel(.send)
                .onSubmit { send(item); focused = true }
                .onChange(of: draft) { _, _ in chat.typing(canSend, in: thread) }
            Button { send(item) } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.gradient))
                    .opacity(canSend ? 1 : 0.4)
            }
            .buttonStyle(PressableStyle())
            .padding(5)
            .accessibilityLabel(Text("Send"))
        }
        .glass(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }

    // MARK: - Actions

    private func name(for q: BotMessage.Quote) -> String {
        q.role == .user ? String(localized: "You") : companion.name
    }

    private func closeActions() { withAnimation(.easeOut(duration: 0.2)) { selected = nil } }

    private func startReply(to m: BotMessage) {
        withAnimation(.spring(duration: 0.3)) {
            replying = .init(id: m.id, role: m.role, text: String(m.text.prefix(200)))
        }
        focused = true
    }

    private func open(_ id: String) {
        guard todos.items.contains(where: { $0.id == id }) else { return }
        focused = false
        nav.taskPath = [id]
    }

    private func send(_ item: TodoItem) {
        guard canSend else { return }
        if let focus = ContextWindow.command(draft) {
            draft = ""
            chat.compact(thread, focus: focus, companion: companion, settings: settings, todos: todos, auth: auth, account: account)
            return
        }
        let quote = replying
        let text = draft
        draft = ""
        replying = nil
        Feedback.tap(.light)
        chat.send(text, replyTo: quote, companion: companion, settings: settings, todos: todos, auth: auth,
                  account: account, task: item)
    }
}

/// What one task told or asked another. Not a bubble: neither of you said it.
/// A tap opens the other task.
struct BetweenTasksRow: View {
    let note: TaskNote
    /// The task whose chat this row is in.
    let task: String
    let companion: Companion
    var onOpen: (String) -> Void = { _ in }

    private var incoming: Bool { note.incoming(in: task) }
    private var other: TaskNote.End { incoming ? note.from : note.to }

    private var title: LocalizedStringKey {
        switch (note.kind, incoming) {
        case (.tell, true): return "From “\(other.title)”"
        case (.tell, false): return "Told “\(other.title)”"
        case (.ask, true): return "“\(other.title)” asked"
        case (.ask, false): return note.state == .waiting ? "Asking “\(other.title)”" : "Asked “\(other.title)”"
        }
    }

    private var icon: String {
        if note.kind == .ask { return "questionmark.bubble" }
        return incoming ? "arrow.down.left" : "arrow.up.right"
    }

    var body: some View {
        Button { onOpen(other.id) } label: {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.accent)
                    .frame(width: 18, height: 18)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                    Text(verbatim: note.text).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                    if note.kind == .ask { result }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.muted)
                    .padding(.top, 3)
            }
            .padding(12)
            .card(radius: 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .padding(.leading, 52)
        .padding(.trailing, 40)
        .accessibilityElement(children: .combine)
        .accessibilityHint(Text("Opens the other task"))
    }

    @ViewBuilder private var result: some View {
        if let answer = note.answer {
            Text(verbatim: answer).font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.text)
        } else if note.state == .waiting {
            HStack(spacing: 6) {
                ProgressView().controlSize(.mini)
                Text("Waiting for its answer").font(.system(size: 13)).foregroundStyle(Theme.muted)
            }
        } else {
            Text(verbatim: note.problem ?? String(localized: "No answer came back."))
                .font(.system(size: 13)).foregroundStyle(Theme.muted)
        }
    }
}

/// Tasks › ⋯ › Shared between tasks: the switch, what it costs, and
/// everything passed on so far, newest first.
struct TaskTalkSheet: View {
    @Environment(ChatStore.self) private var chat
    @Environment(\.dismiss) private var dismiss

    /// Each note once (it's in both chats), newest first.
    private var notes: [TaskNote] {
        var seen = Set<String>()
        return chat.threads.filter { $0.key.hasPrefix("task:") }.values.flatMap { $0.compactMap(\.between) }
            .filter { $0.state == .done && seen.insert($0.id).inserted }
            .sorted { $0.at > $1.at }
    }

    var body: some View {
        @Bindable var talk = TaskTalk.shared
        NavigationStack {
            Form {
                Section {
                    Toggle("Tasks can talk to each other", isOn: $talk.isOn)
                } footer: {
                    Text("Passing something on is free. When one task asks another, that uses two more messages of your daily limit: the answer, and the reply that uses it. To leave one task out, turn on Keep private in it.")
                }
                Section("Passed on") {
                    if notes.isEmpty {
                        Text("Nothing yet.").foregroundStyle(Theme.muted)
                    }
                    ForEach(notes.prefix(50)) { n in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(verbatim: n.from.title + " → " + n.to.title)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Theme.muted)
                                .lineLimit(1)
                                .accessibilityLabel(Text(n.kind == .tell ? "\(n.from.title) told \(n.to.title)"
                                                                        : "\(n.from.title) asked \(n.to.title)"))
                            Text(verbatim: n.text).font(.system(size: 15))
                            if let a = n.answer {
                                Text(verbatim: a).font(.system(size: 15, weight: .medium))
                            }
                        }
                        .padding(.vertical, 2)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Shared between tasks")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() }.fontWeight(.semibold) }
            }
        }
        .foregroundStyle(Theme.text)
        .tint(Theme.accent)
    }
}
