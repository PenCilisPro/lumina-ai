import SwiftUI

// What a chat takes of the model's context window: the counting, the ring in
// the message box, what opens from it, and the line /compact leaves. Both
// iPhone apps carry this file and it must be the same in both
// (test/ios-shared.test.js). The website's copy is js/context.js.

/// How much each model holds, and what a text costs.
@MainActor
enum ContextWindow {
    /// Until the server has said how much a model really takes.
    static let unknown = 1_048_576
    /// The server's own prompts, and one picture as the model sees it.
    static let systemTokens = 1100, imageTokens = 1500
    /// The count is a guess: leave this much of the window alone.
    static let slack = 0.06
    /// At most this much of the window for the files' text.
    static let docShare = 0.7
    /// On a call only the last few messages go, so it answers at once.
    static let callMessages = 30
    /// Under this there is nothing worth summing up.
    static let compactFrom = 1500

    private static let key = "context.windows.v1"
    private static var measured = UserDefaults.standard.dictionary(forKey: key) as? [String: Int] ?? [:]

    /// What the server measured (GET /api/usage), kept for the next start.
    static func learn(_ windows: [String: Int]?) {
        guard let windows, !windows.isEmpty, windows != measured else { return }
        measured = windows
        UserDefaults.standard.set(windows, forKey: key)
    }

    static func of(_ model: String) -> Int { measured[model].flatMap { $0 > 0 ? $0 : nil } ?? unknown }

    /// Tokens in a text, guessed from its letters: the weights are those of
    /// js/context.js. Reads the UTF-8 bytes, so long files count fast.
    nonisolated static func tokens(_ text: String) -> Int {
        var letters = 0, signs = 0, thai = 0, cjk = 0, other = 0
        var copy = text
        copy.withUTF8 { b in
            var i = 0
            let n = b.count
            while i < n {
                let c = b[i]
                if c < 0x80 {
                    // Digits and signs, which code is full of, are often a token each.
                    let word = c == 0x20 || (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A)
                    if word { letters += 1 } else { signs += 1 }
                    i += 1
                }
                else if c < 0xE0 { other += 1; i += 2 }
                else if c < 0xF0 {
                    let next = i + 1 < n ? b[i + 1] : 0
                    if c == 0xE0, next == 0xB8 || next == 0xB9 { thai += 1 }
                    else if (c == 0xE2 && next >= 0xBA) || (c > 0xE2 && (c < 0xED || (c == 0xED && next <= 0x9F))) { cjk += 1 }
                    else { other += 1 }
                    i += 3
                } else { other += 2; i += 4 }
            }
        }
        // One step at a time, so the compiler has an easy job of it.
        var sum = Double(letters) / 4.5
        sum += Double(signs) * 0.75
        sum += Double(thai) * 0.5
        sum += Double(cjk) * 0.9
        sum += Double(other) / 2.5
        return Int(sum.rounded(.up))
    }

    /// The start of a text that fits in this many tokens.
    nonisolated static func cut(_ text: String, to room: Int) -> String {
        let all = tokens(text)
        guard all > room else { return text }
        return String(text.prefix(Int(Double(text.count) * Double(room) / Double(all))))
    }

    /// A message's words, counted once: the ring asks on every redraw.
    private static var seen: [String: (bytes: Int, tokens: Int)] = [:]
    static func words(_ m: ChatMessage) -> Int {
        let bytes = m.content.utf8.count
        if let s = seen[m.id], s.bytes == bytes { return s.tokens }
        let t = tokens(m.content) + 4
        if seen.count > 6000 { seen = [:] }
        seen[m.id] = (bytes, t)
        return t
    }

    /// A file's text. Files from before its size was kept are guessed.
    static func file(_ a: Attachment) -> Int {
        if let t = a.tokens { return t }
        let letters = min(60_000, a.kind == .pdf ? (a.pages ?? 1) * 2500 : (a.lines ?? 50) * 40)
        return Int(Double(letters) / 4.5)
    }

    /// "820", "12K", "1M"
    static func short(_ n: Int) -> String {
        if n >= 999_500 {
            let m = (Double(n) / 100_000).rounded() / 10
            return (m == m.rounded() ? String(Int(m)) : String(m)) + "M"
        }
        return n >= 1000 ? "\(Int((Double(n) / 1000).rounded()))K" : "\(n)"
    }

    /// What the model reads in place of the messages before a summary.
    static func said(_ summary: String) -> String {
        "[Summary of this chat up to here. The messages before it were compacted, so rely on this:]\n" + summary
    }

    /// "/compact", or "/compact the dates": what to look after, or nil when
    /// it isn't that command.
    static func command(_ text: String) -> String? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.lowercased().hasPrefix("/compact") else { return nil }
        let rest = t.dropFirst("/compact".count)
        guard rest.isEmpty || rest.first?.isWhitespace == true else { return nil }
        return rest.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The question that gets the summary (js/ai.js compactAsk).
    static func ask(_ focus: String) -> String {
        "Pause the conversation and write a summary of this whole chat so far. It will replace the messages above, so the chat must be able to go on from it alone.\n"
            + "- Write it in the language this chat is mostly in.\n"
            + "- Keep, exactly: what the user wants and prefers, what was decided, names, numbers, dates, links, and any code or text that will be needed again.\n"
            + "- Keep what matters from attached files and pictures: they won't be readable any more.\n"
            + "- End with what is still open and the next step.\n"
            + "- Use short headings and lists, under 900 words. No greeting, no questions, nothing new."
            + (focus.isEmpty ? "" : "\nPay special attention to: " + focus)
    }

    /// Asks the model for the summary of what it would have read.
    static func summary(of messages: [[String: Any]], focus: String, model: String, auth: AuthService) async -> ReplyResult {
        #if DEBUG
        if DemoMode.isOn {
            try? await Task.sleep(for: .seconds(DemoMode.screen == "context-working" ? 600 : 1))
            var r = ReplyResult()
            r.cancelled = Task.isCancelled
            r.text = "**What you're doing:** a debounced search box in plain JavaScript.\n\n- Wait 250 ms after the last key.\n- Cancel the older request.\n\n**Next:** test it on a slow connection."
            return r
        }
        #endif
        var list = messages
        // One turn at a time: some models refuse two in a row from one side.
        if let last = list.last, last["role"] as? String == "user" {
            if let text = last["content"] as? String {
                list[list.count - 1]["content"] = text + "\n\n---\n" + ask(focus)
            } else if let parts = last["content"] as? [[String: Any]] {
                list[list.count - 1]["content"] = parts + [["type": "text", "text": ask(focus)] as [String: Any]]
            }
        } else {
            list.append(["role": "user", "content": ask(focus)])
        }
        var r = await ReplyRunner.run(messages: list, model: model, effort: .low, plain: true, auth: auth, onProgress: { _ in })
        r.text = r.text.trimmingCharacters(in: .whitespacesAndNewlines)
        if r.error == nil, !r.cancelled, r.text.isEmpty || r.upstreamError {
            r.error = APIError.message(String(localized: "The model stopped before the summary was finished."))
        }
        return r
    }
}

/// What the next message would send, and what each part of it takes.
@MainActor
struct ContextEstimate {
    enum Kind: CaseIterable, Identifiable {
        case messages, summary, attachments, tools, skill, system
        var id: Self { self }
        var label: LocalizedStringKey {
            switch self {
            case .messages: return "Messages"
            case .summary: return "Summary"
            case .attachments: return "Attachments"
            case .tools: return "Connector tools"
            case .skill: return "Skill"
            case .system: return "System prompt"
            }
        }
        var color: Color {
            switch self {
            case .messages: return Theme.accent
            case .summary: return Color(red: 0.84, green: 0.41, blue: 0.66)
            case .attachments: return Color(red: 0.88, green: 0.51, blue: 0.24)
            case .tools: return Color(red: 0.55, green: 0.49, blue: 0.96)
            case .skill: return Color(red: 0.25, green: 0.68, blue: 0.55)
            case .system: return Theme.muted
            }
        }
    }

    private(set) var parts: [Kind: Int] = [:]
    let window: Int
    /// The messages that go, oldest first, and how many stay behind.
    private(set) var sent: [ChatMessage] = []
    private(set) var dropped = 0
    /// Room for the text of files (AttachmentStore.buildMessages).
    let docTokens: Int

    /// `skill` and `system` are the tokens of what this app adds itself;
    /// `connectors` is how many services the reply can use; `cap` sends at
    /// most this many messages.
    init(_ messages: [ChatMessage], model: String, skill: Int = 0, system: Int = 0, connectors: Int = 0,
         answer: Int = LuminaConfig.maxTokens, cap: Int? = nil) {
        window = ContextWindow.of(model)
        var list = messages.filter { $0.error == nil && ($0.content.contains { !$0.isWhitespace } || $0.hasAttachments) }
        // A summary stands for everything above it.
        if let i = list.lastIndex(where: { $0.compact == true }) { list = Array(list[i...]) }
        let all = list.count
        if let cap { list = Array(list.suffix(cap)) }

        let tools = min(64 * 120, connectors * 1200)
        let base = ContextWindow.systemTokens + system
        let usable = Double(window) * (1 - ContextWindow.slack)
        let room = max(4000, Int(usable) - answer - base - skill - tools)
        docTokens = Int(Double(room) * ContextWindow.docShare)

        var docs = docTokens, used = 0, start = list.count, pictures = false
        var words = [Kind: Int]()
        for i in list.indices.reversed() {
            let m = list[i], own = ContextWindow.words(m)
            var files = 0, mine = 0
            for a in m.attachments ?? [] {
                if a.kind == .image {
                    if !pictures { files += ContextWindow.imageTokens }
                } else {
                    let t = min(ContextWindow.file(a), max(0, docs - mine))
                    mine += t
                    files += t
                }
            }
            // The newest message always goes; the server says so if it's too big.
            if used + own + files > room, i < list.count - 1 { break }
            if !m.images.isEmpty { pictures = true }
            docs -= mine
            used += own + files
            words[m.compact == true ? .summary : .messages, default: 0] += own
            words[.attachments, default: 0] += files
            start = i
        }
        sent = Array(list[start...])
        dropped = all - sent.count
        if !sent.isEmpty {
            words[.system] = base
            words[.skill] = skill
            words[.tools] = tools
        }
        parts = words
    }

    var tokens: Int { parts.values.reduce(0, +) }
    /// What /compact can shorten.
    var shortens: Int { (parts[.messages] ?? 0) + (parts[.attachments] ?? 0) + (parts[.summary] ?? 0) }
    var isEmpty: Bool { sent.isEmpty }
    var fraction: Double { min(1, Double(tokens) / Double(max(1, window))) }

    /// "<1%", "12%"
    static func percent(_ f: Double) -> String { f > 0 && f < 0.01 ? "<1%" : "\(Int((f * 100).rounded()))%" }
    var percentText: String { Self.percent(fraction) }

    /// The messages as the model gets them: a summary goes as something you
    /// said, and several in a row from one side are one turn, because some
    /// models refuse two.
    var forModel: [ChatMessage] {
        var out: [ChatMessage] = []
        for m in sent {
            var next = m
            if m.compact == true {
                next.role = .user
                next.content = ContextWindow.said(m.content)
            }
            if let i = out.indices.last, out[i].role == next.role {
                out[i].content = [out[i].content, next.content].filter { !$0.isEmpty }.joined(separator: "\n\n")
                let files = (out[i].attachments ?? []) + (next.attachments ?? [])
                out[i].attachments = files.isEmpty ? nil : files
            } else {
                out.append(next)
            }
        }
        return out
    }

    /// The line /compact leaves: the summary, and the room before and after.
    static func mark(_ summary: String, was: Int, model: String) -> ChatMessage {
        var m = ChatMessage(role: .assistant, content: summary)
        m.compact = true
        m.was = was
        m.now = ContextEstimate([m], model: model).shortens
        return m
    }
}

// MARK: - The ring

/// A small ring in the message box that fills up with the chat. A tap shows
/// what fills it.
struct ContextRing: View {
    let estimate: ContextEstimate
    var side: CGFloat = 38
    var track: Color = Theme.borderStrong
    let action: () -> Void

    var body: some View {
        let f = estimate.fraction
        let line = StrokeStyle(lineWidth: 2.75, lineCap: .round)
        Button(action: action) {
            ZStack {
                Circle().stroke(track, style: line)
                Circle().trim(from: 0, to: max(0.03, f))
                    .stroke(f >= 0.9 ? Theme.danger : f >= 0.75 ? Color.orange : Theme.accent, style: line)
                    .rotationEffect(.degrees(-90))
            }
            .frame(width: 18, height: 18)
            .frame(width: side - 4, height: side)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .animation(.easeOut(duration: 0.3), value: f)
        .accessibilityLabel(Text("Context window"))
        .accessibilityValue(Text(verbatim: estimate.percentText))
        .accessibilityHint(Text("Shows what fills it"))
        .accessibilityIdentifier("context-ring")
    }
}

/// What fills the window, part by part, and Compact chat.
struct ContextMenuCard: View {
    let estimate: ContextEstimate
    /// A reply is being written: compacting waits.
    var busy = false
    let onCompact: () -> Void

    private var rows: [(kind: ContextEstimate.Kind, tokens: Int)] {
        ContextEstimate.Kind.allCases.compactMap { k in
            guard let n = estimate.parts[k], n > 0 else { return nil }
            return (k, n)
        }
    }

    var body: some View {
        FloatingMenu {
            VStack(alignment: .leading, spacing: 12) {
                head
                bar
                VStack(spacing: 9) {
                    ForEach(rows, id: \.kind) { r in row(Text(r.kind.label), r.tokens, r.kind.color) }
                    row(Text("Free space"), max(0, estimate.window - estimate.tokens), nil)
                }
                if estimate.dropped > 0 {
                    note(Text("Oldest \(estimate.dropped) messages are no longer sent."))
                }
                note(Text("Counted from the letters, so it's an estimate."))
            }
            .padding(.horizontal, MenuLook.edge)
            .padding(.top, 6)
            MenuLine()
            MenuRow(Text("Compact chat"), icon: "compact", off: busy || estimate.shortens < ContextWindow.compactFrom, action: onCompact)
                .accessibilityIdentifier("compact-chat")
            note(Text("Swaps the older messages for a summary. You can also type /compact."))
                .padding(.horizontal, MenuLook.edge)
                .padding(.bottom, 4)
        }
    }

    private var head: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Context window")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.muted)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: (estimate.fraction < 0.01 ? "" : "≈") + estimate.percentText)
                    .font(.system(size: 24, weight: .bold).monospacedDigit())
                    .foregroundStyle(Theme.text)
                Spacer(minLength: 0)
                Text(verbatim: "\(ContextWindow.short(estimate.tokens)) / \(ContextWindow.short(estimate.window))")
                    .font(.system(size: 14).monospacedDigit())
                    .foregroundStyle(Theme.textSecondary)
            }
        }
    }

    private var bar: some View {
        GeometryReader { g in
            HStack(spacing: 1.5) {
                ForEach(rows, id: \.kind) { r in
                    Rectangle().fill(r.kind.color)
                        .frame(width: max(2.5, g.size.width * CGFloat(r.tokens) / CGFloat(max(1, estimate.window))))
                }
                Spacer(minLength: 0)
            }
        }
        .frame(height: 8)
        .background(Theme.borderStrong)
        .clipShape(Capsule())
        .accessibilityHidden(true)
    }

    private func row(_ title: Text, _ tokens: Int, _ color: Color?) -> some View {
        HStack(spacing: 10) {
            Circle().fill(color ?? .clear)
                .overlay { if color == nil { Circle().strokeBorder(Theme.muted, lineWidth: 1) } }
                .frame(width: 9, height: 9)
            title.font(.system(size: 15)).foregroundStyle(Theme.text)
            Spacer(minLength: 6)
            Text(verbatim: ContextWindow.short(tokens)).foregroundStyle(Theme.textSecondary)
            Text(verbatim: ContextEstimate.percent(Double(tokens) / Double(max(1, estimate.window))))
                .foregroundStyle(Theme.muted)
                .frame(width: 42, alignment: .trailing)
        }
        .font(.system(size: 14).monospacedDigit())
        .lineLimit(1)
        .accessibilityElement(children: .combine)
    }

    private func note(_ text: Text) -> some View {
        text.font(.system(size: 12.5))
            .foregroundStyle(Theme.muted)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - In the chat

/// Where the chat was compacted: how much room that made, and the summary.
struct CompactMark: View {
    let summary: String
    var was: Int?
    var now: Int?
    @State private var open = DemoMode.screen == "context-summary"

    var body: some View {
        VStack(spacing: 10) {
            CompactLine {
                Text("Chat compacted").fontWeight(.medium)
                if let was, let now {
                    Text(verbatim: "≈\(ContextWindow.short(was)) → ≈\(ContextWindow.short(now))").monospacedDigit()
                }
            }
            Button { withAnimation(.snappy(duration: 0.25)) { open.toggle() } } label: {
                HStack(spacing: 5) {
                    Text(open ? "Hide the summary" : "Show the summary")
                    Icon("chevron.down", size: 13).rotationEffect(.degrees(open ? 180 : 0))
                }
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.textSecondary)
                .padding(.horizontal, 12)
                .frame(height: 32)
                .background(Capsule().fill(Theme.surface))
                .contentShape(Capsule())
            }
            .buttonStyle(PressableStyle())
            .accessibilityIdentifier("compact-summary")
            if open {
                Text(Self.styled(summary))
                    .font(.system(size: 14))
                    .lineSpacing(3)
                    .foregroundStyle(Theme.textSecondary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 4)
    }

    /// Bold and links; headings lose their #.
    private static func styled(_ s: String) -> AttributedString {
        let plain = s.replacingOccurrences(of: #"(?m)^#{1,6}\s+(.+)$"#, with: "**$1**", options: .regularExpression)
            .replacingOccurrences(of: #"(?m)^(\s*)[-*]\s+"#, with: "$1• ", options: .regularExpression)
        let how = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: plain, options: how)) ?? AttributedString(plain)
    }
}

/// While the summary is being written.
struct CompactingRow: View {
    let onStop: () -> Void

    var body: some View {
        VStack(spacing: 10) {
            CompactLine {
                ProgressView().controlSize(.small)
                Text("Compacting this chat…")
            }
            Button(action: onStop) {
                Text("Stop")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.textSecondary)
                    .padding(.horizontal, 14)
                    .frame(height: 32)
                    .background(Capsule().fill(Theme.surface))
                    .contentShape(Capsule())
            }
            .buttonStyle(PressableStyle())
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 4)
    }
}

/// Words between two thin lines across the chat.
private struct CompactLine<Words: View>: View {
    @ViewBuilder let words: () -> Words

    var body: some View {
        HStack(spacing: 10) {
            Rectangle().fill(Theme.borderStrong).frame(height: 0.75)
            HStack(spacing: 7) { words() }
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
                .fixedSize()
            Rectangle().fill(Theme.borderStrong).frame(height: 0.75)
        }
    }
}
