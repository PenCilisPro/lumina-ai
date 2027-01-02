import SwiftUI
import UIKit

/// Long-press a message: a row of reactions above it and Reply, Copy and
/// (for a companion's reply) Report under it, over a dimmed chat, like
/// Messages. Tap outside to close.
struct MessageActionsOverlay: View {
    let message: BotMessage
    /// Name shown over a companion's message (group chats), or nil.
    var speaker: Companion? = nil
    var onReact: (String) -> Void
    var onReply: () -> Void
    var onReport: () -> Void
    /// Change your message, when it's one of the last things you said.
    var onEdit: (() -> Void)? = nil
    /// Another version of this reply, when it's the newest.
    var onRedo: (() -> Void)? = nil
    var onClose: () -> Void

    /// Your six most recent reactions, filled up with the usual ones.
    @State private var quick = EmojiRecents.quick
    @State private var picking = DemoMode.screen == "emoji-picker"
    @State private var shown = false
    @State private var copied = false

    private var mine: Bool { message.role == .user }

    var body: some View {
        ZStack {
            Rectangle()
                .fill(.ultraThinMaterial)
                .overlay(Color.black.opacity(0.25))
                .ignoresSafeArea()
                .onTapGesture(perform: onClose)
                .accessibilityAddTraits(.isButton)
                .accessibilityLabel(Text("Close"))

            VStack(alignment: mine ? .trailing : .leading, spacing: 10) {
                reactionBar
                preview
                actions
            }
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
            .scaleEffect(shown ? 1 : 0.92, anchor: mine ? .trailing : .leading)
            .opacity(shown ? 1 : 0)
        }
        .onAppear { withAnimation(.spring(response: 0.32, dampingFraction: 0.8)) { shown = true } }
    }

    private func react(_ e: String) {
        // Taking your reaction off doesn't count as using that emoji.
        if message.reaction != e { EmojiRecents.note(e) }
        onReact(e)
    }

    private var reactionBar: some View {
        HStack(spacing: 4) {
            ForEach(quick, id: \.self) { e in
                Button {
                    Feedback.tap()
                    react(e)
                } label: {
                    Text(verbatim: e)
                        .font(.system(size: 26))
                        .frame(width: 42, height: 42)
                        .background(Circle().fill(message.reaction == e ? Theme.accent.opacity(0.28) : .clear))
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel(Text(verbatim: e))
                .accessibilityAddTraits(message.reaction == e ? .isSelected : [])
            }
            Button { picking = true } label: {
                Image(systemName: "plus")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(Theme.textSecondary)
                    .frame(width: 42, height: 42)
                    .background(Circle().fill(Theme.surface))
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel(Text("More emoji"))
        }
        .padding(6)
        .sheet(isPresented: $picking) {
            EmojiPickerSheet(current: message.reaction) { e in react(e) }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .sheetBackground()
        }
        .background(Capsule().fill(Theme.raised))
        .overlay(Capsule().strokeBorder(Theme.borderStrong, lineWidth: 1))
        .shadow(color: .black.opacity(0.25), radius: 16, y: 6)
    }

    private var preview: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let speaker {
                Text(verbatim: speaker.name)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(speaker.nameColor)
            }
            ScrollView {
                Text(verbatim: message.text)
                    .font(.system(size: 16))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(maxHeight: 260)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(mine ? Theme.bubble : Theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .frame(maxWidth: 320, alignment: mine ? .trailing : .leading)
    }

    private var actions: some View {
        VStack(spacing: 0) {
            row(String(localized: "Reply"), "arrowshape.turn.up.left", action: onReply)
            if let onEdit {
                Divider().overlay(Theme.edge)
                row(String(localized: "Edit"), "pencil", action: onEdit)
            }
            if let onRedo {
                Divider().overlay(Theme.edge)
                row(String(localized: "Try again"), "arrow.clockwise", action: onRedo)
            }
            Divider().overlay(Theme.edge)
            row(copied ? String(localized: "Copied") : String(localized: "Copy"),
                copied ? "checkmark" : "doc.on.doc") {
                UIPasteboard.general.string = message.ask.map { Jobs.plain(Jobs.write(message.text, $0)) } ?? message.text
                copied = true
                Task {
                    try? await Task.sleep(for: .milliseconds(600))
                    onClose()
                }
            }
            if !mine {
                Divider().overlay(Theme.edge)
                if message.reported == true {
                    HStack {
                        Text("Reported").foregroundStyle(Theme.muted)
                        Spacer()
                        Image(systemName: "flag.fill").foregroundStyle(Theme.muted)
                    }
                    .font(.system(size: 16))
                    .padding(.horizontal, 16)
                    .frame(height: 46)
                } else {
                    row(String(localized: "Report"), "flag", danger: true, action: onReport)
                }
            }
        }
        .frame(width: 250)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.raised))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.borderStrong, lineWidth: 1))
        .shadow(color: .black.opacity(0.25), radius: 16, y: 6)
    }

    private func row(_ title: String, _ icon: String, danger: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(verbatim: title)
                Spacer()
                Image(systemName: icon)
            }
            .font(.system(size: 16))
            .foregroundStyle(danger ? Theme.danger : Theme.text)
            .padding(.horizontal, 16)
            .frame(height: 46)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// The emoji you reacted with, pinned to the bubble's corner.
struct ReactionBadge: View {
    let emoji: String
    /// A companion's reaction to your message; nil for your own.
    var by: String? = nil
    var body: some View {
        Text(verbatim: emoji)
            .font(.system(size: 15))
            .padding(.horizontal, 6)
            .padding(.vertical, 3)
            .background(Capsule().fill(Theme.raised))
            .overlay(Capsule().strokeBorder(Theme.borderStrong, lineWidth: 1))
            .accessibilityLabel(by.map { Text("\($0) reacted \(emoji)") } ?? Text("You reacted \(emoji)"))
    }
}

/// The message a reply answers: a line on the left and a short excerpt.
struct QuoteView: View {
    let quote: BotMessage.Quote
    let name: String
    var body: some View {
        HStack(spacing: 8) {
            RoundedRectangle(cornerRadius: 2).fill(Theme.accent).frame(width: 3)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: name).font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.accent)
                Text(verbatim: quote.text).font(.system(size: 13)).foregroundStyle(Theme.textSecondary).lineLimit(2)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}

/// Over the message box while you reply: what you're answering, and an x.
struct ReplyBar: View {
    let quote: BotMessage.Quote
    let name: String
    var onCancel: () -> Void
    var body: some View {
        HStack(spacing: 8) {
            QuoteView(quote: quote, name: String(localized: "Replying to \(name)"))
            Spacer(minLength: 0)
            Button(action: onCancel) {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 18))
                    .foregroundStyle(Theme.muted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Cancel reply"))
        }
        .padding(.horizontal, 14)
        .padding(.top, 10)
    }
}

/// Over the message box while you change a message, and an x to leave it.
struct EditBar: View {
    var onCancel: () -> Void
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "pencil").font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.accent)
            VStack(alignment: .leading, spacing: 1) {
                Text("Editing your message").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.accent)
                Text("The reply is written again when you send.").font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
            }
            Spacer(minLength: 0)
            Button(action: onCancel) {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 18))
                    .foregroundStyle(Theme.muted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("Cancel editing"))
        }
        .padding(.horizontal, 14)
        .padding(.top, 10)
    }
}

/// Report a companion's reply: a reason, an optional note, Send.
struct ReportSheet: View {
    let message: BotMessage
    let companionName: String
    /// Throws when the report couldn't be sent.
    var onSend: (_ reason: String, _ note: String) async throws -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var reason = DemoMode.screen == "report" ? "wrong" : ""
    @State private var note = ""
    @State private var sending = false
    @State private var error: String? = nil

    static let reasons: [(id: String, label: LocalizedStringKey, icon: String)] = [
        ("harmful", "Harmful or unsafe", "exclamationmark.shield"),
        ("wrong", "Wrong or made up", "questionmark.circle"),
        ("inappropriate", "Rude or inappropriate", "hand.raised"),
        ("other", "Something else", "ellipsis.circle")
    ]

    var body: some View {
        NavigationStack {
            Form {
                Group {
                Section {
                    Text(verbatim: message.text)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.textSecondary)
                        .lineLimit(4)
                } header: {
                    Text(verbatim: companionName)
                }
                Section("What's wrong with it?") {
                    ForEach(Self.reasons, id: \.id) { r in
                        Button { reason = r.id } label: {
                            HStack {
                                Label(r.label, systemImage: r.icon)
                                Spacer()
                                if reason == r.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                            }
                            .contentShape(Rectangle())
                        }
                        .foregroundStyle(Theme.text)
                    }
                }
                Section {
                    TextField("Add details (optional)", text: $note, prompt: .hint("Add details (optional)"), axis: .vertical)
                        .lineLimit(2...5)
                } footer: {
                    Text("The reply, your note and the few messages before it go to the Lumina team to review. It's not sent to \(companionName), and the chat stays on your phone.")
                }
                if let error {
                    Section { Text(verbatim: error).foregroundStyle(Theme.danger).font(.system(size: 14)) }
                }
                }
                .themedRows()
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Report reply")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if sending {
                        ProgressView()
                    } else {
                        Button("Send") { send() }.disabled(reason.isEmpty)
                    }
                }
            }
        }
        .tint(Theme.accent)
        .interactiveDismissDisabled(sending)
    }

    private func send() {
        sending = true
        error = nil
        Task {
            do {
                try await onSend(reason, note.trimmingCharacters(in: .whitespacesAndNewlines))
                dismiss()
            } catch let e as APIError where e.code == "reports_off" {
                error = String(localized: "Reports aren't switched on yet. Please try again later.")
            } catch {
                self.error = APIError.describe(error)
            }
            sending = false
        }
    }
}
