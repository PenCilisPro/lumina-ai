import SwiftUI
import SafariServices
import UIKit

enum AddRoute: Hashable { case connectors, skills, models }

extension AddRoute: Identifiable { var id: Self { self } }

/// The + menu, like the main Lumina app's: a card that rises from the +
/// above the message box. The model and the thinking slider on top, Camera, Photos and Files, then
/// Skills, Connectors and the VM's screen behind "Show more". Model and
/// Skills open their list inside the same card, with ‹ to come back;
/// Connectors opens its page in a sheet.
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
    /// Closes the menu (after picking a model or a skill).
    let onClose: () -> Void

    enum Page { case main, model, skills }
    @State private var page: Page = DemoMode.screen == "attach-model" ? .model
        : DemoMode.screen == "attach-skills" ? .skills : .main
    @State private var showTools = DemoMode.screen == "attach-more"

    static let width: CGFloat = 272
    private static let pageMax: CGFloat = 340

    private var imageCount: Int { attachments.filter { $0.kind == .image }.count }
    private var imagesFull: Bool {
        min(AttachmentStore.maxImages - imageCount, AttachmentStore.maxFiles - attachments.count) <= 0
    }
    private var filesFull: Bool { attachments.count >= AttachmentStore.maxFiles }
    private var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }
    private var hasTools: Bool { !inGroup || onScreen != nil }
    /// The tools show at once when a skill is on.
    private var toolsShown: Bool { showTools || (!inGroup && !settings.skill.isEmpty) }

    /// "On", "Off", or "Add" before any app is connected.
    private var connectorsDetail: String {
        guard !connectors.connected.isEmpty else { return String(localized: "Add") }
        return settings.useConnectors && account.canUse(space: "connectors")
            ? String(localized: "On") : String(localized: "Off")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            switch page {
            case .main: mainPage
            case .model: modelPage
            case .skills: skillsPage
            }
        }
        .padding(.vertical, 8)
        .frame(width: Self.width)
        .glass(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .shadow(color: .black.opacity(Theme.isDark ? 0.35 : 0.1), radius: 24, y: 10)
        .animation(.snappy(duration: 0.22), value: page)
        .animation(.snappy(duration: 0.22), value: toolsShown)
        .task { await connectors.load(auth: auth) }
    }

    @ViewBuilder private var mainPage: some View {
        AddMenuRow(title: "Model", icon: "cpu", detail: settings.modelInfo.shortName, chevron: true) { page = .model }
        AddMenuRowLine()
        ThinkingRow()
        AddMenuSectionLine()
        if hasCamera {
            AddMenuRow(title: "Camera", icon: "camera", off: imagesFull) { onPick(.camera) }
            AddMenuRowLine()
        }
        AddMenuRow(title: "Photos", icon: "photo", off: imagesFull) { onPick(.photos) }
        AddMenuRowLine()
        AddMenuRow(title: "Files", icon: "paperclip", off: filesFull) { onPick(.files) }
        if hasTools {
            AddMenuSectionLine()
            if toolsShown {
                if !inGroup {
                    AddMenuRow(title: "Skills", icon: "square.stack.3d.up",
                               detail: BotSkill.key(settings.skill)?.label, chevron: true) { page = .skills }
                    AddMenuRowLine()
                    AddMenuRow(title: "Connectors", icon: "square.grid.2x2", detail: connectorsDetail, chevron: true) {
                        onRoute(.connectors)
                    }
                }
                if let onScreen {
                    if !inGroup { AddMenuRowLine() }
                    AddMenuRow(title: "Lumina's screen", icon: "display") { onScreen() }
                }
            } else {
                AddMenuRow(title: "Show more", icon: "ellipsis") { showTools = true }
            }
        }
    }

    @ViewBuilder private var modelPage: some View {
        AddMenuBackRow(title: "Model") { page = .main }
        AddMenuSectionLine()
        ScrollView {
            VStack(spacing: 0) {
                ForEach(Array(BotSettings.models.enumerated()), id: \.element.id) { i, m in
                    if i > 0 { AddMenuRowLine() }
                    modelRow(m)
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(CGFloat(BotSettings.models.count) * 48.5, Self.pageMax))
    }

    private func modelRow(_ m: LuminaModel) -> some View {
        let locked = !account.canUse(model: m.id)
        let chosen = settings.model == m.id
        return Button {
            settings.model = m.id
            onClose()
        } label: {
            HStack(spacing: 10) {
                Text(verbatim: m.shortName)
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Spacer(minLength: 8)
                if chosen {
                    Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                } else if locked {
                    Text(verbatim: Plans.cheapest(forModel: m.id).label)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.muted)
                    Image(systemName: "lock").font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
            }
            .padding(.horizontal, 18)
            .frame(height: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(AddMenuRowStyle())
        .disabled(locked)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    @ViewBuilder private var skillsPage: some View {
        AddMenuBackRow(title: "Skills") { page = .main }
        AddMenuSectionLine()
        ScrollView {
            VStack(spacing: 0) {
                AddSkillRow(skill: nil) { onClose() }
                ForEach(BotSkill.all) { s in
                    AddMenuRowLine()
                    AddSkillRow(skill: s) { onClose() }
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(CGFloat(BotSkill.all.count + 1) * 48.5, Self.pageMax))
    }
}

/// A skill to pick in the + menu or the / list (nil is no skill).
struct AddSkillRow: View {
    @Environment(BotSettings.self) private var settings
    let skill: BotSkill?
    let then: () -> Void

    var body: some View {
        let chosen = settings.skill == (skill?.key ?? "")
        Button {
            settings.skill = skill?.key ?? ""
            then()
        } label: {
            HStack(spacing: 14) {
                Image(systemName: skill?.icon ?? "circle.slash")
                    .font(.system(size: 18, weight: .regular))
                    .foregroundStyle(Theme.text)
                    .frame(width: 26)
                Text(verbatim: skill?.label ?? String(localized: "No skill"))
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Spacer(minLength: 8)
                if chosen {
                    Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                }
            }
            .padding(.horizontal, 18)
            .frame(height: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(AddMenuRowStyle())
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

/// A row of the + menu: icon and name in the text color, and a value on the right.
struct AddMenuRow: View {
    let title: LocalizedStringKey
    let icon: String
    var detail: String? = nil
    var off = false
    /// A › on the right: the row opens a list.
    var chevron = false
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
                if chevron {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.muted)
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

/// ‹ and the page's name, on top of a list inside the + menu.
struct AddMenuBackRow: View {
    let title: LocalizedStringKey
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .frame(width: 26)
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.text)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 18)
            .frame(height: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(AddMenuRowStyle())
        .accessibilityLabel(Text("Back"))
    }
}

/// A thin line between two rows, from where the names start.
struct AddMenuRowLine: View {
    var body: some View {
        Rectangle().fill(Theme.edge).frame(height: 0.5).padding(.leading, 58).padding(.trailing, 18)
    }
}

/// The line between the menu's groups.
struct AddMenuSectionLine: View {
    var body: some View {
        Rectangle().fill(Theme.edge).frame(height: 1)
            .padding(.vertical, 6).padding(.horizontal, 18)
    }
}

/// A soft highlight while a menu row is held down.
struct AddMenuRowStyle: ButtonStyle {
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
