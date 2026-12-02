import SwiftUI
import UIKit

struct ChatView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store

    @Binding var conversationID: UUID?
    let plan: String?
    let usagePercent: Int?
    let onShowHistory: () -> Void

    @AppStorage("model") private var modelID = "lumina-comet"
    @AppStorage("effort") private var effort: Effort = .medium
    @AppStorage("webSearch") private var webSearch = false

    @State private var draft = ""
    @State private var images: [Data] = []
    @State private var sendCount = 0
    @State private var lockedModel: LuminaModel?

    private var conversation: Conversation? { store.conversation(conversationID) }
    private var isStreamingHere: Bool {
        guard let id = conversationID else { return false }
        return store.streamingID == id
    }

    var body: some View {
        VStack(spacing: 0) {
            if let conversation, !conversation.messages.isEmpty {
                messageList(conversation)
            } else {
                emptyState
            }
            ComposerView(draft: $draft, images: $images, webSearch: $webSearch,
                         isStreaming: store.isStreaming, onSend: send, onStop: { store.stop() })
        }
        .background(Theme.background.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(action: onShowHistory) { Image(systemName: "line.3.horizontal") }
                    .accessibilityLabel("Chats")
            }
            ToolbarItem(placement: .principal) { titleBar }
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    conversationID = nil
                    draft = ""
                    images = []
                } label: { Image(systemName: "square.and.pencil") }
                .accessibilityLabel("New chat")
                .disabled(conversationID == nil)
            }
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
                LazyVStack(alignment: .leading, spacing: 22) {
                    ForEach(conv.messages) { m in
                        let isLast = m.id == conv.messages.last?.id
                        MessageView(message: m,
                                    isStreaming: isStreamingHere && isLast,
                                    onRetry: (m.isError && isLast && !store.isStreaming) ? retry : nil)
                            .id(m.id)
                    }
                    if isStreamingHere, let status = store.statusText {
                        Label(status, systemImage: "globe")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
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

    private var emptyState: some View {
        VStack(spacing: 14) {
            Spacer()
            Image("Logo")
                .resizable()
                .frame(width: 56, height: 56)
            Text("How can I help you today?")
                .font(.title2.weight(.semibold))
            Spacer()
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { hideKeyboard() }
    }

    /// "Trip to Japan · 23%" over the model picker, like the website's
    /// phone top bar. A new chat shows "New chat"; no % where usage isn't tracked.
    private var titleBar: some View {
        VStack(spacing: 1) {
            HStack(spacing: 5) {
                if let conversation, !conversation.messages.isEmpty {
                    Text(verbatim: conversation.title.isEmpty ? String(localized: "Untitled") : conversation.title)
                        .lineLimit(1)
                        .truncationMode(.tail)
                } else {
                    Text("New chat")
                }
                if let usagePercent {
                    Text(verbatim: "· \(usagePercent)%")
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                        .layoutPriority(1)
                }
            }
            .font(.headline)
            modelMenu
        }
        .frame(maxWidth: 260)
        .accessibilityElement(children: .contain)
    }

    private var modelMenu: some View {
        Menu {
            Picker("Model", selection: $modelID) {
                ForEach(LuminaModel.all) { m in
                    if m.isAvailable(on: plan) {
                        Text(m.name).tag(m.id)
                    } else {
                        Label(m.name, systemImage: "lock").tag(m.id)
                    }
                }
            }
            .pickerStyle(.inline)

            Picker(selection: $effort) {
                ForEach(Effort.allCases) { Text($0.label).tag($0) }
            } label: {
                Label("Thinking effort: \(effort.label)", systemImage: "brain")
            }
            .pickerStyle(.menu)
        } label: {
            HStack(spacing: 4) {
                Text(LuminaModel.named(modelID).name.replacingOccurrences(of: "Lumina ", with: ""))
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.secondary)
            }
            .foregroundStyle(.primary)
        }
    }

    // MARK: - Actions

    private func send() {
        var text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !images.isEmpty, !store.isStreaming else { return }
        if text.isEmpty { text = "What's in this photo?" }
        conversationID = store.send(text: text, images: images, to: conversationID, model: modelID,
                                    effort: effort, webSearch: webSearch, auth: auth)
        draft = ""
        images = []
        sendCount += 1
    }

    private func retry() {
        guard let id = conversationID else { return }
        store.retry(in: id, model: modelID, effort: effort, webSearch: webSearch, auth: auth)
    }
}

func hideKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}
