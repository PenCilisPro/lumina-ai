import SwiftUI
import Combine

/// Signed-in shell, laid out like the mobile website: a glass top bar,
/// the open space, a glass tab bar, and the sidebar that slides in from
/// the left (tap ☰ or swipe right).
struct RootView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store

    @State private var currentID: UUID?
    @State private var tab: AppTab = .chat
    @State private var drawerOpen = false
    @State private var drag: CGFloat = 0
    @State private var showSettings = false
    @State private var keyboardUp = false
    @State private var plan: String?
    /// Today's usage, 0–100, or nil when it isn't tracked (shown in the top bar).
    @State private var usagePercent: Int?

    var body: some View {
        GeometryReader { geo in
            let width = min(300, geo.size.width * 0.82)
            let offset = drawerOffset(width: width)
            let progress = 1 + offset / width     // 0 closed … 1 open

            ZStack(alignment: .leading) {
                AmbientBackground()

                content
                    .safeAreaInset(edge: .top, spacing: 0) {
                        TopBar(title: title, usagePercent: tab == .chat ? usagePercent : nil,
                               onMenu: { setDrawer(true) },
                               onNew: newChat)
                    }
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        if !keyboardUp {
                            TabBar(selection: $tab)
                                .transition(.move(edge: .bottom).combined(with: .opacity))
                        }
                    }

                Color.black.opacity(0.5 * progress)
                    .ignoresSafeArea()
                    .allowsHitTesting(drawerOpen)
                    .onTapGesture { setDrawer(false) }

                DrawerView(selection: $currentID,
                           onSelect: { id in
                               currentID = id
                               tab = .chat
                               setDrawer(false)
                           },
                           onNew: { newChat(); setDrawer(false) },
                           onScheduled: { tab = .schedule; setDrawer(false) },
                           onSettings: { setDrawer(false); showSettings = true },
                           onClose: { setDrawer(false) })
                    .frame(width: width)
                    .offset(x: offset)
                    .accessibilityHidden(!drawerOpen)
            }
            .simultaneousGesture(drawerSwipe(width: width))
        }
        .preferredColorScheme(.dark)
        .animation(.easeOut(duration: 0.2), value: keyboardUp)
        .sheet(isPresented: $showSettings) {
            NavigationStack {
                SettingsView()
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Done") { showSettings = false }
                        }
                    }
            }
            .environment(auth)
            .environment(store)
        }
        .task { await refreshPlan() }
        .onChange(of: store.isStreaming) { _, streaming in
            if !streaming { Task { await refreshPlan() } }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            keyboardUp = true
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            keyboardUp = false
        }
    }

    @ViewBuilder private var content: some View {
        switch tab {
        case .chat:
            ChatView(conversationID: $currentID, plan: plan)
        case .code, .bot, .schedule:
            WebOnlyView(tab: tab)
        }
    }

    private var title: String {
        switch tab {
        case .chat:
            if let c = store.conversation(currentID), !c.messages.isEmpty {
                return c.title.isEmpty ? String(localized: "Untitled") : c.title
            }
            return String(localized: "New chat")
        case .code: return "Lumina Code"
        case .bot: return "Lumina Bot"
        case .schedule: return String(localized: "Scheduled")
        }
    }

    private func newChat() {
        tab = .chat
        currentID = nil
    }

    // MARK: drawer

    private func drawerOffset(width: CGFloat) -> CGFloat {
        drawerOpen ? min(0, max(-width, drag)) : -width + max(0, min(width, drag))
    }

    private func setDrawer(_ open: Bool) {
        if open { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) {
            drawerOpen = open
            drag = 0
        }
    }

    /// Swipe right anywhere to pull the sidebar out, left to push it away.
    private func drawerSwipe(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 18)
            .onChanged { v in
                guard abs(v.translation.width) > abs(v.translation.height) * 1.4 else { return }
                if drawerOpen ? v.translation.width < 0 : v.translation.width > 0 {
                    drag = v.translation.width
                }
            }
            .onEnded { v in
                guard drag != 0 else { return }
                let projected = v.predictedEndTranslation.width
                if drawerOpen {
                    setDrawer(!(projected < -width / 2))
                } else {
                    setDrawer(projected > width / 2)
                }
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

enum AppTab: CaseIterable, Identifiable {
    case chat, code, bot, schedule
    var id: Self { self }

    var label: LocalizedStringKey {
        switch self {
        case .chat: return "Chat"
        case .code: return "Code"
        case .bot: return "Bot"
        case .schedule: return "Schedule"
        }
    }

    var icon: String {
        switch self {
        case .chat: return "bubble.left"
        case .code: return "apple.terminal"
        case .bot: return "face.smiling"
        case .schedule: return "clock"
        }
    }
}

// MARK: - Top bar

/// The glass capsule at the top: ☰, the chat's name and today's usage, ✎.
struct TopBar: View {
    let title: String
    let usagePercent: Int?
    let onMenu: () -> Void
    let onNew: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Button(action: onMenu) {
                Image(systemName: "line.3.horizontal")
                    .font(.system(size: 19, weight: .regular))
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel("Open menu")

            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: title)
                    .font(.system(size: 17, weight: .semibold))
                    .lineLimit(1)
                    .truncationMode(.tail)
                if let usagePercent {
                    Text(verbatim: "· \(usagePercent)%")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.muted)
                        .monospacedDigit()
                        .layoutPriority(1)
                }
            }

            Spacer(minLength: 4)

            Button(action: onNew) {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 19, weight: .regular))
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel("New chat")
        }
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 6)
        .frame(height: 54)
        .glass(Capsule())
        .padding(.horizontal, 10)
        .padding(.top, 2)
        .padding(.bottom, 4)
    }
}

// MARK: - Tab bar

/// Chat · Code · Bot · Schedule, a glass capsule with a sliding highlight.
struct TabBar: View {
    @Binding var selection: AppTab
    @Namespace private var pill

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.allCases) { t in
                let on = selection == t
                Button {
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { selection = t }
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: t.icon)
                            .font(.system(size: 19, weight: .regular))
                            .scaleEffect(on ? 1.08 : 1)
                        Text(t.label)
                            .font(.system(size: 12, weight: on ? .semibold : .medium))
                    }
                    .foregroundStyle(on ? Theme.text : Theme.muted)
                    .frame(maxWidth: .infinity)
                    .frame(height: 50)
                    .background {
                        if on {
                            Capsule()
                                .fill(Color.white.opacity(0.10))
                                .matchedGeometryEffect(id: "pill", in: pill)
                        }
                    }
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(5)
        .glass(Capsule(), tint: 0.82)
        .padding(.horizontal, 12)
        .padding(.bottom, 2)
        .sensoryFeedback(.selection, trigger: selection)
    }
}

// MARK: - Spaces that are on the website only (for now)

struct WebOnlyView: View {
    let tab: AppTab

    private var name: String {
        switch tab {
        case .code: return "Lumina Code"
        case .bot: return "Lumina Bot"
        default: return String(localized: "Scheduled")
        }
    }

    var body: some View {
        VStack(spacing: 16) {
            Spacer()
            Image(systemName: tab.icon)
                .font(.system(size: 40, weight: .light))
                .foregroundStyle(Theme.gradient)
            Text(verbatim: name)
                .font(.system(size: 24, weight: .semibold))
                .foregroundStyle(Theme.text)
            Text("Not in the app yet. Open it on the Lumina website.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
            Link(destination: LuminaConfig.backendURL) {
                Text("Open Lumina on the web")
                    .font(.system(size: 15, weight: .semibold))
                    .padding(.horizontal, 18)
                    .padding(.vertical, 11)
                    .foregroundStyle(Theme.text)
                    .glass(Capsule())
            }
            Spacer()
        }
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity)
    }
}
