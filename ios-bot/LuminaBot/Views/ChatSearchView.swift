import SwiftUI

/// One message a search found.
struct ChatHit: Identifiable {
    /// The chat it's in: a companion's id or a group's.
    let thread: String
    let isGroup: Bool
    /// The companion or group, for the row's title and face.
    let title: String
    let faces: [Companion]
    let message: BotMessage
    var id: String { thread + "/" + message.id }
}

/// Finds messages in every chat on this phone. Like the main app's search it
/// looks through what was said, not only titles; a companion's chat is one
/// long thread, so a result is the message itself.
@MainActor
enum ChatSearch {
    static let limit = 200

    /// Every word has to be in the message, in any order. Case and accents
    /// don't matter. Newest first.
    static func find(_ query: String, in threads: [String: [BotMessage]], companions: CompanionStore) -> [ChatHit] {
        let words = query.split(whereSeparator: \.isWhitespace).map(String.init)
        guard !words.isEmpty else { return [] }
        var hits: [ChatHit] = []
        func look(_ thread: String, _ title: String, _ faces: [Companion], group: Bool) {
            for m in threads[thread] ?? [] where m.checkIn == nil && m.error == nil && !m.text.isEmpty {
                guard words.allSatisfy({ m.text.localizedStandardContains($0) }) else { continue }
                hits.append(ChatHit(thread: thread, isGroup: group, title: title, faces: faces, message: m))
            }
        }
        for c in companions.all { look(c.id, c.name, [c], group: false) }
        for g in companions.groups { look(g.id, g.name, companions.members(of: g), group: true) }
        return Array(hits.sorted { $0.message.createdAt > $1.message.createdAt }.prefix(limit))
    }

    /// The message around its first match, with the matches in the accent colour.
    static func excerpt(_ text: String, query: String) -> AttributedString {
        let words = query.split(whereSeparator: \.isWhitespace).map(String.init)
        let flat = text.split(whereSeparator: \.isNewline).joined(separator: " ")
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        let first = words.compactMap { flat.range(of: $0, options: options)?.lowerBound }.min() ?? flat.startIndex
        var from = flat.index(first, offsetBy: -36, limitedBy: flat.startIndex) ?? flat.startIndex
        // Start on a word, where the language puts spaces between them.
        if from > flat.startIndex, let space = flat[from..<first].firstIndex(of: " ") { from = flat.index(after: space) }
        let piece = (from > flat.startIndex ? "…" : "") + String(flat[from...].prefix(160))
        var out = AttributedString(piece)
        for w in words {
            var at = piece.startIndex
            while let r = piece.range(of: w, options: options, range: at..<piece.endIndex), !r.isEmpty {
                if let lo = AttributedString.Index(r.lowerBound, within: out), let hi = AttributedString.Index(r.upperBound, within: out) {
                    out[lo..<hi].foregroundColor = Theme.accent
                    out[lo..<hi].font = .system(size: 15, weight: .semibold)
                }
                at = r.upperBound
            }
        }
        return out
    }
}

/// ⋯ › Search chats: a box and the messages that match, newest first. A tap
/// opens that chat at the message.
struct ChatSearchView: View {
    @Environment(ChatStore.self) private var chat
    @Environment(CompanionStore.self) private var companions
    @Environment(\.dismiss) private var dismiss
    let onOpen: (ChatHit) -> Void

    @State private var query = DemoMode.screen == "search" ? "script" : ""
    @FocusState private var focused: Bool

    var body: some View {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let hits = ChatSearch.find(q, in: chat.threads, companions: companions)
        NavigationStack {
            VStack(spacing: 0) {
                box
                if q.isEmpty {
                    note("magnifyingglass", "Search what you and your companions said, in every chat on this iPhone.")
                } else if hits.isEmpty {
                    note("text.magnifyingglass", "No matches")
                } else {
                    ScrollView {
                        LazyVStack(spacing: 0) {
                            ForEach(hits) { hit in
                                Button { onOpen(hit) } label: { row(hit, q) }
                                    .buttonStyle(.plain)
                                Rectangle().fill(Theme.edge).frame(height: 1).padding(.leading, 66)
                            }
                        }
                    }
                    .scrollDismissesKeyboard(.immediately)
                }
            }
            .background(Theme.background)
            .foregroundStyle(Theme.text)
            .navigationTitle("Search chats")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }.fontWeight(.semibold)
                }
            }
        }
        .tint(Theme.accent)
        .preferredColorScheme(Theme.scheme)
        .onAppear { if !DemoMode.isOn { focused = true } }
    }

    private var box: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
            TextField("Search chats", text: $query, prompt: .hint("Search chats"))
                .focused($focused)
                .submitLabel(.search)
                .autocorrectionDisabled()
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted) }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text("Clear"))
            }
        }
        .font(.system(size: 16))
        .padding(.horizontal, 14)
        .frame(height: 44)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    private func note(_ icon: String, _ text: LocalizedStringKey) -> some View {
        VStack(spacing: 12) {
            Image(systemName: icon).font(.system(size: 28)).foregroundStyle(Theme.muted)
            Text(text)
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 40)
        .padding(.top, 60)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private func row(_ hit: ChatHit, _ q: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Group {
                if hit.isGroup { GroupFaces(members: hit.faces, size: 22) }
                else if let c = hit.faces.first { AvatarView(companion: c, mood: .idle, size: 38, animate: false) }
            }
            .frame(width: 38, height: 38)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(verbatim: hit.title).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                    if hit.message.call != nil {
                        Image(systemName: "phone.fill").font(.system(size: 11)).foregroundStyle(Theme.muted)
                            .accessibilityLabel(Text("On a call"))
                    }
                    Spacer(minLength: 8)
                    Text(verbatim: when(hit.message.createdAt)).font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
                (Text(verbatim: who(hit) + ": ").foregroundStyle(Theme.muted)
                    + Text(ChatSearch.excerpt(hit.message.text, query: q)).foregroundStyle(Theme.textSecondary))
                    .font(.system(size: 15))
                    .lineLimit(2)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(Text("Opens the chat at this message"))
    }

    private func who(_ hit: ChatHit) -> String {
        if hit.message.role == .user { return String(localized: "You") }
        return companions.all.first { $0.id == hit.message.speaker }?.name ?? hit.faces.first?.name ?? hit.title
    }

    private func when(_ d: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(d) { return d.formatted(date: .omitted, time: .shortened) }
        if cal.isDateInYesterday(d) { return String(localized: "Yesterday") }
        return d.formatted(.dateTime.day().month(.abbreviated))
    }
}
