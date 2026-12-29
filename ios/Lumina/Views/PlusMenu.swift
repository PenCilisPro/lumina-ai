import SwiftUI
import UIKit

/// The + menu, the same in a chat, on a call and in Lumina Code: Camera,
/// Photos and Files, then Plugins and a new Lumina Code session, with the
/// effort slider at the bottom. Web search, Thinking and skills are a page
/// further in, under More.
struct PlusMenu: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router
    @Environment(CodeStore.self) private var code
    @Environment(SkillStore.self) private var skills

    /// What's attached already: full means greyed out.
    let attachments: [Attachment]
    /// The chat's switches; nil in Lumina Code, which has none.
    var webSearch: Binding<Bool>? = nil
    var deepThink: Binding<Bool>? = nil
    var onCall = false
    let onPick: (AttachSource) -> Void
    let onClose: () -> Void

    private enum Page { case main, more, skills }
    @State private var page: Page = DemoMode.screen == "attach-more" ? .more : DemoMode.screen == "attach-skills" ? .skills : .main

    private var inCode: Bool { webSearch == nil }

    private var filesFull: Bool { attachments.count >= AttachmentStore.maxFiles }
    private var imagesFull: Bool { filesFull || attachments.filter { $0.kind == .image }.count >= AttachmentStore.maxImages }
    private var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }

    var body: some View {
        FloatingMenu(aura: settings.effort == .ultra) {
            switch page {
            case .main: main
            case .more: more
            case .skills: skillsPage
            }
        }
        .animation(.snappy(duration: 0.22), value: page)
    }

    @ViewBuilder private var main: some View {
        if hasCamera {
            MenuRow(Text("Camera"), icon: "camera", off: imagesFull, big: true) { onPick(.camera) }
        }
        MenuRow(Text("Photos"), icon: "photo", off: imagesFull, big: true) { onPick(.photos) }
        MenuRow(Text("Files"), icon: "doc", off: filesFull, big: true) { onPick(.files) }
        MenuLine()
        MenuRow(Text("Plugins"), icon: "square.grid.2x2", big: true) { after { router.sheet = .plugins } }
        MenuRow(Text("New Lumina Code session"), icon: "laptopcomputer", big: true, action: newSession)
        if inCode {
            MenuRow(Text("Skills"), icon: "square.stack.3d.up", detail: skillName, chevron: true, big: true) { page = .skills }
        } else {
            MenuRow(Text("More"), icon: "ellipsis", chevron: true, big: true) { page = .more }
        }
        MenuLine()
        EffortSlider(effort: Binding(get: { settings.effort }, set: { settings.effort = $0 }),
                     note: onCall ? "Calls always answer fast. This is for your chats." : nil)
            .padding(.horizontal, MenuLook.edge)
    }

    @ViewBuilder private var more: some View {
        MenuBackRow(title: "More") { page = .main }
        MenuLine()
        if let webSearch {
            MenuRow(Text("Search the web"), icon: "magnifyingglass", checked: webSearch.wrappedValue) {
                withAnimation(.snappy) { webSearch.wrappedValue.toggle() }
            }
        }
        if let deepThink {
            MenuRow(Text("Thinking"), icon: "lightbulb", checked: deepThink.wrappedValue) {
                withAnimation(.snappy) { deepThink.wrappedValue.toggle() }
            }
        }
        MenuRow(Text("Skills"), icon: "square.stack.3d.up", detail: skillName, chevron: true) { page = .skills }
    }

    // MARK: skills

    private var skill: String { inCode ? settings.codeSkill : settings.skill }

    private var skillName: String? {
        skills.get(skill)?.name ?? (inCode ? nil : Skill.key(skill)?.label)
    }

    /// The chat also has the original quick modes; Lumina Code only real skills.
    private var choices: [SkillChoice] { SkillChoice.all(skills, quickModes: !inCode) }

    @ViewBuilder private var skillsPage: some View {
        MenuBackRow(title: "Skills") { page = inCode ? .main : .more }
        MenuLine()
        MenuList(count: choices.count + 1) {
            ForEach(choices) { c in
                MenuRow(Text(verbatim: c.name), icon: c.id.isEmpty ? "circle.slash" : "square.stack.3d.up",
                        checked: c.id == skill || (c.id.isEmpty && skillName == nil)) {
                    if inCode { settings.codeSkill = c.id } else { settings.skill = c.id }
                    onClose()
                }
            }
            MenuRow(Text("Get more skills"), icon: "plus") { after { router.sheet = .plugins } }
        }
    }

    // MARK: leaving

    /// Closes the menu, then opens something once it has gone.
    private func after(_ open: @escaping () -> Void) {
        onClose()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: open)
    }

    private func newSession() {
        guard account.canUse(space: "code") else {
            after { router.upgrade(String(localized: "Lumina Code is included with Pro and above.")) }
            return
        }
        onClose()
        code.newSession()
        router.tab = .code
    }
}

/// A skill in the + menu's and the / menu's lists ("" is no skill).
struct SkillChoice: Identifiable {
    let id: String
    let name: String

    /// "No skill", the skills you have (built in and installed), then the
    /// quick modes that aren't also installed from the marketplace.
    @MainActor static func all(_ skills: SkillStore, quickModes: Bool) -> [SkillChoice] {
        let quick = quickModes ? Skill.all.filter { q in !skills.installed.contains { $0.source == "market:" + q.key } } : []
        return [SkillChoice(id: "", name: String(localized: "No skill"))]
            + skills.all.map { SkillChoice(id: $0.id, name: $0.name) }
            + quick.map { SkillChoice(id: $0.key, name: $0.label) }
    }
}
