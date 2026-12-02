import SwiftUI
import UIKit

struct MessageView: View {
    let message: ChatMessage
    let isStreaming: Bool
    var onRetry: (() -> Void)?

    @State private var copied = 0
    @State private var showReasoning = false

    var body: some View {
        if message.role == .user {
            userBubble
        } else {
            assistantReply
        }
    }

    private var userBubble: some View {
        HStack {
            Spacer(minLength: 48)
            VStack(alignment: .trailing, spacing: 8) {
                if !message.images.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(Array(message.images.enumerated()), id: \.offset) { _, data in
                            if let ui = UIImage(data: data) {
                                Image(uiImage: ui)
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: 96, height: 96)
                                    .clipShape(RoundedRectangle(cornerRadius: 14))
                            }
                        }
                    }
                }
                if !message.text.isEmpty {
                    Text(message.text)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                        .contextMenu {
                            Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.text }
                        }
                }
            }
        }
    }

    private var assistantReply: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !message.reasoning.isEmpty {
                DisclosureGroup(isExpanded: $showReasoning) {
                    Text(message.reasoning)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                        .padding(.top, 6)
                } label: {
                    Label(isStreaming && message.text.isEmpty ? LocalizedStringKey("Thinking…") : LocalizedStringKey("Thought process"),
                          systemImage: "sparkles")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .tint(.secondary)
            }

            if message.isError {
                Label(message.text, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.orange)
                if let onRetry {
                    Button("Try again", systemImage: "arrow.clockwise", action: onRetry)
                        .buttonStyle(.bordered)
                }
            } else if message.text.isEmpty && isStreaming {
                if message.reasoning.isEmpty {
                    Image(systemName: "circle.fill")
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.gradient)
                        .symbolEffect(.pulse)
                        .padding(.vertical, 6)
                }
            } else {
                MarkdownText(message.text)
                if !isStreaming { actions }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var actions: some View {
        HStack(spacing: 18) {
            Button {
                UIPasteboard.general.string = message.text
                copied += 1
            } label: {
                Image(systemName: copied > 0 ? "checkmark" : "doc.on.doc")
            }
            .accessibilityLabel("Copy")
            ShareLink(item: message.text) {
                Image(systemName: "square.and.arrow.up")
            }
            .accessibilityLabel("Share")
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .sensoryFeedback(.success, trigger: copied)
    }
}
