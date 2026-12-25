import SwiftUI
import UIKit

/// The message box: a rounded pill with + on the left, the text, and send /
/// stop on the right. + opens a small menu above it (the model, camera,
/// photos, files, then web search, Thinking and skills under Show more);
/// typing / lists your skills. Tools that are on show as
/// chips above the pill.
struct ComposerView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router
    @Environment(SkillStore.self) private var skills

    @Binding var draft: String
    @Binding var attachments: [Attachment]
    @Binding var attachTrigger: AttachSource?
    @Binding var webSearch: Bool
    @Binding var deepThink: Bool
    /// The model of the open chat (name).
    let model: String
    let onModel: (String) -> Void
    let context: ContextEstimate?
    let isStreaming: Bool
    let editing: Bool
    let onCancelEdit: () -> Void
    let onSend: () -> Void
    let onStop: () -> Void
    /// Starts a call with Lumi.
    var onCall: () -> Void = {}
    /// The last thing you wrote, to guess which language you'll speak.
    var lastWritten: String? = nil

    /// The mic: what you say goes into the box, after what's already there.
    @State private var dictation = Dictation()
    @State private var draftBeforeMic = ""
    @State private var busy = false
    /// Photos or the camera, under the message box.
    @State private var panel = AttachPanel()
    @State private var showModels = DemoMode.screen == "models"
    @State private var menuOpen = ["attach", "attach-more", "attach-model", "attach-skills"].contains(DemoMode.screen)
    /// The + menu's page: the main list, or the model or skill list inside it.
    @State private var menuPage: MenuPage = DemoMode.screen == "attach-model" ? .model
        : DemoMode.screen == "attach-skills" ? .skills : .main
    /// Search, Thinking and Skills sit behind "Show more" until opened.
    @State private var showTools = DemoMode.screen == "attach-more"
    /// Height of the message pill, for the + menu's blob.
    @State private var pillHeight: CGFloat = 54
    /// Screen recordings only: shows the stop button without a real reply.
    @State private var demoStreaming = false
    @FocusState private var focused: Bool
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    private var canSend: Bool {
        !busy && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty)
    }
    private var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }
    private var hasChips: Bool { webSearch || deepThink || skillLabel != nil }
    /// The chat's skill: one from SkillStore (built in or installed), or an
    /// original quick mode (Skill.all).
    private var skillLabel: String? { skills.get(settings.skill)?.name ?? Skill.key(settings.skill)?.label }
    /// Quick modes that aren't also installed from the marketplace.
    private var quickModes: [Skill] {
        Skill.all.filter { q in !skills.installed.contains { $0.source == "market:" + q.key } }
    }

    static let spring = Animation.spring(response: 0.34, dampingFraction: 0.84)

    /// Opening and closing the + menu.
    private var menuAnimation: Animation { Motion.pick(Motion.goo, reduceMotion: reduceMotion) }
    private var streaming: Bool { isStreaming || demoStreaming }
    /// With nothing to send, the send button's place is the call button.
    private var offersCall: Bool { !streaming && !editing && !busy && !canSend && !dictation.listening }

    /// The + menu's height, for the blob: 48 a row, the dividers, the padding.
    private var menuHeight: CGFloat {
        switch menuPage {
        case .main:
            let attach: Int = hasCamera ? 3 : 2
            let tools: Int = toolsShown ? 3 : 1
            let rows: Int = 1 + attach + tools
            // 42: two dividers of 13 and 16 of padding.
            return CGFloat(rows * 48 + 42)
        // 77: the back row (48), its divider (13) and the padding (16).
        case .model:
            let list: CGFloat = CGFloat(menuModels.count + 1) * 48.5
            return 77 + min(list, Self.pageMax)
        case .skills:
            let list: CGFloat = CGFloat(skillChoices.count + 1) * 48.5
            return 77 + min(list, Self.pageMax)
        }
    }

    /// The tools show at once when one of them is on.
    private var toolsShown: Bool { showTools || hasChips }

    /// Pages inside the + menu scroll past this height.
    private static let pageMax: CGFloat = 340

    /// The glass menu fades in as the blob settles, and leaves at once.
    private var menuTransition: AnyTransition {
        if reduceMotion { return .opacity }
        return .asymmetric(
            insertion: .scale(scale: 0.97, anchor: .bottomLeading)
                .combined(with: .opacity)
                .animation(.easeOut(duration: 0.15).delay(0.17)),
            removal: .opacity.animation(.easeIn(duration: 0.09))
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            box
            // Over the small print, so it sits 8 points under the message box.
            AttachPanelSlot(panel: panel, side: 10, lift: 17)
                .frame(maxWidth: 780)
        }
    }

    private var box: some View {
        VStack(spacing: 8) {
            if editing { editBanner.transition(.move(edge: .bottom).combined(with: .opacity)) }

            if hasChips {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        if webSearch { chip("Search", icon: "magnifyingglass") { webSearch = false } }
                        if deepThink { chip("Thinking", icon: "lightbulb") { deepThink = false } }
                        if let s = skillLabel {
                            chip(LocalizedStringKey(s), icon: "square.stack.3d.up") { settings.skill = "" }
                        }
                    }
                    .padding(.horizontal, 4)
                }
                .scrollBounceBehavior(.basedOnSize)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            VStack(alignment: .leading, spacing: 6) {
                if !attachments.isEmpty {
                    AttachTray(attachments: $attachments, busy: busy)
                        .padding(.horizontal, 4)
                        .padding(.top, 4)
                }

                HStack(alignment: .bottom, spacing: 6) {
                    AttachButton(attachments: $attachments, busy: $busy, trigger: $attachTrigger,
                                 panel: panel,
                                 disabled: streaming,
                                 onTap: {
                                     if panel.isOpen { panel.close(); return }
                                     menuPage = .main
                                     withAnimation(menuAnimation) { menuOpen.toggle() }
                                 }) {
                        Icon("plus", size: 22)
                            .foregroundStyle(Theme.text)
                            .rotationEffect(.degrees(menuOpen || panel.isOpen ? 45 : 0))
                            .frame(width: 42, height: 42)
                            .background(Circle().fill(Theme.surface))
                    }

                    TextField("Ask anything", text: $draft, prompt: .hint("Ask anything"), axis: .vertical)
                        .font(.system(size: 17 * AppSettings.shared.textScale))
                        .foregroundStyle(Theme.text)
                        .tint(Theme.accent)
                        .lineLimit(1...6)
                        .focused($focused)
                        .submitLabel(settings.sendOnReturn ? .send : .return)
                        .onChange(of: draft) { old, new in sendIfReturn(old, new) }
                        .padding(.vertical, 10)
                        .padding(.leading, 4)

                    voiceAndSend
                }
                .buttonStyle(.plain)
            }
            .padding(6)
            .readSize { pillHeight = $0.height }
            .quietGlass(RoundedRectangle(cornerRadius: 27, style: .continuous))
            .overlay {
                // Glass draws its own rim; a firmer line only says "typing here".
                RoundedRectangle(cornerRadius: 27, style: .continuous)
                    .strokeBorder(Theme.borderStrong, lineWidth: 1)
                    .opacity(focused ? 1 : 0)
            }
            .overlay(alignment: .topLeading) {
                // The + button melts up into the menu (a plain fade with Reduce Motion).
                if !reduceMotion {
                    GooeyReveal(progress: menuOpen ? 1 : 0,
                                barHeight: pillHeight,
                                buttonInset: 6 + 21,
                                buttonRadius: 21,
                                menuSize: CGSize(width: 272, height: menuHeight),
                                menuRadius: 26,
                                gap: 10,
                                color: Theme.surface)
                }
            }
            .overlay(alignment: .topLeading) {
                // A zero-height strip on the pill's top edge; the menu grows up from it.
                ZStack(alignment: .bottomLeading) {
                    if menuOpen {
                        attachMenu
                            .padding(.bottom, 10)
                            .transition(menuTransition)
                    } else if slashOpen {
                        slashMenu
                            .padding(.bottom, 10)
                            .transition(.opacity.combined(with: .scale(scale: 0.97, anchor: .bottomLeading)))
                    }
                }
                .frame(width: 272, height: 0, alignment: .bottomLeading)
                .animation(.easeOut(duration: 0.15), value: slashOpen)
            }
            .zIndex(1)

            Text(verbatim: dictation.problem ?? String(localized: "Lumina can make mistakes. Check important info."))
                .font(.system(size: 11))
                .foregroundStyle(dictation.problem == nil ? Theme.muted : Theme.danger)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .opacity(panel.isOpen ? 0 : 1)
        }
        .padding(.horizontal, 10)
        .padding(.bottom, 4)
        .frame(maxWidth: 780)
        .background {
            // Tapping anywhere outside the open menu closes it.
            if menuOpen {
                Color.black.opacity(0.001)
                    .frame(width: 3000, height: 3000)
                    .onTapGesture { withAnimation(menuAnimation) { menuOpen = false } }
            }
        }
        .animation(.easeOut(duration: 0.18), value: focused)
        .animation(Self.spring, value: editing)
        .animation(Self.spring, value: hasChips)
        .animation(Self.spring, value: attachments.count)
        .haptic(.selection, trigger: webSearch)
        .haptic(.selection, trigger: deepThink)
        .haptic(.impact(weight: .light), trigger: menuOpen)
        .sheet(isPresented: $showModels) {
            ModelPickerView(current: model, onPick: onModel, context: context)
                .environment(settings)
                .environment(account)
                .environment(router)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .themedSheet()
        }
        .onChange(of: editing) { _, on in if on { focused = true } }
        // What went wrong with the mic is said where the panel would be.
        .onChange(of: dictation.problem) { _, problem in if problem != nil { panel.close() } }
        .onChange(of: focused) { _, on in if on && menuOpen { withAnimation(menuAnimation) { menuOpen = false } } }
        .task {
            if DemoMode.screen == "welcome-typing" { focused = true }
            if DemoMode.screen == "mic" { dictation.demo("Plan a weekend in Chiang Mai with good coffee and one easy hike") }
            await playDemo()
        }
    }

    /// The mic, then send, stop or call.
    private var voiceAndSend: some View {
        HStack(alignment: .bottom, spacing: 6) {
            MicButton(listening: dictation.listening, action: toggleMic)

            if offersCall {
                Button(action: onCall) {
                    Icon("waveform", size: 20)
                        .foregroundStyle(Theme.text)
                        .frame(width: 42, height: 42)
                        .background(Circle().fill(Theme.surface))
                        .contentShape(Circle())
                }
                .accessibilityLabel(Text("Talk to Lumi"))
                .transition(.iconSwap(reduceMotion: reduceMotion))
            } else {
                SendButton(canSend: canSend, isStreaming: streaming,
                           onSend: { dictation.cancel(); panel.close(); onSend() },
                           onStop: { if demoStreaming { demoStreaming = false } else { onStop() } })
                    .transition(.iconSwap(reduceMotion: reduceMotion))
            }
        }
        .animation(Motion.pick(Motion.swap, reduceMotion: reduceMotion), value: offersCall)
        .haptic(.impact(weight: .light), trigger: dictation.listening)
        .onChange(of: dictation.text) { _, said in
            guard !said.isEmpty else { return }
            let base = draftBeforeMic.trimmingCharacters(in: .whitespacesAndNewlines)
            draft = base.isEmpty ? said : base + " " + said
        }
        .onDisappear { dictation.cancel() }
    }

    private func toggleMic() {
        if dictation.listening { Task { await dictation.stop() }; return }
        draftBeforeMic = draft
        Task { await dictation.start(recent: lastWritten) }
    }

    /// Settings › General › Return key sends: a Return typed at the end of
    /// the message sends it instead of starting a new line.
    private func sendIfReturn(_ old: String, _ new: String) {
        guard settings.sendOnReturn, new.count == old.count + 1, new.hasSuffix("\n"),
              new.dropLast() == Substring(old) else { return }
        draft = old
        if canSend && !streaming { dictation.cancel(); panel.close(); onSend() }
    }

    private var editBanner: some View {
        HStack(spacing: 10) {
            Icon("pencil", size: 16)
                .foregroundStyle(Theme.accent)
            Text("Editing an earlier message — sending will replace the conversation from this point.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            Button("Cancel", action: onCancelEdit)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.text)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .card(radius: 16)
    }

    // MARK: + menu

    private func close() { withAnimation(menuAnimation) { menuOpen = false } }

    /// Screen recordings (ios/scripts/animations.sh): open and close the +
    /// menu, or type, send and stop, a few times over.
    private func playDemo() async {
        let screen = DemoMode.screen
        // Screenshot mode: "/" typed, with the skills list open.
        if screen == "slash" { draft = "/"; return }
        guard screen == "anim-plus" || screen == "anim-send" else { return }
        func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
        await wait(2.5)
        for _ in 0..<3 {
            if screen == "anim-plus" {
                withAnimation(menuAnimation) { menuOpen = true }
                await wait(1.4)
                withAnimation(menuAnimation) { menuOpen = false }
                await wait(1.0)
            } else {
                draft = "What's a debounce?"
                await wait(1.0)
                draft = ""
                demoStreaming = true
                await wait(2.0)
                demoStreaming = false
                await wait(1.0)
            }
        }
    }

    private func pick(_ source: AttachSource) {
        close()
        // Photos and the camera come up as the menu goes.
        guard source == .files else { attachTrigger = source; return }
        // Let the menu finish closing before the picker slides up.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { attachTrigger = source }
    }

    private enum MenuPage { case main, model, skills }

    /// The + menu: the model on top, Camera, Photos and Files, then Search,
    /// Thinking and Skills behind "Show more". Model and Skills open their
    /// list inside the same card, with ‹ to come back.
    private var attachMenu: some View {
        VStack(alignment: .leading, spacing: 0) {
            switch menuPage {
            case .main: mainPage
            case .model: modelPage
            case .skills: skillsPage
            }
        }
        .padding(.vertical, 8)
        .frame(width: 272)
        .quietGlass(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .shadow(color: .black.opacity(Theme.isDark ? 0.35 : 0.1), radius: 24, y: 10)
        .environment(\.colorScheme, Theme.scheme)
        .animation(.snappy(duration: 0.22), value: menuPage)
        .animation(.snappy(duration: 0.22), value: toolsShown)
    }

    @ViewBuilder private var mainPage: some View {
        MenuRow(title: "Model", icon: "cpu", detail: LuminaModel.named(model).shortName, chevron: true) {
            menuPage = .model
        }
        MenuSectionLine()
        if hasCamera {
            MenuRow(title: "Camera", icon: "camera") { pick(.camera) }
            MenuRowLine()
        }
        MenuRow(title: "Photos", icon: "photo") { pick(.photos) }
        MenuRowLine()
        MenuRow(title: "Files", icon: "paperclip") { pick(.files) }
        MenuSectionLine()
        if toolsShown {
            MenuRow(title: "Search the web", icon: "magnifyingglass", checked: webSearch) {
                withAnimation(.snappy) { webSearch.toggle() }
            }
            MenuRowLine()
            MenuRow(title: "Thinking", icon: "lightbulb", checked: deepThink) {
                withAnimation(.snappy) { deepThink.toggle() }
            }
            MenuRowLine()
            MenuRow(title: "Skills", icon: "square.stack.3d.up", detail: skillLabel, chevron: true) {
                menuPage = .skills
            }
        } else {
            MenuRow(title: "Show more", icon: "ellipsis") { showTools = true }
        }
    }

    /// The models of the open chat's list, without the "More models" ones.
    private var menuModels: [LuminaModel] {
        settings.pickerModels(current: model).filter { !$0.more || $0.name == LuminaModel.named(model).name }
    }

    @ViewBuilder private var modelPage: some View {
        MenuBackRow(title: "Model") { menuPage = .main }
        MenuSectionLine()
        ScrollView {
            VStack(spacing: 0) {
                ForEach(Array(menuModels.enumerated()), id: \.element.id) { i, m in
                    if i > 0 { MenuRowLine() }
                    modelRow(m)
                }
                MenuRowLine()
                MenuRow(title: "More models", icon: "slider.horizontal.3") {
                    close()
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { showModels = true }
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(CGFloat(menuModels.count + 1) * 48.5, Self.pageMax))
    }

    private func modelRow(_ m: LuminaModel) -> some View {
        let locked = !account.canUse(model: m.id)
        let chosen = m.name == LuminaModel.named(model).name
        return Button {
            close()
            if locked {
                router.upgrade(String(localized: "\(m.name) is included with \(Plans.cheapest(forModel: m.id).label) and above."))
            } else {
                onModel(m.name)
            }
        } label: {
            HStack(spacing: 10) {
                Text(verbatim: m.shortName)
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Spacer(minLength: 8)
                if chosen {
                    Icon("checkmark", size: 17).foregroundStyle(Theme.accent)
                } else if locked {
                    Text(verbatim: Plans.cheapest(forModel: m.id).label)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.muted)
                    Icon("lock", size: 14).foregroundStyle(Theme.muted)
                }
            }
            .padding(.horizontal, 18)
            .frame(height: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(MenuRowStyle())
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    /// "No skill", the skills you have (built in and installed), then the quick modes.
    private var skillChoices: [SkillChoice] {
        [SkillChoice(id: "", name: String(localized: "No skill"))]
            + skills.all.map { SkillChoice(id: $0.id, name: $0.name) }
            + quickModes.map { SkillChoice(id: $0.key, name: $0.label) }
    }

    @ViewBuilder private var skillsPage: some View {
        MenuBackRow(title: "Skills") { menuPage = .main }
        MenuSectionLine()
        ScrollView {
            VStack(spacing: 0) {
                ForEach(Array(skillChoices.enumerated()), id: \.element.id) { i, c in
                    if i > 0 { MenuRowLine() }
                    skillRow(c.id, name: c.name) { close() }
                }
                MenuRowLine()
                MenuRow(title: "Get more skills", icon: "bag") {
                    close()
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { router.sheet = .library }
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(CGFloat(skillChoices.count + 1) * 48.5, Self.pageMax))
    }

    private func skillRow(_ id: String, name: String, then: @escaping () -> Void) -> some View {
        let chosen = settings.skill == id
        return Button {
            settings.skill = id
            then()
        } label: {
            HStack(spacing: 14) {
                Icon(id.isEmpty ? "circle.slash" : "square.stack.3d.up", size: 19)
                    .foregroundStyle(Theme.text)
                    .frame(width: 26)
                Text(verbatim: name)
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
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

    // MARK: / skills

    /// What's typed after a leading "/", while it's still one word.
    private var slashQuery: String? {
        guard draft.hasPrefix("/"), !draft.contains(" "), !draft.contains("\n") else { return nil }
        return String(draft.dropFirst()).lowercased()
    }

    private var slashMatches: [SkillChoice] {
        guard let q = slashQuery else { return [] }
        let all = skillChoices.filter { !$0.id.isEmpty }
        return q.isEmpty ? all : all.filter { $0.name.lowercased().contains(q) || $0.id.lowercased().contains(q) }
    }

    private var slashOpen: Bool { !streaming && !slashMatches.isEmpty }

    /// Typing / in the box: your skills, narrowed as you type; picking one
    /// turns it on and clears the /word.
    private var slashMenu: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Skills")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, 18)
                .padding(.vertical, 6)
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(Array(slashMatches.enumerated()), id: \.element.id) { i, c in
                        if i > 0 { MenuRowLine() }
                        skillRow(c.id, name: c.name) { draft = "" }
                    }
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(height: min(CGFloat(slashMatches.count) * 48.5, 290))
        }
        .padding(.vertical, 8)
        .frame(width: 272)
        .quietGlass(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .shadow(color: .black.opacity(Theme.isDark ? 0.35 : 0.1), radius: 24, y: 10)
        .environment(\.colorScheme, Theme.scheme)
    }

    /// An active tool above the message box, with ✕ to turn it off.
    private func chip(_ title: LocalizedStringKey, icon: String, off: @escaping () -> Void) -> some View {
        Button { withAnimation(Self.spring) { off() } } label: {
            HStack(spacing: 5) {
                Icon(icon, size: 14)
                Text(title).font(.system(size: 14, weight: .medium)).lineLimit(1)
                Icon("xmark", size: 12).opacity(0.7)
            }
            .foregroundStyle(Theme.accent)
            .padding(.horizontal, 10)
            .frame(height: 30)
            .background(Capsule().fill(Theme.accent.opacity(0.12)))
        }
        .buttonStyle(.plain)
        .transition(.scale(scale: 0.8).combined(with: .opacity))
        .accessibilityLabel(title)
        .accessibilityHint("Turns it off")
    }
}

/// A row of the + menu: icon, title, and a value or a tick on the right.
struct MenuRow: View {
    let title: LocalizedStringKey
    let icon: String
    var detail: String? = nil
    var checked: Bool? = nil
    /// A › on the right: the row opens a list.
    var chevron = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            MenuRowLabel(title: title, icon: icon, detail: detail, checked: checked, chevron: chevron)
        }
        .buttonStyle(MenuRowStyle())
        .accessibilityAddTraits(checked == true ? .isSelected : [])
    }
}

struct MenuRowLabel: View {
    let title: LocalizedStringKey
    let icon: String
    var detail: String? = nil
    var checked: Bool? = nil
    var chevron = false

    var body: some View {
        HStack(spacing: 14) {
            Icon(icon, size: 20)
                .foregroundStyle(checked == true ? Theme.accent : Theme.text)
                .frame(width: 26)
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
            if checked == true {
                Icon("checkmark", size: 17)
                    .foregroundStyle(Theme.accent)
                    .transition(.scale.combined(with: .opacity))
            }
            if chevron {
                Icon("chevron.right", size: 13)
                    .foregroundStyle(Theme.muted)
            }
        }
        .padding(.horizontal, 18)
        .frame(height: 48)
        .contentShape(Rectangle())
    }
}

/// A skill in the + menu's and the / menu's lists ("" is no skill).
struct SkillChoice: Identifiable {
    let id: String
    let name: String
}

/// A thin line between two rows of a menu, from where the names start.
struct MenuRowLine: View {
    var body: some View {
        Rectangle().fill(Theme.edge).frame(height: 0.5).padding(.leading, 58).padding(.trailing, 18)
    }
}

/// The line between a menu's groups.
struct MenuSectionLine: View {
    var body: some View {
        Rectangle().fill(Theme.edge).frame(height: 1)
            .padding(.vertical, 6).padding(.horizontal, 18)
    }
}

/// ‹ and the page's name, on top of a list inside a menu.
struct MenuBackRow: View {
    let title: LocalizedStringKey
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Icon("chevron.left", size: 17)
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
        .buttonStyle(MenuRowStyle())
        .accessibilityLabel(Text("Back"))
        .accessibilityHint(Text(title))
    }
}

/// A soft highlight while a menu row is held down.
struct MenuRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(Theme.hover.opacity(configuration.isPressed ? 1 : 0))
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The mic beside send: tap, talk, tap again. While it listens it turns
/// red, with a ring that breathes.
struct MicButton: View {
    let listening: Bool
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private var still: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    var body: some View {
        Button(action: action) {
            Icon("mic", size: 20)
                .foregroundStyle(listening ? Color.white : Theme.text)
                .frame(width: 42, height: 42)
                .background(Circle().fill(listening ? Theme.danger : Theme.surface))
                .background {
                    if listening && !still {
                        Circle().fill(Theme.danger.opacity(0.28))
                            .phaseAnimator([1.0, 1.28]) { v, k in v.scaleEffect(k) } animation: { _ in .easeInOut(duration: 0.8) }
                    }
                }
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(listening ? "Stop listening" : "Speak your message"))
    }
}

/// ↑ send / ■ stop, the website's round button. While a reply streams the
/// arrow shrinks away and the stop square grows in its place, and back.
struct SendButton: View {
    let canSend: Bool
    let isStreaming: Bool
    let onSend: () -> Void
    let onStop: () -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.

    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    var body: some View {
        Button(action: isStreaming ? onStop : onSend) {
            ZStack {
                if isStreaming {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.onText)
                        .transition(.iconSwap(reduceMotion: reduceMotion))
                } else {
                    Icon("arrow.up", size: 19)
                        .foregroundStyle(canSend ? Theme.onText : Theme.muted)
                        .transition(.iconSwap(reduceMotion: reduceMotion))
                }
            }
            .frame(width: 42, height: 42)
            .background(Circle().fill(isStreaming || canSend ? Theme.text : Theme.surface))
            .scaleEffect(isStreaming || canSend ? 1 : 0.9)
            .contentShape(Circle())
        }
        .disabled(!isStreaming && !canSend)
        .accessibilityLabel(LocalizedStringKey(isStreaming ? "Stop generating" : "Send message"))
        .buttonStyle(.plain)
        .animation(Motion.pick(.spring(response: 0.3, dampingFraction: 0.7), reduceMotion: reduceMotion), value: canSend)
        .animation(Motion.pick(Motion.swap, reduceMotion: reduceMotion), value: isStreaming)
        .haptic(.impact(weight: .light), trigger: isStreaming)
    }
}

/// The model picker (js/picker.js): models with what they're for and how
/// much of the daily limit they use, "More models", locks with the plan
/// that unlocks them, thinking effort, and the context window.
struct ModelPickerView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss

    let current: String
    let onPick: (String) -> Void
    /// The open chat's context estimate.
    let context: ContextEstimate?

    @State private var showMore = false

    var body: some View {
        let models = settings.pickerModels(current: current)
        NavigationStack {
            List {
                Section {
                    ForEach(models.filter { !$0.more }) { row($0) }
                    DisclosureGroup("More models", isExpanded: $showMore) {
                        ForEach(models.filter { $0.more }) { row($0) }
                    }
                    .tint(Theme.text)
                } header: {
                    Text("Model")
                }
                .themedRows()

                Section {
                    EffortSlider(effort: Binding(get: { settings.effort }, set: { settings.effort = $0 }))
                } header: {
                    Text("Thinking")
                }
                .themedRows()

                if let context {
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("≈\(context.percentText) of \(ContextEstimate.fmt(context.window)) tokens")
                            ProgressView(value: min(1, context.percent / 100))
                                .tint(Theme.accent)
                        }
                    } header: {
                        Text("Context window")
                    }
                    .themedRows()
                }
            }
            .themedList()
            .navigationTitle("Model")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } }
            }
            .onAppear { showMore = LuminaModel.named(current).more }
        }
    }

    private func row(_ m: LuminaModel) -> some View {
        let locked = !account.canUse(model: m.id)
        return Button {
            if locked {
                dismiss()
                router.upgrade(String(localized: "\(m.name) is included with \(Plans.cheapest(forModel: m.id).label) and above."))
            } else {
                onPick(m.name)
                dismiss()
            }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(verbatim: m.name).font(.system(size: 16, weight: .medium))
                        if locked {
                            Text(verbatim: Plans.cheapest(forModel: m.id).label)
                                .font(.system(size: 11, weight: .bold))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(Capsule().fill(Theme.accent.opacity(0.18)))
                                .foregroundStyle(Theme.accent)
                        }
                    }
                    Text(LocalizedStringKey(m.summary))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    Text("\(m.cost)× usage")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                Spacer()
                if m.name == LuminaModel.named(current).name {
                    Image(systemName: "checkmark").foregroundStyle(Theme.accent)
                } else if locked {
                    Image(systemName: "lock").foregroundStyle(.secondary)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

