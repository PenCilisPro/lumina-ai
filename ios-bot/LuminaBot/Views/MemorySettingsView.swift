import SwiftUI

/// You › Memory: what your companions know about you, from the same
/// account memory as the main Lumina app, the website and the desktop app
/// (MemoryStore). The on/off switch, the saved facts, and add, edit,
/// delete and delete all. Same screen as ios/Lumina/Views/MemorySettingsView.swift,
/// in Lumina Bot's look.
struct MemorySettings: View {
    /// Opened from "Memory updated" under a reply, in a sheet of its own.
    var showsClose = false

    @Environment(AuthService.self) private var auth
    @Environment(MemoryStore.self) private var memory
    @Environment(\.dismiss) private var dismiss

    @State private var newText = ""
    @State private var editing: MemoryStore.Item? = nil
    @State private var editText = ""
    @State private var confirmClear = false
    @State private var error: String? = nil
    @State private var busy = false
    @FocusState private var addFocused: Bool

    var body: some View {
        List {
            Group {
            Section {
                Toggle(isOn: Binding(get: { memory.isOn }, set: { on in run { try await memory.setOn(on, auth: auth) } })) {
                    Label("Memory", systemImage: "lightbulb")
                }
            } footer: {
                if memory.isOn {
                    Text("Your companions remember short facts you share, like your name or what you're working on, and use them in new chats. Calls and check-ins use them too. Passwords, codes and card numbers are never kept.")
                } else {
                    Text("Memory is off. Your companions won't use or save memories. What's saved below stays until you delete it.")
                }
            }

            Section {
                HStack(spacing: 10) {
                    TextField("Add something for your companions to remember", text: $newText, prompt: .hint("Add something for your companions to remember"), axis: .vertical)
                        .lineLimit(1...4)
                        .focused($addFocused)
                        .submitLabel(.done)
                        .onChange(of: newText) { _, t in
                            // Return adds it (a vertical field takes a new line instead).
                            if t.contains("\n") { newText = t.replacingOccurrences(of: "\n", with: ""); add() }
                        }
                    Button("Add") { add() }
                        .fontWeight(.semibold)
                        .disabled(newText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                }
            } header: {
                Text("Add a memory")
            }

            Section {
                if memory.items.isEmpty {
                    Text("Nothing saved yet. Tell your companion about yourself in a chat, or add something above.")
                        .foregroundStyle(Theme.muted)
                } else {
                    ForEach(memory.items) { item in
                        Button {
                            editText = item.content
                            editing = item
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(verbatim: item.content)
                                    .foregroundStyle(Theme.text)
                                    .multilineTextAlignment(.leading)
                                Text(caption(item))
                                    .font(.system(size: 12))
                                    .foregroundStyle(Theme.muted)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .swipeActions(edge: .trailing) {
                            Button("Delete", systemImage: "trash", role: .destructive) {
                                run { try await memory.delete(item.id, auth: auth) }
                            }
                            Button("Edit", systemImage: "pencil") {
                                editText = item.content
                                editing = item
                            }
                        }
                    }
                }
            } header: {
                if memory.items.isEmpty { Text("Saved") } else { Text("Saved · \(memory.items.count)") }
            } footer: {
                Text("Tap a memory to edit it, or swipe to delete it. Memories are kept in your Lumina account, shared by all your companions and by the main Lumina app, the website and the desktop app.")
            }

            if !memory.items.isEmpty {
                Section {
                    Button("Delete all memories", role: .destructive) { confirmClear = true }
                }
                }

            if let error {
                Section {
                    Text(verbatim: error).font(.system(size: 13)).foregroundStyle(Theme.danger)
                }
                }
            }
            .themedRows()
        }
        .scrollContentBackground(.hidden)
        .background(AmbientBackground())
        .navigationTitle("Memory")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if showsClose {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }.fontWeight(.semibold)
                }
            }
        }
        .refreshable { await memory.refresh(auth: auth) }
        .task { await memory.refresh(auth: auth) }
        .alert("Edit memory", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
            TextField("Memory", text: $editText, prompt: .hint("Memory"))
            Button("Save") {
                guard let item = editing else { return }
                let text = editText
                run { try await memory.update(item.id, to: text, auth: auth) }
            }
            Button("Delete", role: .destructive) {
                guard let item = editing else { return }
                run { try await memory.delete(item.id, auth: auth) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Clear the text to delete it.")
        }
        .confirmationDialog("Delete all memories?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Delete all", role: .destructive) { run { try await memory.deleteAll(auth: auth) } }
        } message: {
            Text("Your companions and Lumina will forget everything saved about you, on every device. Your chats stay. This can't be undone.")
        }
    }

    private func caption(_ item: MemoryStore.Item) -> String {
        let from = item.source == "auto" ? String(localized: "From a chat") : String(localized: "Added by you")
        guard let d = item.createdAt else { return from }
        return from + " · " + d.formatted(.relative(presentation: .named))
    }

    private func add() {
        let text = newText
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        run {
            try await memory.add(text, auth: auth)
            newText = ""
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        error = nil
        Task {
            do { try await work() } catch { self.error = APIError.describe(error) }
            busy = false
        }
    }
}
