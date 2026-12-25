import AppIntents
import SwiftUI

// The pieces of the call's Live Activity, shared by the widget extension
// (the real Dynamic Island and Lock Screen) and the app (its preview screen).
// Layout:
//   compact:  mascot on the left, a sound wave on the right
//   expanded: mascot, name, "Listening"/"Talking" and the call time,
//             a sound wave, the companion's last line, Mute and End
//   Lock Screen: mascot, name, status and time, last line, End

typealias LumiCallState = LumiCallAttributes.ContentState

/// The mascot in the call's colours, with the face for the call's status.
struct LumiIslandMascot: View {
    let attributes: LumiCallAttributes
    let state: LumiCallState
    var size: CGFloat

    var body: some View {
        MascotView(colorA: attributes.colorA, colorB: attributes.colorB, face: attributes.face,
                   shape: attributes.shape, mood: state.muted ? .idle : state.status.mood)
            .frame(width: size, height: size)
            .accessibilityLabel(Text(verbatim: attributes.name))
    }
}

/// Five bars whose heights follow the call's loudness. iOS animates each
/// update; it can't redraw the island many times a second like the app can.
struct LumiSoundWave: View {
    let attributes: LumiCallAttributes
    let state: LumiCallState
    var height: CGFloat = 14
    var barWidth: CGFloat = 3

    private static let shape: [[CGFloat]] = [
        [0.25, 0.25, 0.25, 0.25, 0.25],
        [0.3, 0.5, 0.7, 0.5, 0.3],
        [0.4, 0.75, 0.5, 0.85, 0.4],
        [0.55, 0.9, 0.65, 1.0, 0.5],
        [0.7, 1.0, 0.85, 0.95, 0.75]
    ]

    private var active: Bool {
        !state.muted && (state.status == .listening || state.status == .talking)
    }

    var body: some View {
        let bars = Self.shape[active ? max(1, min(4, state.level)) : 0]
        HStack(alignment: .center, spacing: barWidth * 0.8) {
            ForEach(0..<bars.count, id: \.self) { i in
                Capsule()
                    .fill(LinearGradient(colors: [Color(hex: BodyColors.onBlack(attributes.colorA)), Color(hex: BodyColors.onBlack(attributes.colorB))],
                                         startPoint: .top, endPoint: .bottom))
                    .frame(width: barWidth, height: max(barWidth, height * bars[i]))
            }
        }
        .frame(height: height)
        .opacity(active ? 1 : 0.45)
        .accessibilityHidden(true)
    }
}

/// "Listening · 1:23", or "Muted · 1:23".
struct LumiStatusLine: View {
    let state: LumiCallState
    var size: CGFloat = 13

    var body: some View {
        HStack(spacing: 4) {
            Text(verbatim: state.muted ? String(localized: "Muted") : state.status.label)
            Text(verbatim: "·")
            Text(timerInterval: state.startedAt...Date.distantFuture, countsDown: false)
                .monospacedDigit()
        }
        .font(.system(size: size, weight: .medium))
        .foregroundStyle(.white.opacity(0.7))
        .lineLimit(1)
    }
}

/// The expanded island's middle: name over status and time.
struct LumiExpandedCenter: View {
    let attributes: LumiCallAttributes
    let state: LumiCallState

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: attributes.name)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(.white)
                .lineLimit(1)
            LumiStatusLine(state: state)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The expanded island's bottom: the last line, then Mute and End.
struct LumiExpandedBottom: View {
    let state: LumiCallState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !state.lastLine.isEmpty {
                Text(verbatim: state.lastLine)
                    .font(.system(size: 14))
                    .foregroundStyle(.white.opacity(0.85))
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 10) {
                Button(intent: ToggleLumiMuteIntent()) {
                    Label(state.muted ? "Unmute" : "Mute", systemImage: state.muted ? "mic.slash.fill" : "mic.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(maxWidth: .infinity, minHeight: 40)
                }
                .buttonStyle(.plain)
                .foregroundStyle(state.muted ? .black : .white)
                .background(state.muted ? Color.white : Color.white.opacity(0.16), in: Capsule())

                Button(intent: EndLumiCallIntent()) {
                    Label("End", systemImage: "phone.down.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(maxWidth: .infinity, minHeight: 40)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.white)
                .background(Color(red: 0.92, green: 0.26, blue: 0.26), in: Capsule())
            }
        }
    }
}

/// The Lock Screen banner (and the banner on iPhones without a Dynamic Island).
struct LumiLockScreenView: View {
    let attributes: LumiCallAttributes
    let state: LumiCallState

    var body: some View {
        HStack(spacing: 14) {
            LumiIslandMascot(attributes: attributes, state: state, size: 56)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(verbatim: attributes.name)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    LumiSoundWave(attributes: attributes, state: state, height: 12, barWidth: 2.5)
                }
                LumiStatusLine(state: state, size: 14)
                if !state.lastLine.isEmpty {
                    Text(verbatim: state.lastLine)
                        .font(.system(size: 14))
                        .foregroundStyle(.white.opacity(0.85))
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button(intent: EndLumiCallIntent()) {
                Image(systemName: "phone.down.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 46, height: 46)
                    .background(Color(red: 0.92, green: 0.26, blue: 0.26), in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text("End call"))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
    }
}

extension LumiCallAttributes {
    /// Sample call for the app's preview screen and screenshots.
    static let sample = LumiCallAttributes(name: "Lumi", colorA: 0x3b82f6, colorB: 0x8b5cf6, face: FaceStyle.moonIndex)
}

extension LumiCallAttributes.ContentState {
    static func sample(_ status: LumiCallStatus = .talking, started: Date = Date().addingTimeInterval(-83)) -> Self {
        Self(status: status, startedAt: started,
             lastLine: "Nice, that's two done already. Want me to set a reminder for the invoice at 5?",
             muted: false, level: 3)
    }
}
