import SwiftUI

/// Library, opened from the sidebar: your skills, your connectors and the
/// skills marketplace, the same screens as Lumina Code's + sheet.
struct LibrarySheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(AppSettings.self) private var settings
    @Environment(SkillStore.self) private var skills
    @Environment(ConnectorStore.self) private var connectors
    @Environment(\.dismiss) private var dismiss

    @State private var path: [CodeAddRoute]

    init() {
        var start: [CodeAddRoute] = []
        switch DemoMode.screen {
        case "library-connectors": start = [.connectors]
        case "library-skills": start = [.skills]
        case "library-market": start = [.market]
        default: break
        }
        _path = State(initialValue: start)
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    NavigationLink(value: CodeAddRoute.skills) {
                        row("Skills", icon: "square.stack.3d.up",
                            detail: skills.get(settings.codeSkill)?.name ?? String(localized: "Off"))
                    }
                    NavigationLink(value: CodeAddRoute.connectors) { connectorsRow }
                } footer: {
                    Text("Skills shape how Lumina Code works. Connectors let Lumina read from your apps, and they're shared with the web, the desktop app and Lumina Bot.")
                }
                .listRowBackground(Theme.surface)

                Section {
                    NavigationLink(value: CodeAddRoute.market) {
                        row("Browse skills", icon: "arrow.down.circle",
                            detail: skills.market.isEmpty ? "" : String(localized: "\(skills.market.count) skills"))
                    }
                } header: {
                    Text("Marketplace")
                } footer: {
                    Text("Install a skill and it shows up under Skills. Only install ones you trust.")
                }
                .listRowBackground(Theme.surface)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .navigationTitle("Library")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Icon("xmark", size: 17) }
                        .accessibilityLabel("Close")
                }
            }
            .navigationDestination(for: CodeAddRoute.self) { route in
                switch route {
                case .connectors: CodeConnectorsView()
                case .skills: CodeSkillsView()
                case .market: SkillMarketView()
                }
            }
        }
        .task { await connectors.load(auth: auth) }
        .presentationBackground(Theme.background)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }

    private func row(_ title: LocalizedStringKey, icon: String, detail: String) -> some View {
        HStack(spacing: 12) {
            Icon(icon, size: 19).foregroundStyle(Theme.textSecondary).frame(width: 24)
            Text(title).font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            Text(verbatim: detail).font(.system(size: 15)).foregroundStyle(Theme.muted).lineLimit(1)
        }
        .frame(minHeight: 44)
    }

    private var connectorsRow: some View {
        HStack(spacing: 12) {
            Icon("square.grid.2x2", size: 19).foregroundStyle(Theme.textSecondary).frame(width: 24)
            Text("Connectors").font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            let on = connectors.connected
            if on.isEmpty {
                Text("Add").font(.system(size: 15)).foregroundStyle(Theme.muted)
            } else {
                HStack(spacing: -7) {
                    ForEach(on.prefix(4)) { info in
                        ConnectorLogo(info: info, size: 24)
                            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Theme.surface, lineWidth: 2))
                    }
                }
                Text(verbatim: "\(connectors.count)").font(.system(size: 15)).foregroundStyle(Theme.muted)
            }
        }
        .frame(minHeight: 44)
    }
}

/// "Get Lumina Bot" in the sidebar. Lumina Bot is its own app now; until
/// it's on the App Store this says so instead of linking anywhere.
struct GetBotSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                Icon("face.smiling", size: 44)
                    .foregroundStyle(.white)
                    .frame(width: 84, height: 84)
                    .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Theme.gradient))
                    .padding(.top, 12)
                Text(verbatim: "Lumina Bot")
                    .font(.system(size: 24, weight: .bold))
                Text("Your companion and to-do helper, now in its own app: voice calls, your calendar and reminders, and check-ins through the day. It uses your Lumina account.")
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 8)
                if let url = LuminaConfig.luminaBotAppStoreURL {
                    Button { openURL(url) } label: {
                        Text("Get it on the App Store")
                            .font(.system(size: 16, weight: .semibold))
                            .frame(maxWidth: .infinity).frame(height: 50)
                            .foregroundStyle(Theme.onText)
                            .background(Capsule().fill(Theme.text))
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 8)
                } else {
                    Text("Not on the App Store yet.")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.textSecondary)
                        .padding(.horizontal, 14).frame(height: 34)
                        .background(Capsule().fill(Theme.surface))
                        .padding(.top, 8)
                }
                Spacer()
            }
            .foregroundStyle(Theme.text)
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Icon("xmark", size: 17) }
                        .accessibilityLabel("Close")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }
}
