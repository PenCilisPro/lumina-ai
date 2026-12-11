import SwiftUI
import UIKit

/// The call screen: the companion large in the middle, what you say and
/// what it says as captions, and mute and hang-up buttons. Opened from the
/// phone button at the top of the chat.
struct CallView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(TodoStore.self) private var todos
    @Environment(ChatStore.self) private var chat
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    let companion: Companion
    @State private var call: VoiceCall

    init(companion: Companion) {
        self.companion = companion
        _call = State(initialValue: VoiceCall(companionID: companion.id))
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
                    Text(verbatim: companion.name).font(.system(size: 28, weight: .semibold))
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        Text(verbatim: status + "  " + clock(ctx.date))
                            .font(.system(size: 15).monospacedDigit())
                            .foregroundStyle(Theme.textSecondary)
                    }
                }
                .padding(.top, 40)

                Spacer(minLength: 20)

                Button { call.interrupt() } label: {
                    AvatarView(companion: companion, mood: mood, size: 250)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: companion.name))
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
        }
        .task {
            call.onUtterance = { text in
                chat.send(text, voice: true, companion: companion, settings: settings, todos: todos,
                          auth: auth, account: account)
            }
            await call.start()
        }
        .onChange(of: chat.generating) { _, now in
            guard !now, call.phase == .thinking else { return }
            let last = chat.messages(companion.id).last
            if let e = last?.error { call.reply(e.title) } else { call.reply(last?.text ?? "") }
        }
        .onDisappear { call.end() }
        .preferredColorScheme(Theme.scheme)
        .statusBarHidden(false)
        .persistentSystemOverlays(.hidden)
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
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
