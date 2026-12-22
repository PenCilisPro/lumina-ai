import SwiftUI

/// The sidebar from the mobile website: brand, New chat, Scheduled, Library,
/// search, chats grouped (Pinned / Today / Yesterday / Previous 7 days /
/// Older), Get Lumina Bot and the account button at the bottom. While Lumina Code is
/// open it lists Code sessions instead, as on the website.
struct DrawerView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store
    @Environment(CodeStore.self) private var code
    @Environment(AccountState.self) private var account
    @Environment(TasksService.self) private var tasks
    @Environment(AppRouter.self) private var router

    let onClose: () -> Void

    @State private var query = ""
    @State private var renaming: Conversation?
    @State private var newTitle = ""
    @State private var confirmLogout = false

    private var isCode: Bool { router.tab == .code }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            actionRow(LocalizedStringKey(isCode ? "New session" : "New chat"), icon: "square.and.pencil") {
                if isCode { code.newSession() } else { router.tab = .chat; router.chatID = nil }
                onClose()
            }
            actionRow("Scheduled", icon: "clock", badge: tasks.unseen) {
                if account.canUse(space: "tasks") { router.tab = .tasks } else {
                    router.upgrade(String(localized: "Scheduled is included with Pro and above."))
                }
                onClose()
            }
            // Skills, connectors and the skills marketplace. Images moved
            // into the Creations tab.
            actionRow("Library", icon: "books.vertical") {
                open(.library)
            }
            searchField
            list
            footer
        }
        .foregroundStyle(Theme.text)
        .frame(maxHeight: .infinity, alignment: .top)
        // A flat sidebar, a step darker than the chat, with a hairline edge.
        .background {
            Theme.app
                .overlay(alignment: .trailing) { Rectangle().fill(Theme.edge).frame(width: 1) }
                .shadow(color: .black.opacity(Theme.isDark ? 0.35 : 0.1), radius: 18, x: 6)
                .ignoresSafeArea()
        }
        .alert(LocalizedStringKey(isCode ? "Rename session" : "Rename chat"),
               isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Title", text: $newTitle, prompt: .hint("Title"))
            Button("Save") {
                if let r = renaming {
                    if isCode { code.rename(r.id, to: newTitle) } else { store.rename(r.id, to: newTitle) }
                }
                renaming = nil
            }
            Button("Cancel", role: .cancel) { renaming = nil }
        }
        .confirmationDialog("Log out of Lumina?", isPresented: $confirmLogout, titleVisibility: .visible) {
            Button("Log out", role: .destructive) { Task { await auth.signOut() } }
        }
        .onChange(of: router.tab) { query = "" }
    }

    // MARK: pieces

    private var header: some View {
        HStack(spacing: 12) {
            LuminaLogo(size: 28)
            Text(verbatim: "Lumina AI")
                .font(.system(size: 19, weight: .semibold))
            Spacer()
            Button(action: onClose) {
                Icon("xmark", size: 20)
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

    private func actionRow(_ title: LocalizedStringKey, icon: String, badge: Int = 0,
                           action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Icon(icon, size: 20)
                    .frame(width: 24)
                Text(title)
                    .font(.system(size: 16, weight: .medium))
                Spacer()
                if badge > 0 {
                    Text(verbatim: badge > 9 ? "9+" : "\(badge)")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 7)
                        .frame(minHeight: 20)
                        .background(Capsule().fill(Theme.accent))
                        .accessibilityLabel("new results")
                }
            }
            .padding(.horizontal, 18)
            .frame(height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var searchField: some View {
        HStack(spacing: 12) {
            Icon("magnifyingglass", size: 19)
                .foregroundStyle(Theme.textSecondary)
                .frame(width: 24)
            TextField(LocalizedStringKey(isCode ? "Search sessions..." : "Search conversations..."), text: $query,
                      prompt: .hint(isCode ? "Search sessions..." : "Search conversations..."))
                .font(.system(size: 16))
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

    private var source: [Conversation] { isCode ? code.sorted : store.sorted }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 2) {
                if source.isEmpty {
                    Text(LocalizedStringKey(isCode ? "No Lumina Code sessions yet." : "No chats yet"))
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.muted)
                        .padding(.horizontal, 18)
                        .padding(.top, 12)
                } else if !query.isEmpty {
                    let matches = filtered
                    if matches.isEmpty {
                        Text("No matches")
                            .font(.system(size: 14))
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

    private func isActive(_ c: Conversation) -> Bool {
        isCode ? c.id == code.current.id : c.id == router.chatID
    }

    private func row(_ conv: Conversation) -> some View {
        Button {
            if isCode { code.open(conv.id) } else { router.chatID = conv.id; router.tab = .chat }
            onClose()
        } label: {
            HStack(spacing: 8) {
                if conv.pinned {
                    Image(systemName: "pin.fill")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.muted)
                }
                Text(verbatim: isCode ? conv.title : conv.displayTitle)
                    .font(.system(size: 16))
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12)
            .frame(height: 42)
            .background(isActive(conv) ? Theme.hover : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 8)
        .contextMenu {
            Button(LocalizedStringKey(conv.pinned ? "Unpin" : "Pin"), systemImage: conv.pinned ? "pin.slash" : "pin") {
                if isCode { code.togglePin(conv.id) } else { store.togglePin(conv.id) }
            }
            Button("Rename", systemImage: "pencil") {
                newTitle = isCode ? conv.title : conv.displayTitle
                renaming = conv
            }
            Button("Delete", systemImage: "trash", role: .destructive) {
                if isCode {
                    code.delete(conv.id)
                } else {
                    store.delete(conv.id)
                    if router.chatID == conv.id { router.chatID = nil }
                }
            }
        }
    }

    /// The account button opens the website's account menu.
    private var footer: some View {
        VStack(spacing: 0) {
            Rectangle().fill(Theme.edge).frame(height: 1)
            getBotRow
            Menu {
                Section(auth.email) {
                    if let pct = account.usedPercent {
                        Button { open(.usage) } label: {
                            Label(String(localized: "Usage today") + " · \(pct)%", systemImage: "gauge.with.dots.needle.33percent")
                        }
                    }
                }
                Button { open(.settings) } label: { Label("Settings", systemImage: "gearshape") }
                Button { open(.usage) } label: { Label("Usage", systemImage: "gauge.with.dots.needle.50percent") }
                Button { open(.plans(nil)) } label: {
                    Label(LocalizedStringKey(account.plan == "ultra" ? "Plans" : "Upgrade plan"), systemImage: "arrow.up.circle")
                }
                Button { open(.changelog) } label: { Label("What's new", systemImage: "doc.text") }
                Divider()
                Button(role: .destructive) { confirmLogout = true } label: {
                    Label("Log out", systemImage: "rectangle.portrait.and.arrow.right")
                }
            } label: {
                HStack(spacing: 12) {
                    Text(verbatim: String(auth.displayName.prefix(1)).uppercased())
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(Circle().fill(Theme.gradient))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(verbatim: auth.displayName)
                            .font(.system(size: 16, weight: .semibold))
                            .lineLimit(1)
                        if account.loaded && !account.local {
                            Text(verbatim: account.planInfo.label)
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.muted)
                        }
                    }
                    Spacer()
                    Icon("chevron.up", size: 16)
                        .foregroundStyle(Theme.textSecondary)
                }
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("Account")
        }
    }

    /// Lumina Bot left the tab bar for its own app; this is the way to it.
    private var getBotRow: some View {
        Button { open(.getBot) } label: {
            HStack(spacing: 12) {
                Icon("face.smiling", size: 19)
                    .frame(width: 24)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Get Lumina Bot")
                        .font(.system(size: 15, weight: .medium))
                    Text("Now its own app")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                Spacer()
                Icon("arrow.up.right.square", size: 16)
                    .foregroundStyle(Theme.textSecondary)
            }
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func open(_ sheet: AppSheet) {
        onClose()
        router.sheet = sheet
    }

    // MARK: data

    private var filtered: [Conversation] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return source.filter { conv in
            conv.title.localizedCaseInsensitiveContains(q)
                || conv.messages.contains { $0.content.localizedCaseInsensitiveContains(q) }
        }
    }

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
        let order = ["Pinned", "Today", "Yesterday", "Previous 7 days", "Older"]
        var buckets: [String: [Conversation]] = [:]
        for c in source {
            let d = c.updatedDate
            let key: String
            if c.pinned { key = "Pinned" }
            else if d >= startToday { key = "Today" }
            else if d >= startYesterday { key = "Yesterday" }
            else if d >= startWeek { key = "Previous 7 days" }
            else { key = "Older" }
            buckets[key, default: []].append(c)
        }
        return order.compactMap { k in buckets[k].map { DayGroup(label: k, items: $0) } }
    }
}
