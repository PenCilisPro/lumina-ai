import SwiftUI
import UIKit

/// The message box. At rest it's one line: +, the text, the mic and the call
/// button. Tap it and it opens up, moving with the keyboard: the text gets
/// the whole width and the model's name shows beside the +. The + opens the
/// menu above it (PlusMenu), the model's name opens the model list
/// (ModelMenu), and typing / lists your skills. Tools that are on show as
/// chips above it. At Ultra Brain it glows red.
struct ComposerView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router
    @Environment(SkillStore.self) private var skills
    @Environment(ConversationStore.self) private var store

    @Binding var draft: String
    @Binding var attachments: [Attachment]
    @Binding var attachTrigger: AttachSource?
    /// Photos or the camera, under the message box.
    let panel: AttachPanel
    @Binding var webSearch: Bool
    @Binding var deepThink: Bool
    /// The model of the open chat (name).
    let model: String
    let onModel: (String) -> Void
    /// What the open chat takes of the model's window; nil in a new chat.
    let context: ContextEstimate?
    let onCompact: () -> Void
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
    @State private var modelsOpen = DemoMode.screen.hasPrefix("models")
    @State private var menuOpen = DemoMode.screen.hasPrefix("attach") && DemoMode.screen != "attach-camera-off"
    @State private var contextOpen = ["context", "context-thai"].contains(DemoMode.screen)
    /// The + menu was opened from the open message box: it stays open under it.
    @State private var stayOpen = false
    /// Screen recordings only: shows the stop button without a real reply.
    @State private var demoStreaming = false
    @FocusState private var focused: Bool
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    /// The box opened up: while you type, or with something in it.
    private var expanded: Bool {
        focused || !draft.isEmpty || !attachments.isEmpty || editing || modelsOpen || (menuOpen && stayOpen)
    }

    private var canSend: Bool {
        !busy && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty)
    }
    private var hasChips: Bool { webSearch || deepThink || skillLabel != nil }
    /// The chat's skill: one from SkillStore (built in or installed), or an
    /// original quick mode (Skill.all).
    private var skillLabel: String? { skills.get(settings.skill)?.name ?? Skill.key(settings.skill)?.label }
    static let spring = Animation.spring(response: 0.34, dampingFraction: 0.84)

    /// Opening and closing the menus.
    private var menuAnimation: Animation { MenuLook.motion(reduceMotion) }
    private var streaming: Bool { isStreaming || demoStreaming }
    /// With nothing to send, the send button's place is the call button.
    private var offersCall: Bool { !streaming && !editing && !busy && !canSend && !dictation.listening }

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

                line
            }
            .padding(6)
            .quietGlass(RoundedRectangle(cornerRadius: 27, style: .continuous))
            .overlay {
                // Glass draws its own rim; a firmer line only says "typing here".
                RoundedRectangle(cornerRadius: 27, style: .continuous)
                    .strokeBorder(Theme.borderStrong, lineWidth: 1)
                    .opacity(focused ? 1 : 0)
            }
            .background {
                if settings.effort == .ultra {
                    UltraAura(shape: RoundedRectangle(cornerRadius: 27, style: .continuous), strength: 0.7)
                        .transition(.opacity)
                }
            }
            .overlay(alignment: .topLeading) {
                MenuPerch {
                    if menuOpen {
                        PlusMenu(attachments: attachments, webSearch: $webSearch, deepThink: $deepThink,
                                 onPick: pick, onClose: close)
                            .transition(.menuGrow(still: reduceMotion))
                    } else if modelsOpen {
                        ModelMenu(choices: modelChoices, current: LuminaModel.named(model).id,
                                  effort: Binding(get: { settings.effort }, set: { settings.effort = $0 }),
                                  onPick: pickModel)
                            .transition(.menuGrow(still: reduceMotion))
                    } else if contextOpen, let context {
                        ContextMenuCard(estimate: context, busy: streaming) { close(); onCompact() }
                            .transition(.menuGrow(still: reduceMotion))
                    } else if slashOpen {
                        slashMenu.transition(.opacity.combined(with: .scale(scale: 0.97, anchor: .bottomLeading)))
                    }
                }
                .animation(.easeOut(duration: 0.15), value: slashOpen)
            }
            .zIndex(1)

            Text(verbatim: problem ?? String(localized: "Lumina can make mistakes. Check important info."))
                .font(.system(size: 11))
                .foregroundStyle(problem == nil ? Theme.muted : Theme.danger)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .opacity(panel.isOpen ? 0 : 1)
        }
        .padding(.horizontal, 10)
        .padding(.bottom, 4)
        .frame(maxWidth: 780)
        .closesMenuOutside(menuOpen || modelsOpen || contextOpen, close: close)
        // Out here, so the glass opens up together with what's in it.
        .animation(MenuLook.keyboard(reduceMotion), value: expanded)
        .animation(MenuLook.keyboard(reduceMotion), value: focused)
        .animation(.easeOut(duration: 0.35), value: settings.effort == .ultra)
        .animation(Self.spring, value: editing)
        .animation(Self.spring, value: hasChips)
        .animation(Self.spring, value: attachments.count)
        .haptic(.selection, trigger: webSearch)
        .haptic(.selection, trigger: deepThink)
        .haptic(.impact(weight: .light), trigger: menuOpen || modelsOpen || contextOpen)
        .onChange(of: editing) { _, on in if on { focused = true } }
        // What went wrong with the mic is said where the panel would be.
        .onChange(of: dictation.problem) { _, problem in if problem != nil { panel.close() } }
        .onChange(of: focused) { _, on in if on { close() } }
        // Why /compact did nothing: gone again after a moment.
        .task(id: store.compactNote) {
            guard store.compactNote != nil else { return }
            try? await Task.sleep(for: .seconds(5))
            if !Task.isCancelled { store.compactNote = nil }
        }
        .task {
            if DemoMode.screen == "welcome-typing" || DemoMode.screen == "chat-typing" { focused = true }
            if DemoMode.screen == "attach-ultra" { settings.effort = .ultra }
            if DemoMode.screen == "mic" { dictation.demo("Plan a weekend in Chiang Mai with good coffee and one easy hike") }
            await playDemo()
        }
    }

    /// The text and the buttons. One text field in both shapes, so opening up
    /// keeps the keyboard and slides everything to its new place.
    private var line: some View {
        ZStack(alignment: .bottom) {
            TextField("Ask anything", text: $draft, prompt: .hint("Ask anything"), axis: .vertical)
                .font(.system(size: 17 * AppSettings.shared.textScale))
                .foregroundStyle(Theme.text)
                .tint(Theme.accent)
                .lineLimit(1...6)
                .focused($focused)
                .submitLabel(settings.sendOnReturn ? .send : .return)
                .onChange(of: draft) { old, new in sendIfReturn(old, new) }
                .padding(.vertical, 10)
                .padding(.leading, expanded ? 10 : 52)
                .padding(.trailing, expanded ? 10 : context == nil ? 96 : 134)
                .padding(.bottom, expanded ? 44 : 0)
            HStack(alignment: .bottom, spacing: 6) {
                AttachButton(attachments: $attachments, busy: $busy, trigger: $attachTrigger,
                             panel: panel, disabled: streaming, onTap: plusTapped) {
                    Icon("plus", size: 22)
                        .foregroundStyle(Theme.text)
                        .rotationEffect(.degrees(menuOpen || panel.isOpen ? 45 : 0))
                        .frame(width: 42, height: 42)
                        .background(Circle().fill(Theme.surface))
                }
                // Always there and only faded: a chip that appeared with the
                // box still closed would show below it for a moment.
                ModelChip(name: LuminaModel.named(model).shortName, effort: settings.effort, action: modelTapped)
                    .padding(.vertical, 2)
                    .scaleEffect(expanded || reduceMotion ? 1 : 0.85, anchor: .leading)
                    .opacity(expanded ? 1 : 0)
                    .allowsHitTesting(expanded)
                    .accessibilityHidden(!expanded)
                Spacer(minLength: 0)
                if let context {
                    ContextRing(estimate: context, side: 42, action: contextTapped)
                        .transition(.opacity)
                }
                voiceAndSend
            }
            .buttonStyle(.plain)
        }
    }

    private func plusTapped() {
        if panel.isOpen { panel.close(); return }
        if !menuOpen { stayOpen = expanded; focused = false }
        withAnimation(menuAnimation) {
            modelsOpen = false
            contextOpen = false
            menuOpen.toggle()
        }
    }

    private func modelTapped() {
        panel.close()
        if !modelsOpen { focused = false }
        withAnimation(menuAnimation) {
            menuOpen = false
            contextOpen = false
            modelsOpen.toggle()
        }
    }

    private func contextTapped() {
        panel.close()
        if !contextOpen { focused = false }
        withAnimation(menuAnimation) {
            menuOpen = false
            modelsOpen = false
            contextOpen.toggle()
        }
    }

    /// What went wrong with the mic, or why /compact did nothing.
    private var problem: String? { dictation.problem ?? store.compactNote }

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

    private func close() {
        guard menuOpen || modelsOpen || contextOpen else { return }
        withAnimation(menuAnimation) {
            menuOpen = false
            modelsOpen = false
            contextOpen = false
        }
    }

    /// Screen recordings (ios/scripts/animations.sh): open and close the +
    /// menu, or type, send and stop, a few times over.
    private func playDemo() async {
        let screen = DemoMode.screen
        // Screenshot mode: "/" typed, with the skills list open.
        if screen == "slash" { draft = "/"; return }
        guard ["anim-plus", "anim-send", "anim-focus", "anim-ultra"].contains(screen) else { return }
        func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
        await wait(2.5)
        for _ in 0..<3 {
            if screen == "anim-focus" {
                focused = true
                await wait(1.8)
                focused = false
                await wait(1.2)
            } else if screen == "anim-ultra" {
                settings.effort = .medium
                withAnimation(menuAnimation) { menuOpen = true }
                await wait(1.0)
                for level in [Effort.high, .xhigh, .ultra] {
                    settings.effort = level
                    await wait(level == .ultra ? 3.0 : 0.9)
                }
                withAnimation(menuAnimation) { menuOpen = false }
                await wait(2.0)
            } else if screen == "anim-plus" {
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

    private var modelChoices: [ModelChoice] {
        settings.pickerModels(current: model).map { m in
            ModelChoice(id: m.id, name: m.shortName, summary: m.summary, cost: m.cost, more: m.more,
                        plan: account.canUse(model: m.id) ? nil : Plans.cheapest(forModel: m.id).label)
        }
    }

    private func pickModel(_ m: ModelChoice) {
        close()
        let name = LuminaModel.named(m.id).name
        if m.plan == nil {
            onModel(name)
        } else {
            router.upgrade(String(localized: "\(name) is included with \(Plans.cheapest(forModel: m.id).label) and above."))
        }
    }

    // MARK: / skills

    /// What's typed after a leading "/", while it's still one word.
    private var slashQuery: String? {
        guard draft.hasPrefix("/"), !draft.contains(" "), !draft.contains("\n") else { return nil }
        return String(draft.dropFirst()).lowercased()
    }

    private var slashMatches: [SkillChoice] {
        guard let q = slashQuery else { return [] }
        let all = SkillChoice.all(skills, quickModes: true).filter { !$0.id.isEmpty }
        return q.isEmpty ? all : all.filter { $0.name.lowercased().contains(q) || $0.id.lowercased().contains(q) }
    }

    /// /compact is a command, not a skill: only in a chat that has something in it.
    private var offersCompact: Bool {
        guard let q = slashQuery, context != nil else { return false }
        return "compact".hasPrefix(q)
    }

    private var slashOpen: Bool { !streaming && (offersCompact || !slashMatches.isEmpty) }

    /// Typing / in the box: your skills, narrowed as you type; picking one
    /// turns it on and clears the /word.
    private var slashMenu: some View {
        SlashMenu(count: slashMatches.count + (offersCompact ? 1 : 0)) {
            if offersCompact {
                MenuRow(Text(verbatim: "/compact"), icon: "compact", detail: String(localized: "Shorten this chat")) {
                    draft = ""
                    onCompact()
                }
            }
            ForEach(slashMatches) { c in
                MenuRow(Text(verbatim: c.name), icon: "square.stack.3d.up", checked: c.id == settings.skill) {
                    settings.skill = c.id
                    draft = ""
                }
            }
        }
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
