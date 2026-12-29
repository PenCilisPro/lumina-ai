import SwiftUI
import UIKit

/// Talking with Lumi, in place of the message box: Lumi pops up over a small
/// glass panel with what's being said, and the chat stays in view above it,
/// filling in as you talk.
struct CallBar: View {
    let call: LumiCall
    /// The message box's own words and files: what's in it when the call
    /// starts is still there on the call, and after it.
    @Binding var draft: String
    @Binding var attachments: [Attachment]
    @Binding var attaching: Bool
    let panel: AttachPanel
    /// The chat's switches, for its + menu; Lumina Code has none.
    var webSearch: Binding<Bool>? = nil
    var deepThink: Binding<Bool>? = nil
    /// An answer is being written.
    let writing: Bool
    /// Sends what's in the box; the last value is true when it was typed.
    let onSend: (String, [Attachment], Bool) -> Void
    let onEnd: () -> Void
    /// In Lumina Code: the terminal behind is dark on light themes too, so
    /// Lumi's face is white and sits clear of the panel.
    var onDark = false
    private var rise: CGFloat { lumiSize * (onDark && !Theme.isDark ? 0.78 : 0.6) }

    @State private var up = false
    @FocusState private var typing: Bool
    /// Sent while an answer was on its way: goes when it's your turn.
    @State private var waiting = false
    /// The + menu, the chat's own (PlusMenu).
    @State private var menuOpen = DemoMode.screen == "call-menu"
    @State private var trigger: AttachSource?
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    /// Smaller while the keyboard or the photos are up, to leave room for the chat.
    private var small: Bool { typing || panel.isOpen }
    private var lumiSize: CGFloat { small ? 64 : 104 }

    private var mood: LumiView.Mood {
        switch call.phase {
        case .listening: return call.muted ? .idle : .listening
        case .thinking: return .thinking
        case .speaking: return .talking
        default: return .idle
        }
    }

    private var status: String {
        switch call.phase {
        case .starting: return String(localized: "Calling Lumi…")
        case .listening: return call.muted ? String(localized: "Muted") : String(localized: "Listening")
        case .thinking: return String(localized: "Thinking")
        case .speaking: return String(localized: "Tap Lumi to interrupt")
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
            AttachPanelSlot(panel: panel, side: 10)
        }
        .frame(maxWidth: 560)
        .onChange(of: call.phase) { _, phase in if waiting, phase == .listening { sendBox() } }
        .onChange(of: attaching) { _, busy in if waiting, !busy { sendBox() } }
        .onChange(of: draft.isEmpty && attachments.isEmpty) { _, empty in if empty { waiting = false } }
    }

    private var bar: some View {
        VStack(spacing: 10) {
            timing
            said
            controls
        }
        .padding(.top, lumiSize * 0.42)
        .padding([.horizontal, .bottom], 14)
        .quietGlass(RoundedRectangle(cornerRadius: 30, style: .continuous))
        .overlay(alignment: .top) { lumi }
        // The + menu, over Lumi and what's being said.
        .overlay(alignment: .bottomLeading) { menu }
        .closesMenuOutside(menuOpen, close: closeMenu)
        .padding(.top, rise)
        .padding(.horizontal, 10)
        .padding(.bottom, 8)
        .animation(AttachDock.motion, value: small)
        .onAppear {
            withAnimation(reduceMotion ? .easeOut(duration: 0.2) : .spring(duration: 0.55, bounce: 0.42).delay(0.12)) { up = true }
        }
        .haptic(.impact(weight: .light), trigger: call.phase) { _, new in new == .listening || new == .ended }
    }

    private var timing: some View {
        TimelineView(.periodic(from: .now, by: 1)) { tl in
            HStack(spacing: 6) {
                Text(verbatim: status)
                if call.phase != .starting && call.phase != .ended && !failed {
                    Text(verbatim: clock(tl.date)).monospacedDigit()
                }
            }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Theme.muted)
        }
    }

    private var said: some View {
        Text(verbatim: caption)
            .font(.system(size: 16))
            .foregroundStyle(call.phase == .speaking ? Theme.text : Theme.textSecondary)
            .multilineTextAlignment(.center)
            .lineLimit(failed ? 4 : small ? 1 : 3)
            // What you just said matters more than how the sentence began.
            .truncationMode(call.phase == .speaking ? .tail : .head)
            .frame(maxWidth: .infinity, minHeight: small ? 20 : 44)
            .animation(.easeOut(duration: 0.15), value: caption)
    }

    /// Pops up from behind the panel's top edge.
    private var lumi: some View {
        Button { call.interrupt() } label: { LumiView(mood: mood, size: lumiSize, onDark: onDark) }
            .buttonStyle(PressableStyle())
            .accessibilityHint(Text("Tap to interrupt"))
            .scaleEffect(up || reduceMotion ? 1 : 0.2, anchor: .bottom)
            .opacity(up ? 1 : 0)
            .offset(y: -rise + (up || reduceMotion ? 0 : 50))
    }

    private var menu: some View {
        MenuPerch(gap: 68) {   // the padding, the row of buttons, and some air
            if menuOpen {
                PlusMenu(attachments: attachments, webSearch: webSearch, deepThink: deepThink, onCall: true,
                         onPick: pick, onClose: closeMenu)
                    .transition(.menuGrow(still: reduceMotion))
            }
        }
    }

    @ViewBuilder private var controls: some View {
        if failed {
            HStack(spacing: 40) {
                Button("Open Settings") {
                    if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) }
                }
                .buttonStyle(GhostButtonStyle())
                endButton
            }
        } else {
            CallMessageRow(draft: $draft, attachments: $attachments, busy: $attaching, panel: panel, showsTray: !onDark,
                           waiting: waiting, menuOpen: $menuOpen, trigger: $trigger, typing: $typing, onSend: sendTapped) {
                round(call.muted ? "mic.slash" : "mic", label: call.muted ? "Unmute" : "Mute",
                      fill: call.muted ? Theme.text : Theme.surface, tint: call.muted ? Theme.onText : Theme.text) {
                    call.muted.toggle()
                }
                endButton
            }
        }
    }

    private func closeMenu() {
        withAnimation(MenuLook.motion(reduceMotion)) { menuOpen = false }
    }

    private func pick(_ source: AttachSource) {
        closeMenu()
        // Photos and the camera come up as the menu goes; the file picker
        // waits until it has gone.
        guard source == .files else { trigger = source; return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { trigger = source }
    }

    private var endButton: some View {
        round("xmark", label: "End call", fill: Theme.danger, tint: .white, action: onEnd)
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
        guard !attaching, !writing, call.take(words) else { waiting = true; return }
        waiting = false
        let files = attachments
        draft = ""
        attachments = []
        panel.close()
        onSend(words, files, !typed.isEmpty || words.isEmpty)
    }

    private func round(_ icon: String, label: LocalizedStringKey, fill: Color, tint: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 19)
                .foregroundStyle(tint)
                .frame(width: 44, height: 44)
                .background(Circle().fill(fill))
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(Text(label))
    }

    private func clock(_ now: Date) -> String {
        let s = max(0, Int(now.timeIntervalSince(call.startedAt)))
        return String(format: "%d:%02d", s / 60, s % 60)
    }
}
