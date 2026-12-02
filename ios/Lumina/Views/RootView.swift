import SwiftUI

/// Signed-in shell: the chat screen, with chat history in a sheet.
struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store

    @State private var currentID: UUID?
    @State private var showHistory = false
    @State private var plan: String?
    /// Today's usage, 0–100, or nil when it isn't tracked (shown in the top bar).
    @State private var usagePercent: Int?

    var body: some View {
        NavigationStack {
            ChatView(conversationID: $currentID, plan: plan, usagePercent: usagePercent,
                     onShowHistory: { showHistory = true })
        }
        .sheet(isPresented: $showHistory) {
            HistoryView(selection: $currentID)
        }
        .task { await refreshPlan() }
        .onChange(of: store.isStreaming) { _, streaming in
            if !streaming { Task { await refreshPlan() } }
        }
    }

    /// The plan decides which models are unlocked (js/plans.js on the web).
    private func refreshPlan() async {
        guard let token = try? await auth.validAccessToken(),
              let usage = try? await LuminaAPI.usage(token: token) else { return }
        plan = usage.plan
        usagePercent = usage.local == true ? nil : usage.fraction.map { Int(($0 * 100).rounded()) }
    }
}
