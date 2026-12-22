import SwiftUI
import SafariServices
import UIKit

enum AddRoute: Hashable { case connectors, skills, models }

extension AddRoute: Identifiable { var id: Self { self } }

/// The + menu, like the main Lumina app's: a card that rises from the +
/// above the message box. Camera, Photos and Files, a line, then
/// Connectors, Skills, the model and the VM's screen. Connectors, Skills
/// and Model open their page in a sheet.
struct AddMenu: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account

    let connectors: ConnectorStore
    let attachments: [Attachment]
    /// Group chats: connectors and skills don't apply there, so only the model shows.
    var inGroup = false
    let onPick: (AttachSource) -> Void
    let onRoute: (AddRoute) -> Void
    /// Opens the VM's live screen; nil when no VM is set up.
    let onScreen: (() -> Void)?

    static let width: CGFloat = 272

    private var imageCount: Int { attachments.filter { $0.kind == .image }.count }
    private var imagesFull: Bool {
        min(AttachmentStore.maxImages - imageCount, AttachmentStore.maxFiles - attachments.count) <= 0
    }
    private var filesFull: Bool { attachments.count >= AttachmentStore.maxFiles }
    private var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }

    /// "On", "Off", or "Add" before any app is connected.
    private var connectorsDetail: String {
        guard !connectors.connected.isEmpty else { return String(localized: "Add") }
        return settings.useConnectors && account.canUse(space: "connectors")
            ? String(localized: "On") : String(localized: "Off")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if hasCamera {
                AddMenuRow(title: "Camera", icon: "camera", off: imagesFull) { onPick(.camera) }
            }
            AddMenuRow(title: "Photos", icon: "photo", off: imagesFull) { onPick(.photos) }
            AddMenuRow(title: "Files", icon: "paperclip", off: filesFull) { onPick(.files) }

            Rectangle().fill(Theme.edge).frame(height: 1)
                .padding(.vertical, 6).padding(.horizontal, 18)

            if !inGroup {
                AddMenuRow(title: "Connectors", icon: "square.grid.2x2", detail: connectorsDetail) { onRoute(.connectors) }
                AddMenuRow(title: "Skills", icon: "square.stack.3d.up",
                           detail: BotSkill.key(settings.skill)?.label) { onRoute(.skills) }
            }
            AddMenuRow(title: "Model", icon: "cpu", detail: settings.modelInfo.shortName) { onRoute(.models) }
            if let onScreen {
                AddMenuRow(title: "Your VM's screen", icon: "display") { onScreen() }
            }
        }
        .padding(.vertical, 8)
        .frame(width: Self.width)
        .glass(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .shadow(color: .black.opacity(Theme.isDark ? 0.35 : 0.1), radius: 24, y: 10)
        .task { await connectors.load(auth: auth) }
    }
}

/// A row of the + menu: icon and name in the text color, and a value on the right.
struct AddMenuRow: View {
    let title: LocalizedStringKey
    let icon: String
    var detail: String? = nil
    var off = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Image(systemName: icon)
                    .font(.system(size: 19, weight: .regular))
                    .foregroundStyle(Theme.text)
                    .frame(width: 26)
                    .accessibilityHidden(true)
                Text(title)
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Spacer(minLength: 8)
                if let detail {
                    Text(verbatim: detail)
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 18)
            .frame(height: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(AddMenuRowStyle())
        .disabled(off)
        .opacity(off ? 0.4 : 1)
    }
}

/// A soft highlight while a menu row is held down.
private struct AddMenuRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(Theme.hover.opacity(configuration.isPressed ? 1 : 0))
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

// MARK: - Connectors

struct ConnectorsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    let store: ConnectorStore
    @State private var confirm: ConnectedRow?

    private var allowed: Bool { account.canUse(space: "connectors") }

    var body: some View {
        @Bindable var settings = settings
        List {
            Section {
                Toggle(isOn: $settings.useConnectors) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Use in chat").foregroundStyle(Theme.text)
                        Text("Your companion reads from your apps when a message mentions one, like email, a repo or a doc. Other replies skip them so they start faster.")
                            .font(.system(size: 13)).foregroundStyle(Theme.muted)
                    }
                }
                .tint(Theme.accent)
                .disabled(!allowed || store.count == 0)
                .listRowBackground(Theme.surface)
            } footer: {
                if !allowed {
                    Text("Connectors come with Pro. Your free plan can still see what's available.")
                } else if !store.serverReady {
                    Text("Connectors aren't set up on the Lumina server yet.")
                } else if let e = store.error {
                    Text(verbatim: e)
                } else {
                    Text("Connectors are shared with Lumina on the web and on iPhone.")
                }
            }

            if store.count > 0 {
                Section("Connected") {
                    ForEach(store.connected) { info in item(info, row: store.row(for: info)) }
                    ForEach(store.custom) { r in item(Self.customInfo(r), row: r) }
                }
            }

            Section("Add a connector") {
                ForEach(store.available) { info in item(info, row: nil) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Connectors")
        .navigationBarTitleDisplayMode(.inline)
        .task { await store.load(auth: auth) }
        .sheet(isPresented: Binding(get: { store.signInURL != nil },
                                    set: { if !$0 { store.signInURL = nil; Task { await store.load(auth: auth) } } })) {
            if let u = store.signInURL { SafariView(url: u).ignoresSafeArea() }
        }
        .confirmationDialog(Text(verbatim: confirm.map { String(localized: "Disconnect \($0.label)?") } ?? ""),
                            isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }),
                            titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) {
                if let c = confirm { Task { await store.disconnect(c, auth: auth) } }
                confirm = nil
            }
        } message: {
            Text("It's removed from Lumina on every device.")
        }
    }

    private func item(_ info: ConnectorInfo, row: ConnectedRow?) -> some View {
        HStack(spacing: 12) {
            ConnectorLogo(info: info, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: info.label).font(.system(size: 16)).foregroundStyle(Theme.text)
                Text(verbatim: (row?.account).flatMap { $0.isEmpty ? nil : $0 } ?? info.summary)
                    .font(.system(size: 13)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            if store.busy == info.id || (row != nil && store.busy == row?.id) {
                ProgressView()
            } else if let row {
                Menu {
                    Button("Disconnect", role: .destructive) { confirm = row }
                } label: {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 21)).foregroundStyle(Theme.accent)
                }
                .accessibilityLabel("Connected")
            } else if allowed && store.needsSetup(info) {
                Button("Set up") { store.signInURL = ConnectorStore.setupURL }
                    .font(.system(size: 14, weight: .semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.textSecondary)
                    .disabled(!store.serverReady)
                    .accessibilityHint("Opens Lumina's website, where this connector is set up")
            } else {
                Button("Connect") { Task { await store.connect(info, auth: auth) } }
                    .font(.system(size: 14, weight: .semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.accent)
                    .disabled(!allowed || !store.serverReady)
            }
        }
        .padding(.vertical, 2)
        .listRowBackground(Theme.surface)
    }

    static func customInfo(_ r: ConnectedRow) -> ConnectorInfo {
        ConnectorInfo(id: r.id, kind: "mcp", label: r.label, summary: r.url ?? "", url: r.url ?? "",
                      color: "#6366F1", hasLogo: false)
    }
}

/// A connector's logo on a white tile, so dark marks (GitHub, Notion,
/// Vercel) read on every theme. Services with no bundled mark get a
/// coloured letter.
struct ConnectorLogo: View {
    let info: ConnectorInfo
    var size: CGFloat = 32

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
        shape.fill(Color.white)
            .overlay {
                if info.id == "google" {
                    Image("GoogleG").resizable().scaledToFit().padding(size * 0.2)
                } else if info.hasLogo {
                    Image("Connectors/\(info.id)").resizable().scaledToFit().padding(size * 0.2)
                } else {
                    Text(verbatim: String(info.label.prefix(1)).uppercased())
                        .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
                        .foregroundStyle(Color(hex: UInt32(info.color.dropFirst(), radix: 16) ?? 0x6366F1))
                }
            }
            .overlay(shape.stroke(Color.black.opacity(0.08), lineWidth: 0.5))
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

// MARK: - Skills

struct SkillsView: View {
    @Environment(BotSettings.self) private var settings

    var body: some View {
        List {
            Section {
                pick(nil)
                ForEach(BotSkill.all) { pick($0) }
            } footer: {
                Text("A skill changes how your companion answers until you turn it off. It keeps its own name and personality.")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Skills")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func pick(_ s: BotSkill?) -> some View {
        let chosen = settings.skill == (s?.key ?? "")
        return Button { settings.skill = s?.key ?? "" } label: {
            HStack(spacing: 12) {
                Image(systemName: s?.icon ?? "circle.slash")
                    .font(.system(size: 17)).foregroundStyle(s == nil ? Theme.textSecondary : Theme.accent).frame(width: 26)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: s?.label ?? String(localized: "No skill")).font(.system(size: 16)).foregroundStyle(Theme.text)
                    if let s {
                        Text(verbatim: s.summary).font(.system(size: 13)).foregroundStyle(Theme.muted)
                    }
                }
                Spacer(minLength: 8)
                if chosen {
                    Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Theme.surface)
    }
}

// MARK: - Model

struct ModelsView: View {
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account

    var body: some View {
        List {
            Section {
                ForEach(BotSettings.models) { m in pick(m) }
            } footer: {
                Text("Your companion uses this model for every reply. Usage is shared with Lumina.")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Model")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func pick(_ m: LuminaModel) -> some View {
        let open = account.canUse(model: m.id)
        let chosen = settings.model == m.id
        return Button { if open { settings.model = m.id } } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: m.name).font(.system(size: 16)).foregroundStyle(Theme.text)
                    Text(verbatim: m.summary).font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 8)
                if !open {
                    Label("Pro", systemImage: "lock.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.textSecondary)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(Theme.muted.opacity(0.18), in: Capsule())
                } else if chosen {
                    Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                }
            }
            .contentShape(Rectangle())
            .opacity(open ? 1 : 0.6)
        }
        .buttonStyle(.plain)
        .disabled(!open)
        .listRowBackground(Theme.surface)
    }
}
