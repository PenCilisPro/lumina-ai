import SwiftUI
import UIKit

/// The call screen: the companion large in the middle, what you say and
/// what it says as captions, and mute and hang-up buttons. Opened from the
/// phone button at the top of the chat. In a group chat everyone joins:
/// the one talking is shown large, the rest in a row above, and each reads
/// its line in turn before the call listens to you again.
struct CallView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    let companion: Companion
    var group: BotGroup? = nil
    var members: [Companion] = []
    @State private var call: VoiceCall
    /// Group lines already handed to the call to read.
    @State private var queued: Set<String> = []
    /// This call in CallLog; what's said is tagged with it so the chat shows
    /// one row and the transcript gets its own page.
    @State private var callID: String? = nil

    /// The language menu's "Choose languages".
    @State private var choosingLanguages = DemoMode.screen == "call-languages"

    /// `autoLanguage`: Settings > Calls is on Automatic, so the call listens
    /// for several languages at once (`autoLanguages`, or the phone's own
    /// plus English) and nothing needs switching.
    init(companion: Companion, group: BotGroup? = nil, members: [Companion] = [], language: String,
         autoLanguage: Bool = false, autoLanguages: [String] = []) {
        self.companion = companion
        self.group = group
        self.members = members
        _call = State(initialValue: VoiceCall(companionID: members.first?.id ?? companion.id, language: language,
                                              auto: autoLanguage, autoLanguages: autoLanguages))
    }

    private var thread: String { group?.id ?? companion.id }

    /// Who's talking, or the companion you called.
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

    var body: some View {
        ZStack {
            AmbientBackground()
            VStack(spacing: 0) {
                VStack(spacing: 6) {
                    Text(verbatim: group?.name ?? companion.name).font(.system(size: 28, weight: .semibold))
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        Text(verbatim: status + "  " + clock(ctx.date))
                            .font(.system(size: 15).monospacedDigit())
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                .padding(.top, 40)

                languageBadge.padding(.top, 12)

                if group != nil { memberRow.padding(.top, 18) }

                Spacer(minLength: 20)

                Button { interrupt() } label: {
                    VStack(spacing: 8) {
                        AvatarView(companion: current, mood: mood, size: group == nil ? 250 : 210)
                            .id(current.id)
                            .transition(.scale(scale: 0.9).combined(with: .opacity))
                            // Rings go out from the companion while it rings.
                            .background { CallRipple(active: call.phase == .starting, size: group == nil ? 250 : 210) }
                        if group != nil {
                            Text(verbatim: current.name).font(.system(size: 17, weight: .semibold))
                        }
                    }
                    .animation(.spring(duration: 0.35), value: current.id)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: current.name))
                .accessibilityHint(Text("Tap to interrupt"))

                captions
                    .frame(height: 150, alignment: .top)
                    .padding(.horizontal, 28)
                    .padding(.top, 18)

                Spacer(minLength: 20)

                if case .failed(let why) = call.phase {
                    VStack(spacing: 12) {
                        Text(verbatim: why).font(.system(size: 15)).foregroundStyle(Theme.textSecondary)
                            .multilineTextAlignment(.center)
                        Button("Open Settings") {
                            if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) }
                        }
                        .buttonStyle(.bordered).tint(Theme.accent)
                    }
                    .padding(.horizontal, 32)
                    .padding(.bottom, 24)
                }

                HStack(spacing: 56) {
                    roundButton(icon: call.muted ? "mic.slash.fill" : "mic.fill", label: call.muted ? "Unmute" : "Mute",
                                fill: call.muted ? Theme.text : Theme.surface,
                                tint: call.muted ? Theme.background : Theme.text) {
                        call.muted.toggle()
                    }
                    roundButton(icon: "phone.down.fill", label: "End", fill: Color(red: 0.92, green: 0.26, blue: 0.26), tint: .white) {
                        call.end()
                        dismiss()
                    }
                }
                .padding(.bottom, 40)
            }
            .foregroundStyle(Theme.text)
            // "Added: Call mum · 18:00" when the companion adds something.
            if let note = chat.callNotice {
                VStack {
                    Label(note, systemImage: "checkmark.circle.fill")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(2)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(.ultraThinMaterial, in: Capsule())
                        .overlay(Capsule().strokeBorder(Theme.edge))
                        .padding(.top, 8)
                        .padding(.horizontal, 24)
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.4, dampingFraction: 0.85), value: chat.callNotice)
        .task {
            call.speed = settings.voiceSpeed
            call.volume = settings.voiceVolume
            call.haptics = settings.haptics
            call.ringtone = settings.callSounds ? settings.ringtone : nil
            if !DemoMode.isOn { callID = CallLog.shared.begin(thread: thread, title: group?.name ?? companion.name) }
            call.onUtterance = { text in
                if let group {
                    queued = []
                    call.moreComing = true
                    chat.sendGroup(text, group: group, members: members, voice: true, language: call.language,
                                   callID: callID, settings: settings, auth: auth, account: account)
                } else {
                    chat.send(text, voice: true, language: call.language, callID: callID, companion: companion,
                              settings: settings, todos: todos, auth: auth, account: account)
                }
            }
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
        .onReceive(NotificationCenter.default.publisher(for: LumiCallBridge.endCall)) { _ in
            call.end()
            dismiss()
        }
        .onReceive(NotificationCenter.default.publisher(for: LumiCallBridge.toggleMute)) { _ in
            call.muted.toggle()
        }
        .onChange(of: chat.generating) { _, now in
            if group != nil {
                if !now { readGroupLines(roundOver: true) }
                return
            }
            guard !now, call.phase == .thinking else { return }
            // This call's reply: a note of what it added may come after it.
            let last = chat.messages(companion.id).last { $0.role == .assistant && (callID == nil || $0.call == callID) }
            if let e = last?.error { call.reply(e.title) } else { call.reply(last?.text ?? "") }
        }
        .onChange(of: chat.messages(thread).count) { _, _ in
            if group != nil { readGroupLines(roundOver: !chat.generating) }
        }
        .onDisappear {
            call.end()
            LiveCall.shared.end()
            if let callID { CallLog.shared.finish(callID) }
        }
        .preferredColorScheme(Theme.scheme)
        .statusBarHidden(false)
        .persistentSystemOverlays(.hidden)
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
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

    private func interrupt() {
        if group != nil, chat.generating { chat.stop() }
        call.interrupt()
    }

    /// The language the call heard. On Automatic it follows what you say
    /// (any of its languages, or one mixed with English) with nothing to
    /// tap; the menu can pin one language or change which ones Automatic
    /// listens for, and saying "speak English" or "พูดไทย" works too.
    private var languageBadge: some View {
        let name = Locale(identifier: call.language).localizedString(forLanguageCode: String(call.language.prefix(2)))?
            .localizedCapitalized ?? call.language
        let set = SpeechLanguages.listening(saved: call.autoLanguages, preferred: call.language, auto: true)
        return Menu {
            Button { call.setMode(auto: true); Feedback.tap() } label: {
                Label(String(localized: "Automatic: ") + set.map { SpeechLanguages.englishName($0) }.joined(separator: ", "),
                      systemImage: call.auto ? "checkmark" : "waveform")
            }
            ForEach(set, id: \.self) { id in
                Button { call.setMode(auto: false, language: id); Feedback.tap() } label: {
                    Label(String(localized: "Only \(SpeechLanguages.name(id))"),
                          systemImage: !call.auto && call.language.prefix(2) == id.prefix(2) ? "checkmark" : "character")
                }
            }
            Divider()
            Button { choosingLanguages = true } label: {
                Label("Choose languages…", systemImage: "globe")
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: call.auto ? "waveform" : "globe").font(.system(size: 11, weight: .semibold))
                if call.auto {
                    Text("Auto").foregroundStyle(Theme.accent)
                    Text(verbatim: "·").foregroundStyle(Theme.muted)
                }
                Text(verbatim: name)
                    .contentTransition(.opacity)
                    .animation(.easeInOut(duration: 0.2), value: name)
            }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Theme.textSecondary)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(Capsule().fill(Theme.surface))
        }
        .accessibilityLabel(Text("Call language"))
        .accessibilityValue(Text(verbatim: (call.auto ? "Automatic, " : "") + SpeechLanguages.englishName(call.language)))
        .sheet(isPresented: $choosingLanguages) {
            CallLanguagesView(selected: set) { picked in
                settings.autoLanguages = picked
                call.setMode(auto: true, languages: picked)
            }
            .presentationDetents([.medium, .large])
            .preferredColorScheme(Theme.scheme)
            .tint(Theme.accent)
        }
    }

    /// Everyone in the group call; the one talking is ringed.
    private var memberRow: some View {
        HStack(spacing: 14) {
            ForEach(members) { m in
                VStack(spacing: 4) {
                    AvatarView(companion: m, mood: m.id == call.speaker && call.phase == .speaking ? .talking : .idle, size: 46)
                        .overlay(Circle().stroke(Theme.accent, lineWidth: m.id == call.speaker && call.phase == .speaking ? 2 : 0).padding(-3))
                    Text(verbatim: m.name).font(.system(size: 12)).foregroundStyle(Theme.textSecondary)
                }
                .opacity(m.id == call.speaker || call.phase != .speaking ? 1 : 0.55)
            }
        }
    }

    @ViewBuilder private var captions: some View {
        VStack(spacing: 12) {
            if !call.heard.isEmpty {
                Text(verbatim: call.heard)
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(2)
            }
            if call.phase == .speaking || call.phase == .thinking, !call.saying.isEmpty {
                Text(verbatim: call.saying)
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(4)
            }
        }
        .multilineTextAlignment(.center)
        .animation(.easeOut(duration: 0.2), value: call.heard)
        .animation(.easeOut(duration: 0.2), value: call.saying)
    }

    private func clock(_ now: Date) -> String {
        let s = max(0, Int(now.timeIntervalSince(call.startedAt)))
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    private func roundButton(icon: String, label: LocalizedStringKey, fill: Color, tint: Color,
                             action: @escaping () -> Void) -> some View {
        VStack(spacing: 8) {
            Button(action: action) {
                Image(systemName: icon)
                    .font(.system(size: 26, weight: .medium))
                    .foregroundStyle(tint)
                    .frame(width: 74, height: 74)
                    .background(Circle().fill(fill))
            }
            .buttonStyle(PressableStyle())
            Text(label).font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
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
