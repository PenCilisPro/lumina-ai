import SwiftUI
import UIKit

/// Talking with Lumi, in place of the message box: Lumi pops up over a small
/// glass panel with what's being said, and the chat stays in view above it,
/// filling in as you talk.
struct CallBar: View {
    let call: LumiCall
    let onEnd: () -> Void
    /// In Lumina Code: the terminal behind is dark on light themes too, so
    /// Lumi's face is white and sits clear of the panel.
    var onDark = false
    private var rise: CGFloat { Self.lumiSize * (onDark && !Theme.isDark ? 0.78 : 0.6) }

    @State private var up = false
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    private static let lumiSize: CGFloat = 104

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
        VStack(spacing: 10) {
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
            Text(verbatim: caption)
                .font(.system(size: 16))
                .foregroundStyle(call.phase == .speaking ? Theme.text : Theme.textSecondary)
                .multilineTextAlignment(.center)
                .lineLimit(failed ? 4 : 3)
                // What you just said matters more than how the sentence began.
                .truncationMode(call.phase == .speaking ? .tail : .head)
                .frame(maxWidth: .infinity, minHeight: 44)
                .animation(.easeOut(duration: 0.15), value: caption)
            controls
        }
        .padding(.top, Self.lumiSize * 0.42)
        .padding([.horizontal, .bottom], 14)
        .quietGlass(RoundedRectangle(cornerRadius: 30, style: .continuous))
        .overlay(alignment: .top) {
            // Pops up from behind the panel's top edge.
            Button { call.interrupt() } label: { LumiView(mood: mood, size: Self.lumiSize, onDark: onDark) }
                .buttonStyle(PressableStyle())
                .accessibilityHint(Text("Tap to interrupt"))
                .scaleEffect(up || reduceMotion ? 1 : 0.2, anchor: .bottom)
                .opacity(up ? 1 : 0)
                .offset(y: -rise + (up || reduceMotion ? 0 : 50))
        }
        .padding(.top, rise)
        .padding(.horizontal, 10)
        .padding(.bottom, 8)
        .frame(maxWidth: 560)
        .onAppear {
            withAnimation(reduceMotion ? .easeOut(duration: 0.2) : .spring(duration: 0.55, bounce: 0.42).delay(0.12)) { up = true }
        }
        .haptic(.impact(weight: .light), trigger: call.phase) { _, new in new == .listening || new == .ended }
    }

    private var controls: some View {
        HStack(spacing: 40) {
            if failed {
                Button("Open Settings") {
                    if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) }
                }
                .buttonStyle(GhostButtonStyle())
            } else {
                round(call.muted ? "mic.slash" : "mic", label: call.muted ? "Unmute" : "Mute",
                      fill: call.muted ? Theme.text : Theme.surface, tint: call.muted ? Theme.onText : Theme.text) {
                    call.muted.toggle()
                }
            }
            round("xmark", label: "End call", fill: Theme.danger, tint: .white, action: onEnd)
        }
    }

    private func round(_ icon: String, label: LocalizedStringKey, fill: Color, tint: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 21)
                .foregroundStyle(tint)
                .frame(width: 50, height: 50)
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
