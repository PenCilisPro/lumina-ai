import SwiftUI

/// What was said on one call, on its own page. Opened from the call's row
/// in the chat (as a sheet) or from Call history (pushed).
struct CallTranscriptView: View {
    let callID: String
    let thread: String
    let companion: Companion
    let members: [Companion]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            CallTranscriptContent(callID: callID, thread: thread, companion: companion, members: members)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                }
        }
        .tint(Theme.accent)
    }
}

struct CallTranscriptContent: View {
    let callID: String
    let thread: String
    /// The companion for a one-to-one chat; group lines carry their speaker.
    let companion: Companion
    let members: [Companion]

    @Environment(ChatStore.self) private var chat
    @Environment(CompanionStore.self) private var companions

    private var record: CallRecord? { CallLog.shared.record(callID) }
    private var lines: [BotMessage] { chat.messages(thread).filter { $0.call == callID } }

    private func speaker(of m: BotMessage) -> Companion {
        if let id = m.speaker {
            let here: Companion? = members.first(where: { $0.id == id })
            if let c = here ?? companions.all.first(where: { $0.id == id }) { return c }
        }
        return companion
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                header
                if lines.isEmpty {
                    Text("Nothing was said on this call.")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.muted)
                        .padding(.top, 30)
                }
                ForEach(lines) { m in
                    MessageRow(message: m, companion: speaker(of: m), showName: !members.isEmpty)
                }
            }
            .padding(.vertical, 12)
        }
        .background(AmbientBackground())
        .navigationTitle(record?.title ?? companion.name)
        .navigationBarTitleDisplayMode(.inline)
    }

    private var header: some View {
        VStack(spacing: 4) {
            Image(systemName: "phone.fill")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Theme.accent)
                .frame(width: 42, height: 42)
                .background(Circle().fill(Theme.accent.opacity(0.14)))
            if let r = record {
                Text(verbatim: r.startedAt.formatted(date: .abbreviated, time: .shortened))
                    .font(.system(size: 15, weight: .semibold))
                Text(verbatim: CallRecord.durationText(r.duration) + " · " + String(localized: "\(lines.count) lines"))
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.bottom, 6)
    }
}

/// Every call in this chat, newest first. From the chat's More menu.
struct CallHistoryView: View {
    let thread: String
    let companion: Companion
    let members: [Companion]

    @Environment(ChatStore.self) private var chat
    @Environment(\.dismiss) private var dismiss
    @State private var open: CallRecord? = DemoMode.screen == "group-transcript" ? CallLog.shared.record("demo-call") : nil

    private var calls: [CallRecord] { CallLog.shared.calls(in: thread) }

    var body: some View {
        NavigationStack {
            List {
                Group {
                if calls.isEmpty {
                    Text("No calls yet. Tap the phone button at the top of the chat to start one.")
                        .foregroundStyle(Theme.muted)
                        .listRowBackground(Color.clear)
                }
                ForEach(calls) { r in
                    let lines = chat.messages(thread).filter { $0.call == r.id }
                    Button { open = r } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "phone.fill")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Theme.accent)
                                .frame(width: 34, height: 34)
                                .background(Circle().fill(Theme.accent.opacity(0.14)))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: r.startedAt.formatted(date: .abbreviated, time: .shortened))
                                    .font(.system(size: 16, weight: .medium))
                                Text(verbatim: lines.first(where: { $0.role == .user })?.text ?? String(localized: "Nothing was said"))
                                    .font(.system(size: 13))
                                    .foregroundStyle(Theme.muted)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 8)
                            Text(verbatim: CallRecord.durationText(r.duration))
                                .font(.system(size: 14).monospacedDigit())
                                .foregroundStyle(Theme.textSecondary)
                        }
                    }
                    .foregroundStyle(Theme.text)
                }
                }
                .themedRows()
            }
            .scrollContentBackground(.hidden)
            .background(AmbientBackground())
            .navigationTitle("Call history")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .navigationDestination(item: $open) { r in
                CallTranscriptContent(callID: r.id, thread: thread, companion: companion, members: members)
            }
        }
        .tint(Theme.accent)
    }
}

/// A finished call in the chat: one row instead of every line. Tap to read it.
struct CallRow: View {
    let record: CallRecord?
    let lines: [BotMessage]
    var onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 10) {
                Image(systemName: "phone.fill")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.accent)
                    .frame(width: 30, height: 30)
                    .background(Circle().fill(Theme.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 1) {
                    Text(verbatim: String(localized: "Call") + " · " + durationText)
                        .font(.system(size: 14, weight: .semibold))
                    Text(verbatim: String(localized: "\(lines.count) lines · Tap to read the transcript"))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .frame(maxWidth: 300)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.edge))
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .accessibilityLabel(Text(verbatim: String(localized: "Call") + ", " + durationText))
        .accessibilityHint(Text("Opens the transcript"))
    }

    private var durationText: String {
        if let r = record { return CallRecord.durationText(r.duration) }
        guard let a = lines.first?.createdAt, let b = lines.last?.createdAt else { return "" }
        return CallRecord.durationText(b.timeIntervalSince(a))
    }
}
