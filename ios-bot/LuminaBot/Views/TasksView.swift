import SwiftUI

/// Your list: overdue, today, upcoming, anytime and done. Items your
/// companion added carry a small sparkle. One you've talked about has its own
/// chat (TaskChatView) and opens it; a plain one opens its editor.
struct TasksView: View {
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(NavState.self) private var nav
    @State private var showShared = DemoMode.screen == "task-shared"
    @State private var editing: TodoItem? = nil
    @State private var adding = false

    var body: some View {
        @Bindable var nav = nav
        NavigationStack(path: $nav.taskPath) {
            List {
                Group {
                if todos.items.isEmpty {
                    Section {
                        VStack(spacing: 8) {
                            Image(systemName: "checklist").font(.system(size: 30)).foregroundStyle(Theme.muted)
                            Text("Your list is empty").font(.system(size: 16, weight: .semibold))
                            Text("Add something here, or tell your companion \"remind me to…\" in chat.")
                                .font(.system(size: 14))
                                .foregroundStyle(Theme.muted)
                                .multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                        .listRowBackground(Color.clear)
                    }
                }
                section("Overdue", todos.overdue)
                section("Today", todos.today)
                section("Upcoming", todos.upcoming)
                section("Anytime", todos.anytime)
                if !todos.finished.isEmpty {
                    Section {
                        ForEach(todos.finished.prefix(30)) { row($0) }
                    } header: {
                        HStack {
                            Text("Done")
                            Spacer()
                            Button("Clear") { withAnimation { todos.clearFinished() } }
                                .font(.system(size: 13))
                        }
                    }
                }
                }
                .themedRows()
            }
            .scrollContentBackground(.hidden)
            .background(AmbientBackground())
            .navigationTitle("Tasks")
            .navigationDestination(for: String.self) { TaskChatView(taskID: $0).id($0) }
            .toolbar {
                // Only once a task has a chat: plain lists stay plain.
                if chat.threads.keys.contains(where: { $0.hasPrefix("task:") }) {
                  ToolbarItem(placement: .topBarTrailing) {
                    Button { showShared = true } label: { Image(systemName: "arrow.left.arrow.right") }
                        .accessibilityLabel(Text("Shared between tasks"))
                  }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { adding = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel(Text("Add a to-do"))
                }
            }
            .sheet(isPresented: $showShared) { TaskTalkSheet().presentationDetents([.medium, .large]).sheetBackground() }
            .sheet(isPresented: $adding) {
                TodoEditor(item: nil).presentationDetents([.medium, .large]).sheetBackground()
            }
            .sheet(item: $editing) { item in
                TodoEditor(item: item).presentationDetents([.medium, .large]).sheetBackground()
            }
            .task {
                // Screenshot mode: open a to-do in the editor.
                if DemoMode.screen == "task-edit" {
                    try? await Task.sleep(for: .milliseconds(500))
                    editing = todos.items.first { $0.id == DemoMode.packID }
                }
                guard DemoMode.screen == "todo-edit" else { return }
                try? await Task.sleep(for: .milliseconds(500))
                editing = todos.items.first { $0.title == "Call the dentist" }
            }
        }
        .tint(Theme.accent)
    }

    @ViewBuilder
    private func section(_ title: LocalizedStringKey, _ items: [TodoItem]) -> some View {
        if !items.isEmpty {
            Section(title) {
                ForEach(items) { row($0) }
            }
        }
    }

    private func row(_ item: TodoItem) -> some View {
        let new = TaskTalk.unseen(item.id, chat)
        let talked = TaskTalk.hasChat(item.id, chat) || !new.isEmpty
        return HStack(spacing: 12) {
            Button {
                withAnimation(.snappy) { todos.toggle(item.id) }
            } label: {
                Image(systemName: item.done ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 22))
                    .foregroundStyle(item.done ? Theme.success : (item.isOverdue() ? Theme.danger : Theme.accent))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(item.done ? "Mark not done" : "Mark done"))

            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: item.title)
                    .font(.system(size: 16))
                    .strikethrough(item.done)
                    .foregroundStyle(item.done ? Theme.muted : Theme.text)
                if let due = item.dueText, !item.done {
                    HStack(spacing: 4) {
                        if item.remind { Image(systemName: "bell.fill").font(.system(size: 10)) }
                        Text(verbatim: due)
                    }
                    .font(.system(size: 13))
                    .foregroundStyle(item.isOverdue() ? Theme.danger : Theme.muted)
                }
                if let n = new.last, !item.done {
                    // Another task passed something on since you last looked.
                    Text("From “\(n.from.title)”: \(n.text)")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.textSecondary)
                        .lineLimit(2)
                }
            }
            Spacer()
            if item.keepPrivate == true {
                Image(systemName: "lock.fill")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .accessibilityLabel(Text("Private"))
            }
            if talked {
                Image(systemName: new.isEmpty ? "bubble.left" : "bubble.left.fill")
                    .font(.system(size: 13))
                    .foregroundStyle(new.isEmpty ? Theme.muted : Theme.accent)
                    .accessibilityLabel(Text(new.isEmpty ? "Has a chat" : "New note from another task"))
            }
            if item.byCompanion {
                Image(systemName: "sparkles")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.accentSecondary)
                    .accessibilityLabel(Text("Added by your companion"))
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { if talked { nav.taskPath = [item.id] } else { editing = item } }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) { todos.delete(item.id) } label: { Label("Delete", systemImage: "trash") }
        }
        .swipeActions(edge: .leading) {
            Button { todos.toggle(item.id) } label: {
                Label(item.done ? "Undo" : "Done", systemImage: item.done ? "arrow.uturn.backward" : "checkmark")
            }
            .tint(Theme.success)
            Button { nav.taskPath = [item.id] } label: { Label("Talk", systemImage: "bubble.left") }
                .tint(Theme.accent)
        }
    }
}

/// Add or edit one to-do.
struct TodoEditor: View {
    @Environment(TodoStore.self) private var todos
    @Environment(CompanionStore.self) private var companions
    @Environment(NavState.self) private var nav
    @Environment(\.dismiss) private var dismiss
    let item: TodoItem?

    @State private var title = ""
    @State private var hasDue = false
    @State private var allDay = false
    @State private var due = Date().addingTimeInterval(3600)
    @State private var remind = true
    @State private var keepPrivate = false
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Group {
                TextField("What needs doing?", text: $title, prompt: .hint("What needs doing?"), axis: .vertical)
                    .focused($focused)
                if let item, nav.taskPath != [item.id] {
                    Section {
                        Button {
                            save()
                            nav.tab = .tasks
                            nav.taskPath = [item.id]
                        } label: {
                            Label("Talk to \(companions.active.name) about this", systemImage: "bubble.left")
                        }
                        .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                Section {
                    Toggle("Due", isOn: $hasDue.animation())
                    if hasDue {
                        Toggle("All day", isOn: $allDay.animation())
                        DatePicker("When", selection: $due,
                                   displayedComponents: allDay ? [.date] : [.date, .hourAndMinute])
                        Toggle("Remind me", isOn: $remind)
                    }
                } footer: {
                    if hasDue && remind {
                        Text(allDay ? "You'll get a notification at 9:00 that day." : "You'll get a notification at that time.")
                    }
                }
                Section {
                    Toggle("Keep private", isOn: $keepPrivate)
                } footer: {
                    Text("Your other tasks can't see it, ask it anything or be told what you say in it.")
                }
                if let item {
                    Section {
                        Button("Delete", role: .destructive) {
                            todos.delete(item.id)
                            dismiss()
                        }
                    }
                }
                }
                .themedRows()
            }
            .scrollContentBackground(.hidden)
            .navigationTitle(item == nil ? "New to-do" : "Edit to-do")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save)
                        .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear {
                if let item {
                    title = item.title
                    hasDue = item.due != nil
                    allDay = item.allDay
                    due = item.due ?? due
                    remind = item.remind
                    keepPrivate = item.keepPrivate == true
                } else {
                    focused = true
                }
            }
        }
        .tint(Theme.accent)
    }

    private func save() {
        let d: Date? = hasDue ? (allDay ? Calendar.current.startOfDay(for: due) : due) : nil
        if var existing = item {
            existing.title = title.trimmingCharacters(in: .whitespacesAndNewlines)
            existing.due = d
            existing.allDay = hasDue && allDay
            existing.remind = hasDue && remind
            existing.keepPrivate = keepPrivate ? true : nil
            todos.update(existing)
        } else {
            var new = todos.add(title: title, due: d, allDay: hasDue && allDay, remind: hasDue && remind, byCompanion: false)
            if keepPrivate {
                new.keepPrivate = true
                todos.update(new)
            }
        }
        dismiss()
    }
}
