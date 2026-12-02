import SwiftUI
import UIKit
import Combine

/// The chat space: the conversation (or the welcome screen) above the
/// glass composer. The top bar and tab bar live in RootView.
struct ChatView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store

    @Binding var conversationID: UUID?
    let plan: String?

    @AppStorage("model") private var modelID = "lumina-comet"
    @AppStorage("effort") private var effort: Effort = .medium
    @AppStorage("webSearch") private var webSearch = false
    @AppStorage("deepThink") private var deepThink = false

    @State private var draft = ""
    @State private var images: [Data] = []
    @State private var pickPhotos = false
    @State private var sendCount = 0
    @State private var lockedModel: LuminaModel?

    private var conversation: Conversation? { store.conversation(conversationID) }
    private var isStreamingHere: Bool {
        guard let id = conversationID else { return false }
        return store.streamingID == id
    }

    var body: some View {
        Group {
            if let conversation, !conversation.messages.isEmpty {
                messageList(conversation)
            } else {
                WelcomeView(onPrompt: { prompt, photo in
                    draft = prompt
                    if photo { pickPhotos = true }
                })
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ComposerView(draft: $draft, images: $images, webSearch: $webSearch, deepThink: $deepThink,
                         modelID: $modelID, effort: $effort, pickPhotos: $pickPhotos, plan: plan,
                         isStreaming: store.isStreaming, onSend: send, onStop: { store.stop() })
        }
        .sensoryFeedback(.impact(weight: .light), trigger: sendCount)
        .onChange(of: modelID) { old, new in
            let m = LuminaModel.named(new)
            if !m.isAvailable(on: plan) {
                lockedModel = m
                modelID = old
            }
        }
        .onChange(of: plan) { _, newPlan in
            if !LuminaModel.named(modelID).isAvailable(on: newPlan) { modelID = "lumina-comet" }
        }
        .onChange(of: conversationID) {
            draft = ""
            images = []
        }
        .alert(item: $lockedModel) { m in
            Alert(title: Text(m.name),
                  message: Text("\(m.name) is included with Pro and higher plans. Plans can be changed on the Lumina website."),
                  dismissButton: .default(Text("OK")))
        }
    }

    // MARK: - Pieces

    private func messageList(_ conv: Conversation) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 26) {
                    ForEach(conv.messages) { m in
                        let isLast = m.id == conv.messages.last?.id
                        MessageView(message: m,
                                    isStreaming: isStreamingHere && isLast,
                                    onRetry: (isLast && m.role == .assistant && !store.isStreaming) ? retry : nil)
                            .id(m.id)
                    }
                    if isStreamingHere, let status = store.statusText {
                        Label(status, systemImage: "globe")
                            .font(.system(size: 14))
                            .foregroundStyle(Theme.muted)
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(.horizontal, 12)
                .padding(.top, 14)
                .padding(.bottom, 16)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
            }
            .id(conv.id)
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: conv.messages.count) {
                withAnimation { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: conv.messages.last?.text) {
                if isStreamingHere { proxy.scrollTo("bottom", anchor: .bottom) }
            }
        }
    }

    // MARK: - Actions

    /// Deep Think asks for at least high effort, like the web's 💡 button.
    private var sendEffort: Effort {
        guard deepThink else { return effort }
        return effort == .xhigh ? .xhigh : .high
    }

    private func send() {
        var text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !images.isEmpty, !store.isStreaming else { return }
        if text.isEmpty { text = "What's in this photo?" }
        conversationID = store.send(text: text, images: images, to: conversationID, model: modelID,
                                    effort: sendEffort, webSearch: webSearch, auth: auth)
        draft = ""
        images = []
        sendCount += 1
    }

    private func retry() {
        guard let id = conversationID else { return }
        store.retry(in: id, model: modelID, effort: sendEffort, webSearch: webSearch, auth: auth)
    }
}

// MARK: - Welcome

/// The empty chat: the typed time-of-day greeting and suggestion chips.
struct WelcomeView: View {
    let onPrompt: (_ prompt: String, _ photo: Bool) -> Void

    private struct Chip: Identifiable {
        let title: LocalizedStringKey
        let icon: String
        let prompt: String
        var photo = false
        var id: String { icon }
    }

    private let chips: [Chip] = [
        Chip(title: "Ask about a photo", icon: "photo", prompt: "What's in this photo?", photo: true),
        Chip(title: "Explain something simply", icon: "lightbulb", prompt: "Explain quantum computing simply"),
        Chip(title: "Make a study plan", icon: "book.closed", prompt: "Create a study plan")
    ]

    var body: some View {
        VStack(spacing: 36) {
            Spacer(minLength: 20)
            GreetingView()
                .padding(.horizontal, 20)
            FlowLayout(spacing: 10) {
                ForEach(chips) { chip in
                    Button { onPrompt(chip.prompt, chip.photo) } label: {
                        HStack(spacing: 10) {
                            Image(systemName: chip.icon)
                                .font(.system(size: 16))
                            Text(chip.title)
                                .font(.system(size: 16))
                        }
                        .foregroundStyle(Theme.text.opacity(0.9))
                        .padding(.horizontal, 16)
                        .frame(height: 40)
                        .glass(Capsule(), tint: 0.35)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 20)
            Spacer(minLength: 20)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { hideKeyboard() }
    }
}

/// "Good morning. What can I help with?", typed in letter by letter. Every
/// letter is laid out from the start (the rest are clear) so the text
/// never jumps while it types.
struct GreetingView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = 0
    @State private var line = GreetingView.lineForNow()

    private static let slots: [(Int, String)] = [
        (0, "Burning the midnight oil?"),
        (5, "Up early. What’s first?"),
        (8, "Good morning. What can I help with?"),
        (12, "Midday already. What do you need?"),
        (14, "Good afternoon. What are we working on?"),
        (18, "Good evening. What’s on your mind?"),
        (21, "Winding down? I’m still here.")
    ]

    static func lineForNow() -> String {
        let h = Calendar.current.component(.hour, from: Date())
        let key = slots.last { h >= $0.0 }?.1 ?? slots[0].1
        return NSLocalizedString(key, comment: "Welcome greeting")
    }

    var body: some View {
        let chars = Array(line)
        let visible = reduceMotion ? chars.count : shown
        Text(Self.attributed(chars, visible: visible))
            .font(.system(size: 27, weight: .semibold))
            .tracking(-0.2)
            .multilineTextAlignment(.center)
            .accessibilityLabel(line)
            .task(id: line) {
                guard !reduceMotion else { return }
                shown = 0
                try? await Task.sleep(for: .milliseconds(260))
                for i in chars.indices {
                    shown = i + 1
                    var ms = Int.random(in: 34...60)
                    if ".?!。？！".contains(chars[i]) { ms += 220 } else if chars[i] == "," { ms += 120 }
                    try? await Task.sleep(for: .milliseconds(ms))
                    if Task.isCancelled { return }
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
                line = Self.lineForNow()
            }
    }

    private static func attributed(_ chars: [Character], visible: Int) -> AttributedString {
        var seen = AttributedString(String(chars.prefix(visible)))
        seen.foregroundColor = Theme.text
        var rest = AttributedString(String(chars.dropFirst(visible)))
        rest.foregroundColor = Color.clear
        return seen + rest
    }
}

/// Lays chips out in centered rows that wrap, like the web's flex-wrap.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(0, rows.count - 1))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX + (bounds.width - row.width) / 2
            for i in row.indices {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row { var indices: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for i in subviews.indices {
            let size = subviews[i].sizeThatFits(.unspecified)
            let needed = row.indices.isEmpty ? size.width : row.width + spacing + size.width
            if needed > width, !row.indices.isEmpty {
                rows.append(row)
                row = Row()
            }
            row.width = row.indices.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.indices.append(i)
        }
        if !row.indices.isEmpty { rows.append(row) }
        return rows
    }
}

func hideKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}
