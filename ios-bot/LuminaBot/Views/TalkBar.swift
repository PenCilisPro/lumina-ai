import SwiftUI
import UIKit

/// Talking, in place of the message box: the companion pops up small over a
/// glass panel, and the chat stays in view above it, filling in with what
/// you both say. In a group chat everyone joins: the one talking is shown,
/// and each reads its line in turn before it listens to you again.
struct TalkBar: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let companion: Companion
    let group: BotGroup?
    let members: [Companion]
    /// The chat makes it and ends it (HomeView.endTalking).
    let call: VoiceCall
    /// The message box's own words and files: what's in it when the call
    /// starts is still there on the call, and after it.
    @Binding var draft: String
    @Binding var attachments: [Attachment]
    @Binding var attaching: Bool
    let panel: AttachPanel
    let onEnd: () -> Void
    @FocusState private var typing: Bool
    /// Sent while an answer was on its way: goes when it's your turn.
    @State private var waiting = false
    /// The + menu, the chat's own (PlusMenu).
    @State private var menuOpen = DemoMode.screen == "call-menu"
    @State private var trigger: AttachSource?
    @State private var showPlugins = false
    @State private var connectors = ConnectorStore()
    /// Group lines already handed to the call to read.
    @State private var queued: Set<String> = []
    @State private var up = false

    /// Smaller while the keyboard or the photos are up, to leave room for the chat.
    private var small: Bool { typing || panel.isOpen }
    private var faceSize: CGFloat { small ? 60 : 92 }

    init(companion: Companion, group: BotGroup? = nil, members: [Companion] = [], call: VoiceCall,
         draft: Binding<String>, attachments: Binding<[Attachment]>, attaching: Binding<Bool>, panel: AttachPanel,
         onEnd: @escaping () -> Void) {
        self.companion = companion
        self.group = group
        self.members = members
        self.call = call
        self._draft = draft
        self._attachments = attachments
        self._attaching = attaching
        self.panel = panel
        self.onEnd = onEnd
    }

    private var thread: String { group?.id ?? companion.id }

    /// Who's talking, or the companion you're talking to.
    private var current: Companion {
        members.first { $0.id == call.speaker } ?? companion
    }

    private var mood: Mood {
        switch call.phase {
        case .listening: return call.muted ? .idle : .listening
        case .thinking: return .thinking
        case .speaking: return .talking
        default: return .idle
        }
    }

    private var status: String {
        switch call.phase {
        case .starting: return String(localized: "Calling…")
        case .listening: return call.muted ? String(localized: "Muted") : String(localized: "Listening")
        case .thinking: return String(localized: "Thinking")
        case .speaking: return String(localized: "Talking · tap to interrupt")
        case .ended: return String(localized: "Call ended")
        case .failed: return String(localized: "Couldn't start the call")
        }
    }

    private var caption: String {
        switch call.phase {
        case .speaking: return call.saying
        case .listening, .thinking: return call.heard
        case .failed(let why): return why
        default: return ""
        }
    }

    private var failed: Bool { if case .failed = call.phase { return true } else { return false } }

    var body: some View {
        VStack(spacing: 0) {
            bar
            AttachPanelSlot(panel: panel, side: 12)
        }
        .onChange(of: call.phase) { _, phase in if waiting, phase == .listening { sendBox() } }
        .onChange(of: attaching) { _, busy in if waiting, !busy { sendBox() } }
        .onChange(of: draft.isEmpty && attachments.isEmpty) { _, empty in if empty { waiting = false } }
    }

    private var bar: some View {
        VStack(spacing: 10) {
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                HStack(spacing: 6) {
                    Text(verbatim: group == nil ? status : current.name + " · " + status)
                    if call.phase != .starting && call.phase != .ended && !failed {
                        Text(verbatim: clock(ctx.date)).monospacedDigit()
                    }
                }
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.muted)
                .lineLimit(1)
            }
            // "Added: Call mum · 18:00" when the companion adds something.
            if let note = chat.callNotice {
                Label(note, systemImage: "checkmark.circle.fill")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(Theme.accent.opacity(0.16)))
                    .transition(.opacity.combined(with: .scale(scale: 0.95)))
            }
            Text(verbatim: caption)
                .font(.system(size: 16))
                .foregroundStyle(call.phase == .speaking ? Theme.text : Theme.textSecondary)
                .multilineTextAlignment(.center)
                .lineLimit(failed ? 4 : small ? 1 : 2)
                // What you just said matters more than how the sentence began.
                .truncationMode(call.phase == .speaking ? .tail : .head)
                .frame(maxWidth: .infinity, minHeight: small ? 20 : 40)
                .animation(.easeOut(duration: 0.15), value: caption)
            if !failed && !small { LoudnessLine(call: call) }
            if failed {
                HStack(spacing: 40) {
                    Button("Open Settings") {
                        if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) }
                    }
                    .buttonStyle(.bordered).tint(Theme.accent)
                    endButton
                }
            } else {
                CallMessageRow(draft: $draft, attachments: $attachments, busy: $attaching, panel: panel,
                               waiting: waiting, menuOpen: $menuOpen, trigger: $trigger, typing: $typing, onSend: sendTapped) {
                    roundButton(icon: call.muted ? "mic.slash.fill" : "mic.fill", label: call.muted ? "Unmute" : "Mute",
                                fill: call.muted ? Theme.text : Theme.surface,
                                tint: call.muted ? Theme.background : Theme.text) {
                        call.muted.toggle()
                    }
                    endButton
                }
            }
        }
        .padding(.top, faceSize * 0.42)
        .padding([.horizontal, .bottom], 14)
        .frame(maxWidth: .infinity)
        .glass(RoundedRectangle(cornerRadius: 30, style: .continuous))
        .overlay(alignment: .top) {
            // Pops up from behind the panel's top edge.
            Button { interrupt() } label: {
                AvatarView(companion: current, mood: mood, size: faceSize)
                    .id(current.id)
                    .background { CallRipple(active: call.phase == .starting, size: faceSize) }
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(verbatim: current.name))
            .accessibilityHint(Text("Tap to interrupt"))
            .scaleEffect(up || reduceMotion ? 1 : 0.2, anchor: .bottom)
            .opacity(up ? 1 : 0)
            .offset(y: -faceSize * 0.6)
        }
        // The + menu, over the companion and what's being said.
        .overlay(alignment: .bottomLeading) { menu }
        .closesMenuOutside(menuOpen, close: closeMenu)
        .sheet(isPresented: $showPlugins) { PluginsView(connectors: connectors) }
        .padding(.top, faceSize * 0.6)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .animation(.spring(response: 0.4, dampingFraction: 0.85), value: chat.callNotice)
        .animation(AttachDock.motion, value: small)
        .onAppear {
            withAnimation(reduceMotion ? .easeOut(duration: 0.2) : .spring(duration: 0.55, bounce: 0.42).delay(0.12)) { up = true }
        }
        .task {
            call.speed = settings.voiceSpeed
            call.volume = settings.voiceVolume
            call.haptics = settings.haptics
            call.sounds = settings.callSounds
            let auth = auth
            call.token = { try? await auth.validAccessToken() }
            call.onUtterance = { text in
                // A photo with nothing typed goes with what you say about it.
                guard draft.isEmpty, attaching || !attachments.isEmpty else { deliver(text, [], written: false); return }
                Task {
                    for _ in 0..<50 where attaching { try? await Task.sleep(for: .milliseconds(200)) }
                    guard call.phase == .thinking else { return }
                    let files = attachments
                    attachments = []
                    deliver(text, files, written: false)
                }
            }
            // "Hang up": the same as the red button, with nothing said.
            call.onHangUp = onEnd
            LiveCall.shared.begin(current, name: group?.name ?? companion.name, state: liveState)
            await call.start()
        }
        .task {
            // Keep the Dynamic Island's sound wave moving while the call runs.
            while !Task.isCancelled {
                LiveCall.shared.update(liveState)
                try? await Task.sleep(for: .seconds(1))
            }
        }
        .onChange(of: call.phase) { _, _ in LiveCall.shared.update(liveState) }
        .onChange(of: call.muted) { _, _ in LiveCall.shared.update(liveState) }
        // Locked over a call: nobody listens or talks until you're back in.
        .onChange(of: AppLock.shared.locked) { _, locked in call.held = locked }
        .onReceive(NotificationCenter.default.publisher(for: LumiCallBridge.endCall)) { _ in onEnd() }
        .onReceive(NotificationCenter.default.publisher(for: LumiCallBridge.toggleMute)) { _ in
            call.muted.toggle()
        }
        .onChange(of: chat.generating) { _, now in
            if group != nil {
                if !now { readGroupLines(roundOver: true) }
                return
            }
            guard !now, call.phase == .thinking else { return }
            // The reply to what you said.
            let last = chat.messages(companion.id).last { $0.role == .assistant && $0.voice == true }
            if let e = last?.error { call.reply(e.title) } else { call.reply(last?.text ?? "") }
        }
        .onChange(of: chat.messages(thread).count) { _, _ in
            if group != nil { readGroupLines(roundOver: !chat.generating) }
        }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
    }

    private var menu: some View {
        MenuPerch(gap: 14 + 44 + 10) {
            if menuOpen {
                PlusMenu(attachments: attachments, onCall: true,
                         onPlugins: group == nil ? { after { showPlugins = true } } : nil,
                         onScreen: group == nil && (RunnerClient.isConfigured || DemoMode.isOn) ? { after { chat.showScreen = true } } : nil,
                         onPick: pick)
                    .transition(.menuGrow(still: reduceMotion))
            }
        }
    }

    private func closeMenu() {
        withAnimation(MenuLook.motion(reduceMotion)) { menuOpen = false }
    }

    private func after(_ open: @escaping () -> Void) {
        closeMenu()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: open)
    }

    private func pick(_ source: AttachSource) {
        // Photos and the camera come up as the menu goes; the file picker
        // waits until it has gone.
        if source == .files { after { trigger = source } } else { closeMenu(); trigger = source }
    }

    /// What the Dynamic Island and the Lock Screen show.
    private var liveState: LumiCallAttributes.ContentState {
        let status: LumiCallStatus
        let level: Int
        switch call.phase {
        case .listening:
            status = .listening
            level = Int((call.level * 4).rounded())
        case .thinking:
            status = .thinking
            level = 0
        case .speaking:
            status = .talking
            // The phone's voice gives no loudness: step the bars each second.
            level = 2 + Int(Date().timeIntervalSinceReferenceDate) % 3
        default:
            status = .calling
            level = 0
        }
        let line = call.saying.isEmpty ? call.heard : call.saying
        return .init(status: status, startedAt: call.startedAt, lastLine: AppLock.shared.isOn ? "" : String(line.prefix(140)),
                     muted: call.muted, level: level)
    }

    /// Hand each finished group line to the call once. A line is finished
    /// when the next companion has started, or the round is over.
    private func readGroupLines(roundOver: Bool) {
        guard call.moreComing || roundOver else { return }
        let list = chat.messages(thread)
        guard let lastUser = list.lastIndex(where: { $0.role == .user }) else { return }
        let round = Array(list.suffix(from: lastUser + 1))
        for (i, m) in round.enumerated() where !queued.contains(m.id) {
            let done = i < round.count - 1 || roundOver
            guard done else { break }
            queued.insert(m.id)
            if let e = m.error { call.say(e.title, as: m.speaker ?? current.id) }
            else { call.say(m.text, as: m.speaker ?? current.id) }
        }
        if roundOver { call.moreComing = false }
    }

    /// The arrow; pressed again while it waits, it doesn't go after all.
    private func sendTapped() {
        if waiting { waiting = false } else { sendBox() }
    }

    /// What's in the box, answered out loud. With a photo and nothing typed,
    /// what you've said so far goes with it.
    private func sendBox() {
        let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty || !attachments.isEmpty || attaching else { waiting = false; return }
        let words = typed.isEmpty && call.phase == .listening ? call.heard : typed
        guard !attaching, !chat.generating, call.take(words) else { waiting = true; return }
        waiting = false
        let files = attachments
        draft = ""
        attachments = []
        panel.close()
        Feedback.tap(.light)
        deliver(words, files, written: !typed.isEmpty || words.isEmpty)
    }

    private func deliver(_ text: String, _ files: [Attachment], written: Bool) {
        // Typed words speak for themselves: the last language heard may be another one.
        let language = written ? nil : call.language
        if let group {
            queued = []
            call.moreComing = true
            chat.sendGroup(text, attachments: files, group: group, members: members, voice: true, written: written,
                           language: language, settings: settings, auth: auth, account: account)
        } else {
            chat.send(text, attachments: files, voice: true, written: written, language: language, companion: companion,
                      settings: settings, todos: todos, auth: auth, account: account)
        }
    }

    private func interrupt() {
        if group != nil, chat.generating { chat.stop() }
        call.interrupt()
    }

    private func clock(_ now: Date) -> String {
        let s = max(0, Int(now.timeIntervalSince(call.startedAt)))
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    private var endButton: some View {
        roundButton(icon: "xmark", label: "End", fill: Color(red: 0.92, green: 0.26, blue: 0.26), tint: .white, action: onEnd)
    }

    private func roundButton(icon: String, label: LocalizedStringKey, fill: Color, tint: Color,
                             action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 44, height: 44)
                .background(Circle().fill(fill))
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(Text(label))
    }
}

/// How loud you are, as you talk: a row of bars that moves along, flat when
/// it's quiet, tall when you're loud. It follows the microphone, so it also
/// shows that you're being heard. Flat while muted or while someone else
/// talks. The same as the website's (js/voice.js, drawLine).
struct LoudnessLine: View {
    let call: VoiceCall
    static let bars = 32
    @State private var levels: [Float] = Array(repeating: 0, count: LoudnessLine.bars)

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<Self.bars, id: \.self) { i in
                Capsule()
                    .fill(Theme.accent)
                    .frame(width: 3, height: 28)
                    .scaleEffect(y: 0.12 + 0.88 * CGFloat(levels[i]))
            }
        }
        .frame(height: 28)
        .animation(.linear(duration: 0.06), value: levels)
        .accessibilityHidden(true)
        .task {
            var t = 0
            while !Task.isCancelled {
                var now: Float = call.phase == .listening && !call.muted ? call.level : 0
                // Screenshot mode has no microphone: a made-up quiet or loud voice.
                if DemoMode.screen == "call-quiet" || DemoMode.screen == "call-loud" {
                    now = DemoMode.screen == "call-loud" ? 0.55 + 0.4 * abs(sin(Float(t) * 0.7) * cos(Float(t) * 0.23)) : 0.03
                }
                t += 1
                if levels.last != now || levels.contains(where: { $0 != now }) { levels = Array(levels.dropFirst()) + [now] }
                try? await Task.sleep(for: .milliseconds(60))
            }
        }
    }
}

/// Soft rings that go out from the companion while a call is ringing.
/// With Reduce Motion on, a still glow instead.
struct CallRipple: View {
    let active: Bool
    let size: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if active {
            if reduceMotion {
                Circle().fill(Theme.accent.opacity(0.12)).frame(width: size * 1.25, height: size * 1.25)
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { tl in
                    let t = tl.date.timeIntervalSinceReferenceDate
                    ZStack {
                        ForEach(0..<3, id: \.self) { i in
                            let p = (t / 1.8 + Double(i) / 3).truncatingRemainder(dividingBy: 1)
                            Circle()
                                .stroke(Theme.accent.opacity(0.55 * (1 - p)), lineWidth: 2)
                                .frame(width: size, height: size)
                                .scaleEffect(0.9 + p * 0.55)
                        }
                    }
                }
                .allowsHitTesting(false)
                .transition(.opacity)
            }
        }
    }
}
