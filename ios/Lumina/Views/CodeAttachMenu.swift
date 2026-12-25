import SwiftUI
import UIKit

/// Lumina Code's + menu: the chat's own (ComposerView's attach menu), with
/// Lumina Code's models and what it had on its + sheet. The model on top,
/// Camera, Photos and Files, then Skills and Connectors. Model and Skills open
/// their list inside the same card, with ‹ to come back.
struct CodeAttachMenu: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CodeStore.self) private var code
    @Environment(SkillStore.self) private var skills
    @Environment(ConnectorStore.self) private var connectors

    enum Page { case main, model, skills }
    @Binding var page: Page
    let imagesFull: Bool
    let filesFull: Bool
    let onPick: (AttachSource) -> Void
    /// Closes the menu, then opens a sheet once it has gone.
    let onSheet: (CodeSheet) -> Void
    let onClose: () -> Void

    static let width: CGFloat = 272
    /// Lists inside the menu scroll past this height.
    private static let pageMax: CGFloat = 340

    private static var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }

    /// For the blob the menu grows from: 48 a row, the dividers, the padding.
    static func height(_ page: Page, skills: Int) -> CGFloat {
        switch page {
        // 6 rows of 48 (5 without a camera), 2 dividers of 13, 16 of padding.
        // Written out: the sum took the compiler too long to type-check.
        case .main: return hasCamera ? 330 : 282
        // 77: the back row (48), its divider (13) and the padding (16).
        case .model:
            let list: CGFloat = CGFloat(CodeModel.all.count + 1) * 48.5
            return 77 + list
        case .skills:
            let list: CGFloat = CGFloat(skills + 2) * 48.5
            return 77 + min(list, pageMax)
        }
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
        .quietGlass(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .shadow(color: .black.opacity(Theme.isDark ? 0.35 : 0.1), radius: 24, y: 10)
        // The terminal is always dark; the menu follows the theme, as in the chat.
        .environment(\.colorScheme, Theme.scheme)
        .animation(.snappy(duration: 0.22), value: page)
    }

    @ViewBuilder private var mainPage: some View {
        MenuRow(title: "Model", icon: "cpu", detail: Self.short(CodeModel.key(settings.codeModel)), chevron: true) { page = .model }
        MenuSectionLine()
        if Self.hasCamera {
            MenuRow(title: "Camera", icon: "camera") { onPick(.camera) }.full(imagesFull)
            MenuRowLine()
        }
        MenuRow(title: "Photos", icon: "photo") { onPick(.photos) }.full(imagesFull)
        MenuRowLine()
        MenuRow(title: "Files", icon: "paperclip") { onPick(.files) }.full(filesFull)
        MenuSectionLine()
        MenuRow(title: "Skills", icon: "square.stack.3d.up", detail: skills.get(settings.codeSkill)?.name, chevron: true) { page = .skills }
        MenuRowLine()
        MenuRow(title: "Connectors", icon: "square.grid.2x2", detail: connectorsDetail, chevron: true) { onSheet(.tools(.connectors)) }
    }

    private var connectorsDetail: String? {
        guard connectors.count > 0 else { return nil }
        return settings.codeConnectors && account.canUse(space: "connectors") ? String(localized: "On") : String(localized: "Off")
    }

    /// "Code 1.0": the menu is narrow, and it's Lumina's own list.
    private static func short(_ m: CodeModel) -> String { m.name.replacingOccurrences(of: "Lumina ", with: "") }

    @ViewBuilder private var modelPage: some View {
        MenuBackRow(title: "Model") { page = .main }
        MenuSectionLine()
        ForEach(CodeModel.all) { m in
            choice(Self.short(m), icon: nil, chosen: m.key == settings.codeModel) {
                onClose()
                if m.key != settings.codeModel { code.setModel(m.key, settings: settings) }
            }
            MenuRowLine()
        }
        MenuRow(title: "Thinking", icon: "lightbulb", detail: settings.effort.label, chevron: true) { onSheet(.model) }
    }

    @ViewBuilder private var skillsPage: some View {
        MenuBackRow(title: "Skills") { page = .main }
        MenuSectionLine()
        ScrollView {
            VStack(spacing: 0) {
                choice(String(localized: "No skill"), icon: "circle.slash", chosen: skills.get(settings.codeSkill) == nil) {
                    settings.codeSkill = ""
                    onClose()
                }
                ForEach(skills.all) { s in
                    MenuRowLine()
                    choice(s.name, icon: "square.stack.3d.up", chosen: settings.codeSkill == s.id) {
                        settings.codeSkill = s.id
                        onClose()
                    }
                }
                MenuRowLine()
                MenuRow(title: "Get more skills", icon: "bag") { onSheet(.tools(.skills)) }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(CGFloat(skills.all.count + 2) * 48.5, Self.pageMax))
    }

    private func choice(_ name: String, icon: String?, chosen: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                if let icon { Icon(icon, size: 19).foregroundStyle(Theme.text).frame(width: 26) }
                Text(verbatim: name).font(.system(size: 17)).foregroundStyle(Theme.text).lineLimit(1)
                Spacer(minLength: 8)
                if chosen { Icon("checkmark", size: 17).foregroundStyle(Theme.accent) }
            }
            .padding(.horizontal, 18)
            .frame(height: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(MenuRowStyle())
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

private extension View {
    /// No room for more of these: greyed out.
    func full(_ on: Bool) -> some View { disabled(on).opacity(on ? 0.4 : 1) }
}

/// The sheets Lumina Code opens.
enum CodeSheet: Identifiable, Hashable {
    case model
    case tools(CodeAddRoute)
    var id: Self { self }
}
