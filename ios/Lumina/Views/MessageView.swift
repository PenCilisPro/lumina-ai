import SwiftUI
import UIKit

/// One chat message, drawn like js/chat.js: the user's bubble with its
/// photos and files and ✎ edit; the reply with "Read …", the thinking
/// block, the web-search status, the answer, stop / error notes, and
/// copy · share · regenerate.
struct MessageView: View {
    let message: ChatMessage
    let isStreaming: Bool
    var statusText: String? = nil
    /// "Medium · Deep Think" under the thinking pulse.
    var thinkingNote: String = ""
    var onEdit: (() -> Void)? = nil
    var onRegenerate: (() -> Void)? = nil
    var onUpgrade: (() -> Void)? = nil
    /// Nothing was said after this one: its questions can be answered, and a
    /// checklist with something left can go on.
    var isLast = false
    /// The replies before it, for a checklist that is being carried on.
    var before: () -> [ChatMessage] = { [] }
    /// A tap on the questions or the checklist, sent as a message of yours.
    var onJob: (String, JobsLeft?) -> Void = { _, _ in }

    /// A command in this reply waiting for Allow.
    var pendingCommand: ActivityStep? = nil
    var onCommand: (_ allow: Bool, _ always: Bool) -> Void = { _, _ in }

    @State private var copied = 0
    @State private var showMemory = false
    @Environment(AuthService.self) private var auth
    @Environment(MemoryStore.self) private var memory
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    var body: some View {
        if message.compact == true {
            CompactMark(summary: message.content, was: message.was, now: message.now)
        } else if message.role == .user {
            userBubble
        } else {
            assistantReply
        }
    }

    private var voiceIcon: some View {
        Image(systemName: "waveform")
            .font(.system(size: 13 * AppSettings.shared.textScale, weight: .semibold))
            .foregroundStyle(Theme.muted)
            .accessibilityLabel(Text("Voice"))
    }

    /// What you said aloud starts with a small voice icon.
    private func voiced(_ text: Text) -> Text {
        guard message.voice == true else { return text }
        return Text(Image(systemName: "waveform")).font(.system(size: 13 * AppSettings.shared.textScale, weight: .semibold))
            .foregroundColor(Theme.muted) + Text(verbatim: " ") + text
    }

    private var userBubble: some View {
        HStack {
            Spacer(minLength: 56)
            VStack(alignment: .trailing, spacing: 8) {
                MessageAttachments(message: message)
                if !message.content.isEmpty {
                    voiced(Text(message.content))
                        .font(.system(size: 16 * AppSettings.shared.textScale))
                        .lineSpacing(5 * AppSettings.shared.textScale)
                        .foregroundStyle(Theme.text)
                        .textSelection(.enabled)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                        .contextMenu {
                            Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.content }
                            if let onEdit { Button("Edit", systemImage: "pencil", action: onEdit) }
                        }
                }
                if let onEdit {
                    Button(action: onEdit) {
                        Icon("pencil", size: 17)
                            .foregroundStyle(Theme.muted)
                            .frame(width: 32, height: 28)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Edit message")
                }
            }
        }
    }

    /// The reply without its blocks, its questions and its checklist (Jobs.swift).
    static func job(_ m: ChatMessage, live: Bool, before: [ChatMessage] = []) -> Jobs.Reply {
        let made = (m.steps ?? []).filter { [.file, .image].contains($0.kind) && $0.state == .done }.map(\.at)
        var r = Jobs.read(m.content, live: live, broken: m.stopped == true || m.cut == true || m.error != nil, worked: made)
        if let steps = r.steps, !before.isEmpty {
            r.steps = Jobs.withEarlier(steps, before.suffix(12).compactMap { b in
                b.role == .assistant && b.content.contains("```") ? job(b, live: false).steps : nil
            })
        }
        return r
    }

    private var assistantReply: some View {
        let live = isStreaming || message.pending == "sent"
        let job = Self.job(message, live: live, before: message.content.contains("```") ? before() : [])
        let parts = pieces(job)
        return VStack(alignment: .leading, spacing: 12) {
            if let via = message.via {
                Text(verbatim: via)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
            }

            if let reasoning = message.reasoning, !reasoning.isEmpty {
                ThinkBlock(reasoning: reasoning,
                           label: message.content.isEmpty && isStreaming
                               ? String(localized: "Thinking…")
                               : String(localized: "Thought for \(max(1, Int(((Double(message.thinkMs ?? 0)) / 1000).rounded())))s"),
                           startOpen: isStreaming && message.content.isEmpty)
            }

            // Under rows, the row itself shows that it's still going.
            if isStreaming && message.content.isEmpty && (message.reasoning ?? "").isEmpty && (message.steps ?? []).isEmpty {
                if let statusText {
                    StatusPulse(text: statusText, note: nil)
                } else {
                    StatusPulse(text: String(localized: "Thinking"), note: thinkingNote)
                }
            }

            ForEach(parts) { piece in
                if !piece.steps.isEmpty {
                    ActivityRow(steps: piece.steps, live: isStreaming && piece.last,
                                startOpen: DemoMode.screen == "chat-activity-open")
                }
                if !piece.text.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        // Before the reply's first word, when it was read aloud.
                        if message.voice == true && piece.id == parts.first(where: { !$0.text.isEmpty })?.id {
                            voiceIcon
                        }
                        MarkdownText(piece.text)
                            .font(.system(size: 16 * AppSettings.shared.textScale))
                            .lineSpacing(8 * AppSettings.shared.textScale)
                            .foregroundStyle(Theme.text)
                    }
                }
            }

            if let pendingCommand { CommandApproval(command: pendingCommand.subject, onAnswer: onCommand) }

            ForEach(message.made ?? []) { MadeFileCard(file: $0) }

            if message.voice != true {
                JobCards(id: message.id, ask: job.ask, asking: job.asking, steps: job.steps, live: live, last: isLast && !live,
                         look: JobLook(scale: AppSettings.shared.textScale), onSend: onJob)
            }

            if message.stopped == true && !isStreaming && message.error == nil {
                Text("Generation stopped.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
            }

            if message.cut == true && !isStreaming {
                Text("This reply was cut short.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
            }

            if message.pending != nil && !isStreaming { PendingReplyNote(message: message) }

            if let error = message.error {
                ErrorCard(error: error, onUpgrade: onUpgrade, onRetry: onRegenerate)
            }

            if message.memoryUpdated == true && !isStreaming { memoryNote }

            if !isStreaming && message.pending == nil && !message.content.isEmpty { actions }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(isPresented: $showMemory) {
            NavigationStack { MemorySettings(showsClose: true) }
                .environment(auth)
                .environment(memory)
                .themedSheet()
        }
    }

    /// The reply in order: what Lumina did, then what it said after it.
    private struct Piece: Identifiable {
        let id: Int
        var steps: [ActivityStep] = []
        var text = ""
        /// Nothing comes after its steps yet.
        var last = false
    }

    private func pieces(_ job: Jobs.Reply) -> [Piece] {
        let steps = message.steps ?? []
        guard !steps.isEmpty else { return [Piece(id: 0, text: job.text)] }
        let text = Array(job.text)
        // Where it happened, in the text without the blocks and the markers.
        let hidden = job.text.count != message.content.count
        var out: [Piece] = []
        func say(to end: Int, from start: Int) {
            guard end > start else { return }
            let t = String(text[start..<end]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !t.isEmpty else { return }
            if out.isEmpty { out.append(Piece(id: 0)) }
            out[out.count - 1].text += (out[out.count - 1].text.isEmpty ? "" : "\n\n") + t
        }
        var from = 0
        for s in steps {
            let place = hidden && s.at > 0 ? Jobs.read(String(message.content.prefix(s.at))).text.count : s.at
            let at = min(max(place, from), text.count)
            say(to: at, from: from)
            from = at
            if out.isEmpty || !out[out.count - 1].text.isEmpty { out.append(Piece(id: out.count)) }
            out[out.count - 1].steps.append(s)
        }
        say(to: text.count, from: from)
        if out[out.count - 1].text.isEmpty { out[out.count - 1].last = true }
        return out
    }

    /// "Memory updated" (js/chat.js .msg-memory): Lumina saved something
    /// from the message before this reply. Opens Settings › Memory.
    private var memoryNote: some View {
        Button { showMemory = true } label: {
            HStack(spacing: 6) {
                Icon("lightbulb", size: 14)
                Text("Memory updated")
            }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Theme.muted)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Capsule().fill(Theme.surface))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows what Lumina remembers")
    }

    /// Screen recordings (ios/scripts/animations.sh): copy twice, letting
    /// the tick turn back into the copy icon in between.
    private func playCopyDemo() async {
        guard DemoMode.screen == "anim-copy" else { return }
        for wait in [2.5, 2.8] {
            try? await Task.sleep(for: .seconds(wait))
            if Task.isCancelled { return }
            withAnimation(Motion.pick(Motion.swap, reduceMotion: reduceMotion)) { copied += 1 }
        }
    }

    private var actions: some View {
        HStack(spacing: 22) {
            Button {
                UIPasteboard.general.string = Jobs.plain(message.content)
                withAnimation(Motion.pick(Motion.swap, reduceMotion: reduceMotion)) { copied += 1 }
            } label: {
                // Copy turns into a tick for 1.5 s, then back.
                ZStack {
                    Icon(copied > 0 ? "checkmark" : "doc.on.doc", size: 19)
                        .id(copied > 0)
                        .transition(.iconSwap(reduceMotion: reduceMotion))
                }
                .foregroundStyle(copied > 0 ? Theme.accent : Theme.muted)
            }
            .accessibilityLabel(LocalizedStringKey(copied > 0 ? "Copied" : "Copy response"))
            .task { await playCopyDemo() }
            .task(id: copied) {
                guard copied > 0 else { return }
                try? await Task.sleep(for: .seconds(1.5))
                withAnimation(Motion.pick(Motion.swap, reduceMotion: reduceMotion)) { copied = 0 }
            }
            let reading = ReadAloud.shared.messageID == message.id || DemoMode.screen == "read-aloud"
            Button {
                ReadAloud.shared.toggle(message.id, text: Jobs.plain(message.content))
            } label: {
                Icon(reading ? "stop.circle" : "speaker.wave.2", size: 19)
                    .foregroundStyle(reading ? Theme.accent : Theme.muted)
            }
            .accessibilityLabel(LocalizedStringKey(reading ? "Stop reading" : "Read aloud"))
            ShareLink(item: Jobs.plain(message.content)) {
                Icon("square.and.arrow.up", size: 19)
            }
            .accessibilityLabel("Share")
            if let onRegenerate {
                Button(action: onRegenerate) { Icon("arrow.clockwise", size: 19) }
                    .accessibilityLabel("Regenerate response")
            }
        }
        .font(.system(size: 16))
        .foregroundStyle(Theme.muted)
        .buttonStyle(.plain)
        .padding(.leading, 2)
        .haptic(.success, trigger: copied) { _, new in new > 0 }
    }
}

/// "Thought for 4s" — the model's reasoning, open while it streams.
struct ThinkBlock: View {
    let reasoning: String
    let label: String
    let startOpen: Bool
    var mono = false
    @State private var open: Bool?

    var body: some View {
        let isOpen = open ?? startOpen
        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation(.easeOut(duration: 0.15)) { open = !isOpen }
            } label: {
                HStack(spacing: 6) {
                    Icon("sparkles", size: 16)
                    Text(verbatim: label)
                    Icon("chevron.right", size: 14)
                        .rotationEffect(.degrees(isOpen ? 90 : 0))
                }
                .font(.system(size: 14, weight: .medium, design: mono ? .monospaced : .default))
                .foregroundStyle(Theme.muted)
            }
            .buttonStyle(.plain)
            if isOpen {
                Text(verbatim: reasoning)
                    .font(.system(size: 14 * AppSettings.shared.textScale, design: mono ? .monospaced : .default))
                    .foregroundStyle(Theme.textSecondary)
                    .textSelection(.enabled)
                    .padding(.leading, 12)
                    .overlay(alignment: .leading) { Rectangle().fill(Theme.edge).frame(width: 2) }
            }
        }
    }
}

/// A command Lumina wants to run on your computer: nothing runs until you
/// tap Allow.
struct CommandApproval: View {
    let command: String
    let onAnswer: (_ allow: Bool, _ always: Bool) -> Void

    private var isLong: Bool { command.count > 480 || command.split(separator: "\n").count > 12 }

    private var script: some View {
        Text(verbatim: command)
            .font(.system(size: 13, design: .monospaced))
            .foregroundStyle(Theme.text)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            // All of it, wrapped: nobody should allow a command they can't
            // read to the end. Long scripts scroll, with the bar showing.
            if isLong {
                ScrollView { script }
                    .frame(height: 240)
                    .scrollIndicators(.visible)
            } else {
                script
            }
            HStack(spacing: 8) {
                Button("Allow") { onAnswer(true, false) }.buttonStyle(PrimaryButtonStyle())
                Button("Not now") { onAnswer(false, false) }.buttonStyle(GhostButtonStyle())
                Spacer(minLength: 0)
                Button("Always in this chat") { onAnswer(true, true) }
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.muted)
                    .buttonStyle(.plain)
            }
        }
        .padding(14)
        .card(radius: 18)
    }
}

/// The pulsing dot with "Thinking…" or "Searching the web…".
struct StatusPulse: View {
    let text: String
    let note: String?

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(Theme.gradient)
                .frame(width: 9, height: 9)
                .phaseAnimator([0.4, 1.0]) { v, phase in v.opacity(phase) } animation: { _ in .easeInOut(duration: 0.7) }
            Text(verbatim: text + "…")
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
            if let note, !note.isEmpty {
                Text(verbatim: note)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

/// A failed reply: title, what happened, and See plans / Try again.
struct ErrorCard: View {
    let error: ReplyError
    var onUpgrade: (() -> Void)?
    var onRetry: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label {
                Text(verbatim: error.title).font(.system(size: 15, weight: .semibold))
            } icon: {
                Icon("exclamationmark.triangle", size: 17)
            }
            .foregroundStyle(Color(hex: 0xf8a5a5))
            Text(verbatim: error.detail)
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                if error.action == "upgrade", let onUpgrade {
                    Button("See plans", action: onUpgrade).buttonStyle(PrimaryButtonStyle())
                }
                if let onRetry {
                    Button("Try again", systemImage: "arrow.clockwise", action: onRetry).buttonStyle(GhostButtonStyle())
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(hex: 0xf87171).opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color(hex: 0xf87171).opacity(0.25), lineWidth: 1))
    }
}
