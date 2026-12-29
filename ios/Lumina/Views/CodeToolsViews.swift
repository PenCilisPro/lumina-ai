import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Pages inside Library and Plugins.
enum CodeAddRoute: Hashable { case skills, images }

// MARK: - Shared rows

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

// MARK: - Skills

/// Which skill is on in Lumina Code, the skills you've installed, and ways
/// to install more (a link, a file or pasted text). Lumina's own list is in
/// Plugins.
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

    private var context: ContextEstimate { code.estimate(CodeModel.key(settings.codeModel).id) }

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
                if !context.isEmpty {
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(verbatim: "≈" + context.percentText + " " + String(localized: "of the context window"))
                            ProgressView(value: context.fraction).tint(Theme.accent)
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
