import SwiftUI

/// The sidebar from the mobile website: brand, New chat, Scheduled,
/// search, chats grouped by day, and the account row at the bottom.
struct DrawerView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store

    @Binding var selection: UUID?
    let onSelect: (UUID) -> Void
    let onNew: () -> Void
    let onScheduled: () -> Void
    let onSettings: () -> Void
    let onClose: () -> Void

    @State private var query = ""
    @State private var renaming: Conversation?
    @State private var newTitle = ""
    @FocusState private var searching: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            actionRow("New chat", icon: "square.and.pencil", action: onNew)
            actionRow("Scheduled", icon: "clock", action: onScheduled)
            searchField
            list
            footer
        }
        .foregroundStyle(Theme.text)
        .frame(maxHeight: .infinity, alignment: .top)
        .background {
            UnevenRoundedRectangle(bottomTrailingRadius: 28, topTrailingRadius: 28, style: .continuous)
                .fill(LinearGradient(colors: [Color(hex: 0x3a3a3a), Color(hex: 0x262626), Color(hex: 0x212121)],
                                     startPoint: .top, endPoint: .init(x: 0.5, y: 0.45)))
                .overlay {
                    UnevenRoundedRectangle(bottomTrailingRadius: 28, topTrailingRadius: 28, style: .continuous)
                        .strokeBorder(Theme.edge, lineWidth: 1)
                }
                .shadow(color: .black.opacity(0.45), radius: 24, x: 8)
                .ignoresSafeArea()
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

    // MARK: pieces

    private var header: some View {
        HStack(spacing: 12) {
            Image("Logo")
                .resizable()
                .frame(width: 28, height: 28)
            Text(verbatim: "Lumina AI")
                .font(.system(size: 19, weight: .semibold))
            Spacer()
            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .regular))
                    .foregroundStyle(Theme.textSecondary)
                    .frame(width: 40, height: 40)
            }
            .accessibilityLabel("Close sidebar")
        }
        .padding(.leading, 18)
        .padding(.trailing, 10)
        .padding(.top, 10)
        .padding(.bottom, 12)
    }

    private func actionRow(_ title: LocalizedStringKey, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Image(systemName: icon)
                    .font(.system(size: 18))
                    .frame(width: 24)
                Text(title)
                    .font(.system(size: 16, weight: .medium))
                Spacer()
            }
            .padding(.horizontal, 18)
            .frame(height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var searchField: some View {
        HStack(spacing: 12) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 17))
                .foregroundStyle(Theme.textSecondary)
                .frame(width: 24)
            TextField("Search conversations...", text: $query)
                .font(.system(size: 16))
                .focused($searching)
                .submitLabel(.search)
                .autocorrectionDisabled()
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted)
                }
            }
        }
        .padding(.horizontal, 18)
        .frame(height: 44)
        .padding(.bottom, 8)
    }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 2) {
                if store.conversations.isEmpty {
                    Text("No chats yet")
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.muted)
                        .padding(.horizontal, 18)
                        .padding(.top, 12)
                } else if !query.isEmpty {
                    let matches = filtered
                    if matches.isEmpty {
                        Text(verbatim: "—")
                            .foregroundStyle(Theme.muted)
                            .padding(.horizontal, 18)
                    } else {
                        ForEach(matches) { row($0) }
                    }
                } else {
                    ForEach(groups) { group in
                        Text(LocalizedStringKey(group.label))
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.muted)
                            .padding(.horizontal, 18)
                            .padding(.top, 14)
                            .padding(.bottom, 6)
                        ForEach(group.items) { row($0) }
                    }
                }
            }
            .padding(.bottom, 12)
        }
        .scrollDismissesKeyboard(.immediately)
    }

    private func row(_ conv: Conversation) -> some View {
        let active = conv.id == selection
        return Button { onSelect(conv.id) } label: {
            Text(verbatim: conv.title.isEmpty ? String(localized: "Untitled") : conv.title)
                .font(.system(size: 16))
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .frame(height: 42)
                .background(active ? Theme.elevated : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 8)
        .contextMenu {
            Button("Rename", systemImage: "pencil") {
                newTitle = conv.title
                renaming = conv
            }
            Button("Delete", systemImage: "trash", role: .destructive) {
                store.delete(conv.id)
                if selection == conv.id { selection = nil }
            }
        }
    }

    private var footer: some View {
        VStack(spacing: 0) {
            Rectangle().fill(Theme.edge).frame(height: 1)
            Button(action: onSettings) {
                HStack(spacing: 12) {
                    Text(verbatim: initial)
                        .font(.system(size: 16, weight: .semibold))
                        .frame(width: 36, height: 36)
                        .background(Circle().fill(Color.white.opacity(0.12)))
                    Text(verbatim: accountName)
                        .font(.system(size: 16, weight: .semibold))
                        .lineLimit(1)
                    Spacer()
                    Image(systemName: "chevron.up")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.textSecondary)
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Settings")
        }
    }

    // MARK: data

    private var accountName: String {
        let email = auth.email
        guard let at = email.firstIndex(of: "@") else { return email.isEmpty ? "Lumina" : email }
        return String(email[..<at])
    }

    private var initial: String {
        accountName.first.map { String($0).uppercased() } ?? "L"
    }

    private var filtered: [Conversation] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return store.conversations.filter { conv in
            conv.title.localizedCaseInsensitiveContains(q)
                || conv.messages.contains { $0.text.localizedCaseInsensitiveContains(q) }
        }
    }

    /// Today / Yesterday / Previous 7 days / Older, newest first (as on the web).
    struct DayGroup: Identifiable {
        let label: String
        let items: [Conversation]
        var id: String { label }
    }

    private var groups: [DayGroup] {
        let cal = Calendar.current
        let startToday = cal.startOfDay(for: Date())
        let startYesterday = cal.date(byAdding: .day, value: -1, to: startToday) ?? startToday
        let startWeek = cal.date(byAdding: .day, value: -6, to: startToday) ?? startToday
        let sorted = store.conversations.sorted { $0.updatedAt > $1.updatedAt }
        let order = ["Today", "Yesterday", "Previous 7 days", "Older"]
        var buckets: [String: [Conversation]] = [:]
        for c in sorted {
            let key: String
            if c.updatedAt >= startToday { key = "Today" }
            else if c.updatedAt >= startYesterday { key = "Yesterday" }
            else if c.updatedAt >= startWeek { key = "Previous 7 days" }
            else { key = "Older" }
            buckets[key, default: []].append(c)
        }
        return order.compactMap { k in buckets[k].map { DayGroup(label: k, items: $0) } }
    }
}
