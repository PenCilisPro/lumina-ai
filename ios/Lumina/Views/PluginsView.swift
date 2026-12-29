import SwiftUI

/// The marketplace: every connector (shared with the website, the desktop
/// app and Lumina Bot) and every skill in js/market.js, on the page both
/// iPhone apps share (PluginsPage). Opened from the + menu and Library.
struct PluginsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(ConnectorStore.self) private var connectors
    @Environment(SkillStore.self) private var skills
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss

    @State private var disconnecting: ConnectedRow?
    @State private var error: String?

    private var allowed: Bool { account.canUse(space: "connectors") }

    var body: some View {
        NavigationStack {
            PluginsPage(items: apps + marketSkills, note: note, onClose: { dismiss() }) { extra }
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: CodeAddRoute.self) { _ in
                    CodeSkillsView().toolbar(.visible, for: .navigationBar)
                }
        }
        .task { await connectors.load(auth: auth) }
        .modifier(ConnectorPrompts(store: connectors, auth: auth, disconnecting: $disconnecting))
        .alert("Couldn't install that", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) { error = nil }
        } message: {
            Text(verbatim: error ?? "")
        }
        .presentationDetents([.large])
        .presentationCornerRadius(28)
        .presentationBackground(Theme.background)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }

    private var note: String? {
        if !allowed { return String(localized: "Connectors come with Pro. You can still see what's available.") }
        if !connectors.serverReady { return String(localized: "Connectors aren't set up on the Lumina server yet.") }
        return connectors.error
    }

    private var apps: [PluginItem] {
        connectors.plugins(auth: auth, pro: allowed ? nil : {
            router.upgrade(String(localized: "Connectors are included with Pro and above."))
        }, disconnect: { disconnecting = $0 })
    }

    private var marketSkills: [PluginItem] {
        skills.market.map { s in
            PluginItem(id: "skill:" + s.id, name: s.label, summary: s.desc,
                       detail: String(localized: "Skill") + " · " + s.by,
                       mark: .line(PluginTopic.icon(s.cat)), topic: s.cat, state: state(of: s), act: { install(s) })
        }
    }

    private func state(of s: MarketSkill) -> PluginItem.State {
        if skills.busy.contains(s.id) { return .busy }
        guard let have = skills.installedCopy(of: s) else { return .add("Add") }
        return .on("Added", [
            PluginAction(title: "Use in chat") { settings.skill = have.id },
            PluginAction(title: "Use in Lumina Code") { settings.codeSkill = have.id },
            PluginAction(title: "Remove", destructive: true) {
                if settings.skill == have.id { settings.skill = "" }
                if settings.codeSkill == have.id { settings.codeSkill = "" }
                skills.remove(have.id)
            }
        ])
    }

    private func install(_ s: MarketSkill) {
        Task {
            do { _ = try await skills.install(s) } catch { self.error = error.localizedDescription }
        }
    }

    /// Under what's connected: the switch, and skills from elsewhere.
    private var extra: some View {
        @Bindable var settings = settings
        return VStack(alignment: .leading, spacing: 12) {
            Toggle(isOn: $settings.codeConnectors) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Use in chats and Lumina Code").font(.system(size: 16))
                    Text("Lumina reads from your connected apps when a question needs them.")
                        .font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
            }
            .tint(Theme.accent)
            .disabled(!allowed || connectors.count == 0)
            .padding(14)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            NavigationLink(value: CodeAddRoute.skills) {
                ToolRow(title: "Your own skills", icon: "square.stack.3d.up", chevron: true)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            }
            .buttonStyle(.plain)
            Text("A skill is text the model follows while it's on, so only install ones you trust. Scripts that come with a skill are never run.")
                .font(.system(size: 13)).foregroundStyle(Theme.muted)
        }
    }
}
