import SwiftUI
import SafariServices
import UIKit
import UniformTypeIdentifiers

/// Where Lumina Code's + sheet can go.
enum CodeAddRoute: Hashable { case connectors, skills, market, images }

/// Lumina Code's + sheet: Camera, Photos and Files, then Connectors and
/// Skills, like the + menu in Lumina Code on the desktop app. Picking a
/// source closes the sheet and hands the choice back through `onPick`,
/// because iOS opens a picker only once the sheet has gone.
struct CodeAddSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(SkillStore.self) private var skills
    @Environment(ConnectorStore.self) private var connectors
    @Environment(\.dismiss) private var dismiss

    let imagesFull: Bool
    let filesFull: Bool
    let onPick: (AttachSource) -> Void

    @State private var path: [CodeAddRoute]

    init(imagesFull: Bool, filesFull: Bool, onPick: @escaping (AttachSource) -> Void) {
        self.imagesFull = imagesFull
        self.filesFull = filesFull
        self.onPick = onPick
        var start: [CodeAddRoute] = []
        switch DemoMode.screen {
        case "code-connectors": start = [.connectors]
        case "code-skills": start = [.skills]
        case "code-market": start = [.skills, .market]
        default: break
        }
        _path = State(initialValue: start)
    }

    private var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(spacing: 14) {
                    HStack(spacing: 10) {
                        if hasCamera { tile("Camera", icon: "camera", disabled: imagesFull) { onPick(.camera) } }
                        tile("Photos", icon: "photo.on.rectangle", disabled: imagesFull) { onPick(.photos) }
                        tile("Files", icon: "paperclip", disabled: filesFull) { onPick(.files) }
                    }
                    ToolCard {
                        NavigationLink(value: CodeAddRoute.connectors) { connectorsRow }
                            .buttonStyle(.plain)
                        ToolDivider()
                        NavigationLink(value: CodeAddRoute.skills) {
                            ToolRow(title: "Skills", icon: "square.stack.3d.up",
                                    detail: skills.get(settings.codeSkill)?.name ?? String(localized: "None"), chevron: true)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 6)
                .padding(.bottom, 24)
            }
            .scrollBounceBehavior(.basedOnSize)
            .background(Theme.background)
            .navigationTitle("Add to session")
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
                case .images: LibraryImagesView()
                }
            }
        }
        .task { await connectors.load(auth: auth) }
        .presentationDetents(DemoMode.isOn && DemoMode.screen != "code-add" ? [.large] : [.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(28)
        .presentationBackground(Theme.background)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }

    private var connectorsRow: some View {
        HStack(spacing: 12) {
            Icon("square.grid.2x2", size: 19).foregroundStyle(Theme.textSecondary).frame(width: 24)
            Text("Connectors").font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            let on = connectors.connected
            if !on.isEmpty {
                HStack(spacing: -7) {
                    ForEach(on.prefix(4)) { info in
                        ConnectorLogo(info: info, size: 24)
                            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Theme.surface, lineWidth: 2))
                    }
                }
                Text(verbatim: settings.codeConnectors && account.canUse(space: "connectors")
                     ? String(localized: "On") : String(localized: "Off"))
                    .font(.system(size: 15)).foregroundStyle(Theme.muted)
            } else {
                Text("Add").font(.system(size: 15)).foregroundStyle(Theme.muted)
            }
            Icon("chevron.right", size: 14).foregroundStyle(Theme.muted)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 54)
        .contentShape(Rectangle())
    }

    private func tile(_ title: LocalizedStringKey, icon: String, disabled: Bool,
                      action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 8) {
                Icon(icon, size: 22).frame(height: 26)
                Text(title).font(.system(size: 14, weight: .medium))
            }
            .foregroundStyle(Theme.text)
            .frame(maxWidth: .infinity)
            .frame(height: 84)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.4 : 1)
    }
}

// MARK: - Shared rows

struct ToolCard<C: View>: View {
    @ViewBuilder var content: () -> C
    var body: some View {
        VStack(spacing: 0) { content() }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

struct ToolDivider: View {
    var body: some View {
        Rectangle().fill(Theme.muted.opacity(0.22)).frame(height: 0.5).padding(.leading, 50)
    }
}

struct ToolRow: View {
    let title: LocalizedStringKey
    let icon: String
    var detail: String? = nil
    var chevron = false

    var body: some View {
        HStack(spacing: 12) {
            Icon(icon, size: 19).foregroundStyle(Theme.textSecondary).frame(width: 24)
            Text(title).font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            if let detail {
                Text(verbatim: detail).font(.system(size: 15)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            if chevron { Icon("chevron.right", size: 14).foregroundStyle(Theme.muted) }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 54)
        .contentShape(Rectangle())
    }
}

// MARK: - Connectors

/// The connector catalog, shared with the website and Lumina Bot: connect,
/// disconnect, and whether Lumina Code may use them.
struct CodeConnectorsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(ConnectorStore.self) private var store
    @Environment(AppRouter.self) private var router
    @State private var confirm: ConnectedRow?

    private var allowed: Bool { account.canUse(space: "connectors") }

    var body: some View {
        @Bindable var settings = settings
        List {
            Section {
                Toggle(isOn: $settings.codeConnectors) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Use in chats and Lumina Code").foregroundStyle(Theme.text)
                        Text("Lumina reads from your connected apps when a question needs them.")
                            .font(.system(size: 13)).foregroundStyle(Theme.muted)
                    }
                }
                .tint(Theme.accent)
                .disabled(!allowed || store.count == 0)
                .listRowBackground(Theme.surface)
            } footer: {
                if !allowed {
                    Text("Connectors come with Pro. You can still see what's available.")
                } else if !store.serverReady {
                    Text("Connectors aren't set up on the Lumina server yet.")
                } else if let e = store.error {
                    Text(verbatim: e)
                } else {
                    Text("Connectors are shared with Lumina on the web, the desktop app and Lumina Bot. \"Set up\" ones need an app made on the website first.")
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
                // GitHub, Google and a few services need an app made on the
                // website first; the phone opens that page instead of failing.
                Button("Set up") { store.signInURL = ConnectorStore.setupURL }
                    .font(.system(size: 14, weight: .semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.textSecondary)
                    .disabled(!store.serverReady)
                    .accessibilityHint("Opens Lumina's website, where this connector is set up")
            } else if allowed {
                Button("Connect") { Task { await store.connect(info, auth: auth) } }
                    .font(.system(size: 14, weight: .semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.accent)
                    .disabled(!store.serverReady)
            } else {
                Button("Pro") { router.upgrade(String(localized: "Connectors are included with Pro and above.")) }
                    .font(.system(size: 13, weight: .semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.textSecondary)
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

/// Which skill is on in Lumina Code, the skills you've installed, and ways
/// to install more (the marketplace, a link, a file or pasted text).
struct CodeSkillsView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(SkillStore.self) private var skills

    @State private var installing: InstallMode?
    @State private var showFile = false
    @State private var error: String?
    @State private var removing: InstalledSkill?

    enum InstallMode: Identifiable {
        case link, paste
        var id: Self { self }
    }

    var body: some View {
        List {
            Section {
                pick(nil)
                ForEach(skills.all) { s in
                    pick(s)
                        .swipeActions {
                            if !s.isBuiltin {
                                Button("Remove", role: .destructive) { removing = s }
                            }
                        }
                }
            } header: {
                Text("On in Lumina Code")
            } footer: {
                Text("One skill at a time. You can also type / and its name in the terminal.")
            }

            Section {
                NavigationLink(value: CodeAddRoute.market) {
                    ToolRow(title: "Browse skills", icon: "arrow.down.circle")
                }
                Button { installing = .link } label: { ToolRow(title: "Install from a link", icon: "link") }
                    .buttonStyle(.plain)
                Button { showFile = true } label: { ToolRow(title: "Choose a SKILL.md file", icon: "doc.text") }
                    .buttonStyle(.plain)
                Button { installing = .paste } label: { ToolRow(title: "Paste or write one", icon: "doc.on.clipboard") }
                    .buttonStyle(.plain)
            } header: {
                Text("Install")
            } footer: {
                Text("A skill is text the model follows while it's on, so only install ones you trust. Scripts that come with a skill are never run.")
            }
            .listRowInsets(EdgeInsets())
            .listRowBackground(Theme.surface)
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Skills")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $installing) { mode in
            InstallSkillSheet(mode: mode) { s in settings.codeSkill = s.id }
                .themedSheet()
        }
        .fileImporter(isPresented: $showFile, allowedContentTypes: Self.fileTypes) { result in
            guard case .success(let url) = result else { return }
            do {
                let s = try skills.add(try SkillStore.draft(fromFile: url))
                settings.codeSkill = s.id
            } catch {
                self.error = error.localizedDescription
            }
        }
        .alert("Couldn't install that", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) { error = nil }
        } message: {
            Text(verbatim: error ?? "")
        }
        .confirmationDialog(Text(verbatim: removing.map { String(localized: "Remove \($0.name)?") } ?? ""),
                            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible) {
            Button("Remove", role: .destructive) {
                if let r = removing {
                    if settings.codeSkill == r.id { settings.codeSkill = "" }
                    skills.remove(r.id)
                }
                removing = nil
            }
        }
    }

    static let fileTypes: [UTType] = [UTType(filenameExtension: "md") ?? .plainText, .plainText, .text]

    private func pick(_ s: InstalledSkill?) -> some View {
        let chosen = settings.codeSkill == (s?.id ?? "") || (s == nil && skills.get(settings.codeSkill) == nil)
        return Button { settings.codeSkill = s?.id ?? "" } label: {
            HStack(spacing: 12) {
                SkillMark(name: s?.name, color: nil, size: 30)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(verbatim: s?.name ?? String(localized: "No skill")).font(.system(size: 16)).foregroundStyle(Theme.text)
                        if let s {
                            Text(verbatim: "/" + s.id).font(.system(size: 12, design: .monospaced)).foregroundStyle(Theme.muted)
                        }
                    }
                    if let s, !s.description.isEmpty {
                        Text(verbatim: s.description).font(.system(size: 13)).foregroundStyle(Theme.muted).lineLimit(2)
                    }
                }
                Spacer(minLength: 8)
                if chosen { Icon("checkmark", size: 16).foregroundStyle(Theme.accent) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Theme.surface)
    }
}

/// A skill's mark: a coloured letter, as on the desktop marketplace.
struct SkillMark: View {
    let name: String?
    let color: String?
    var size: CGFloat = 32

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.3, style: .continuous)
        Group {
            if let name {
                // A near-grey tile colour (the web's "Witty mode" is #495057)
                // vanishes on the dark themes, so those fall back to the muted text colour.
                let hex = color.flatMap { UInt32($0.dropFirst(), radix: 16) }
                let c = hex.map { SkillMark.isGrey($0) ? Theme.muted : Color(hex: $0) } ?? Theme.accent
                shape.fill(c.opacity(0.16))
                    .overlay {
                        Text(verbatim: String(name.prefix(1)).uppercased())
                            .font(.system(size: size * 0.46, weight: .bold, design: .rounded))
                            .foregroundStyle(c)
                    }
            } else {
                shape.fill(Theme.elevated)
                    .overlay { Image(systemName: "circle.slash").font(.system(size: size * 0.45)).foregroundStyle(Theme.muted) }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    static func isGrey(_ hex: UInt32) -> Bool {
        let r = Int((hex >> 16) & 0xff), g = Int((hex >> 8) & 0xff), b = Int(hex & 0xff)
        return max(r, g, b) - min(r, g, b) < 24
    }
}

/// The skills marketplace (js/market.js): Lumina's own short skills, and
/// SKILL.md files from github.com/anthropics/skills at a fixed commit.
struct SkillMarketView: View {
    @Environment(SkillStore.self) private var skills
    @Environment(AppSettings.self) private var settings
    @State private var query = ""
    @State private var cat = "all"
    @State private var error: String?

    private var shown: [MarketSkill] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return skills.market.filter { s in
            (cat == "all" || s.cat == cat) && (q.isEmpty || (s.label + " " + s.desc + " " + s.by).lowercased().contains(q))
        }
    }

    var body: some View {
        List {
            Section {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("all", String(localized: "All"))
                        ForEach(skills.categories) { c in chip(c.id, c.label) }
                    }
                    .padding(.horizontal, 16)
                }
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
            }
            ForEach(skills.categories) { c in
                let here = shown.filter { $0.cat == c.id }
                if !here.isEmpty {
                    Section(c.label) {
                        ForEach(here) { s in row(s) }
                    }
                }
            }
            if shown.isEmpty {
                Text("Nothing matches “\(query)”.").foregroundStyle(Theme.muted).listRowBackground(Color.clear)
            }
            Section {
            } footer: {
                Text("“Lumina” skills are short instructions written for Lumina. The others are the SKILL.md files from github.com/anthropics/skills, downloaded from a fixed version.")
            }
        }
        .listSectionSpacing(.compact)
        .contentMargins(.top, 4, for: .scrollContent)
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text("Search skills"))
        .navigationTitle("Browse skills")
        .navigationBarTitleDisplayMode(.inline)
        .alert("Couldn't install that", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) { error = nil }
        } message: {
            Text(verbatim: error ?? "")
        }
    }

    private func chip(_ id: String, _ label: String) -> some View {
        let on = cat == id
        return Button { cat = id } label: {
            Text(verbatim: label)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(on ? Theme.onText : Theme.text)
                .padding(.horizontal, 14)
                .frame(height: 32)
                .background(on ? Theme.text : Theme.surface, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func row(_ s: MarketSkill) -> some View {
        let have = skills.installedCopy(of: s)
        return HStack(spacing: 12) {
            SkillMark(name: s.label, color: s.color, size: 34)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(verbatim: s.label).font(.system(size: 16)).foregroundStyle(Theme.text)
                    Text(verbatim: have != nil ? String(localized: "Installed") : s.by)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(have != nil ? Theme.accent : Theme.muted)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background((have != nil ? Theme.accent : Theme.muted).opacity(0.14), in: Capsule())
                }
                Text(verbatim: s.desc).font(.system(size: 13)).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 8)
            if skills.busy.contains(s.id) {
                ProgressView()
            } else if let have {
                Menu {
                    Button("Use in Lumina Code") { settings.codeSkill = have.id }
                    Button("Remove", role: .destructive) {
                        if settings.codeSkill == have.id { settings.codeSkill = "" }
                        skills.remove(have.id)
                    }
                } label: {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 21)).foregroundStyle(Theme.accent)
                }
                .accessibilityLabel("Installed")
            } else {
                Button("Install") {
                    Task {
                        do { _ = try await skills.install(s) } catch { self.error = error.localizedDescription }
                    }
                }
                .font(.system(size: 14, weight: .semibold))
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .tint(Theme.accent)
            }
        }
        .padding(.vertical, 2)
        .listRowBackground(Theme.surface)
    }
}

/// Install a skill from a link (GitHub repo, folder or SKILL.md, or any
/// direct link), or from text you paste or write.
struct InstallSkillSheet: View {
    @Environment(SkillStore.self) private var skills
    @Environment(\.dismiss) private var dismiss

    let mode: CodeSkillsView.InstallMode
    let onInstalled: (InstalledSkill) -> Void

    @State private var link = ""
    @State private var name = ""
    @State private var text = ""
    @State private var working = false
    @State private var error: String?

    private var canInstall: Bool {
        switch mode {
        case .link: return !link.trimmingCharacters(in: .whitespaces).isEmpty
        case .paste: return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                switch mode {
                case .link:
                    Section {
                        TextField("https://github.com/…/SKILL.md", text: $link, prompt: .hint("https://github.com/…/SKILL.md"), axis: .vertical)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } footer: {
                        Text("A GitHub repository, folder or SKILL.md, or any direct link to a SKILL.md.")
                    }
                    .themedRows()
                case .paste:
                    Section {
                        TextField("Name", text: $name, prompt: .hint("Name"))
                    } footer: {
                        Text("Leave it empty to use the name in the SKILL.md.")
                    }
                    .themedRows()
                    Section {
                        TextEditor(text: $text)
                            .font(.system(size: 14, design: .monospaced))
                            .frame(minHeight: 220)
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                    } header: {
                        Text("Instructions")
                    } footer: {
                        Text("Plain instructions, or a whole SKILL.md with its name and description at the top.")
                    }
                    .themedRows()
                }
                if let error {
                    Section { Text(verbatim: error).foregroundStyle(Theme.danger) }
                        .themedRows()
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .navigationTitle(mode == .link ? "Install from a link" : "New skill")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button { Task { await install() } } label: {
                        if working { ProgressView() } else { Text("Install").fontWeight(.semibold) }
                    }
                    .disabled(!canInstall || working)
                }
            }
        }
        .presentationDetents([.large])
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }

    private func install() async {
        working = true
        defer { working = false }
        error = nil
        do {
            let d: SkillStore.Draft
            switch mode {
            case .link:
                d = try await SkillStore.draft(fromLink: link)
            case .paste:
                var p = SkillStore.parse(text)
                let typed = name.trimmingCharacters(in: .whitespaces)
                if !typed.isEmpty { p.name = typed }
                p.source = "typed"
                d = p
            }
            let s = try skills.add(d)
            onInstalled(s)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Model and effort

/// Lumina Code's model and thinking effort: the three Code models, then
/// the same effort slider as Chat's model picker.
struct CodeModelSheet: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CodeStore.self) private var code
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(CodeModel.all) { m in row(m) }
                } header: {
                    Text("Model")
                }
                Section {
                    EffortSlider(effort: Binding(get: { settings.effort }, set: { settings.effort = $0 }))
                } header: {
                    Text("Thinking")
                }
                .themedRows()
                if let pct = code.contextPercent {
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(verbatim: "≈" + (pct > 0 && pct < 1 ? "<1%" : "\(Int(pct.rounded()))%") + " " + String(localized: "of the context window"))
                            ProgressView(value: min(1, pct / 100)).tint(Theme.accent)
                        }
                    } header: {
                        Text("Context window")
                    }
                    .themedRows()
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .navigationTitle("Lumina Code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.fontWeight(.semibold) }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(28)
        .presentationBackground(Theme.background)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }

    private func row(_ m: CodeModel) -> some View {
        let open = account.canUse(model: m.id)
        let chosen = settings.codeModel == m.key
        return Button {
            if !open {
                router.upgrade(String(localized: "Lumina Code is included with Pro and above."))
            } else if !chosen {
                code.setModel(m.key, settings: settings)
            }
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(verbatim: m.name).font(.system(size: 16)).foregroundStyle(Theme.text)
                        Text(verbatim: "\(m.cost)×").font(.system(size: 12, design: .monospaced)).foregroundStyle(Theme.muted)
                    }
                    Text(verbatim: m.summary).font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 8)
                if !open {
                    Image(systemName: "lock.fill").font(.system(size: 13)).foregroundStyle(Theme.muted)
                } else if chosen {
                    Icon("checkmark", size: 16).foregroundStyle(Theme.accent)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(code.generating)
        .listRowBackground(Theme.surface)
    }
}
