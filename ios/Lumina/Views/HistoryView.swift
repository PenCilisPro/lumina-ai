import SwiftUI

struct HistoryView: View {
    @Environment(ConversationStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Binding var selection: UUID?

    @State private var query = ""
    @State private var renaming: Conversation?
    @State private var newTitle = ""

    private var filtered: [Conversation] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return store.conversations }
        return store.conversations.filter { conv in
            conv.title.localizedCaseInsensitiveContains(q)
                || conv.messages.contains { $0.text.localizedCaseInsensitiveContains(q) }
        }
    }

    var body: some View {
        NavigationStack {
            List {
                ForEach(filtered) { conv in
                    Button {
                        selection = conv.id
                        dismiss()
                    } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(conv.title)
                                .lineLimit(1)
                                .foregroundStyle(.primary)
                            Text(conv.updatedAt, format: .relative(presentation: .named))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .listRowBackground(conv.id == selection ? Theme.surface : Color.clear)
                    .swipeActions {
                        Button(role: .destructive) { delete(conv) } label: { Label("Delete", systemImage: "trash") }
                    }
                    .contextMenu {
                        Button("Rename", systemImage: "pencil") {
                            newTitle = conv.title
                            renaming = conv
                        }
                        Button("Delete", systemImage: "trash", role: .destructive) { delete(conv) }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .overlay {
                if store.conversations.isEmpty {
                    ContentUnavailableView("No chats yet", systemImage: "bubble.left.and.bubble.right",
                                           description: Text("Your conversations are saved on this device."))
                } else if filtered.isEmpty {
                    ContentUnavailableView.search(text: query)
                }
            }
            .searchable(text: $query, prompt: "Search chats")
            .navigationTitle("Chats")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    NavigationLink {
                        SettingsView()
                    } label: {
                        Image(systemName: "person.crop.circle")
                    }
                    .accessibilityLabel("Settings")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
                ToolbarItem(placement: .bottomBar) {
                    Button {
                        selection = nil
                        dismiss()
                    } label: {
                        Label("New chat", systemImage: "square.and.pencil")
                            .labelStyle(.titleAndIcon)
                    }
                }
            }
            .alert("Rename chat", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Title", text: $newTitle)
                Button("Save") {
                    if let r = renaming { store.rename(r.id, to: newTitle) }
                    renaming = nil
                }
                Button("Cancel", role: .cancel) { renaming = nil }
            }
        }
        .presentationDragIndicator(.visible)
    }

    private func delete(_ conv: Conversation) {
        if selection == conv.id { selection = nil }
        store.delete(conv.id)
    }
}
