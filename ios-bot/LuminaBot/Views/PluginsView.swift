import SwiftUI

/// Plugins, opened from the + menu: the connectors (shared with the main app
/// and the website) and your companion's skills, on the page both iPhone apps
/// share (PluginsPage).
struct PluginsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(\.dismiss) private var dismiss
    let connectors: ConnectorStore

    @State private var disconnecting: ConnectedRow?

    private var allowed: Bool { account.canUse(space: "connectors") }

    var body: some View {
        PluginsPage(items: apps + skills, note: note, onClose: { dismiss() }) { extra }
            .task { await connectors.load(auth: auth) }
            .modifier(ConnectorPrompts(store: connectors, auth: auth, disconnecting: $disconnecting))
            .presentationDetents([.large])
            .presentationCornerRadius(28)
            .sheetBackground()
            .preferredColorScheme(Theme.scheme)
            .tint(Theme.accent)
    }

    private var note: String? {
        if !allowed { return String(localized: "Connectors come with Pro. You can still see what's available.") }
        if !connectors.serverReady { return String(localized: "Connectors aren't set up on the Lumina server yet.") }
        return connectors.error
    }

    private var apps: [PluginItem] {
        // Plans are changed in the main app and on the website, so without one
        // the button only says which plan it takes; the note says the rest.
        connectors.plugins(auth: auth, pro: allowed ? nil : {}, disconnect: { disconnecting = $0 })
    }

    /// One skill at a time: turning one on turns the last one off.
    private var skills: [PluginItem] {
        BotSkill.all.map { s in
            let on = settings.skill == s.key
            return PluginItem(id: "skill:" + s.key, name: s.label, summary: s.summary, detail: String(localized: "Skill"),
                              mark: .line(PluginTopic.icon(s.topic)), topic: s.topic,
                              state: on ? .on("On", [PluginAction(title: "Turn off") { settings.skill = "" }]) : .add("Turn on"),
                              act: { settings.skill = s.key })
        }
    }

    private var extra: some View {
        @Bindable var settings = settings
        return VStack(alignment: .leading, spacing: 12) {
            Toggle(isOn: $settings.useConnectors) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Use in chat").font(.system(size: 16))
                    Text("Your companion reads from your apps when a message mentions one, like email, a repo or a doc. Other replies skip them so they start faster.")
                        .font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
            }
            .tint(Theme.accent)
            .disabled(!allowed || connectors.count == 0)
            .padding(14)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            Text("A skill changes how your companion answers until you turn it off. It keeps its own name and personality.")
                .font(.system(size: 13)).foregroundStyle(Theme.muted)
        }
    }
}
