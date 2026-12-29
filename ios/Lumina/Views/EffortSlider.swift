import SwiftUI

// How hard a model thinks. Both iPhone apps carry this file and it must be
// the same in both (test/ios-shared.test.js).

/// The effort levels' colors.
enum EffortLook {
    /// A finger is on the slider: swiping it right must not pull a side panel out.
    @MainActor static var held = false

    static let pink = Color(hex: 0xf472b6)
    /// Ultra Brain's red, light enough to read on dark and dark enough on light.
    static var red: Color { Color(hex: Theme.isDark ? 0xff5a5f : 0xd11a2a) }
    static let ember = Color(hex: 0xff2d3d)
    static let deep = Color(hex: 0x8f0f1f)
    static let glow = Color(hex: 0xff8a6b)

    /// The two top levels move: their fill flows from the first color to the last.
    static func flow(_ e: Effort) -> [Color] {
        e == .ultra ? [deep, ember, glow, ember, deep]
            : [Theme.accent, Theme.accentSecondary, pink, Theme.accentSecondary, Theme.accent]
    }

    static func shine(_ e: Effort) -> Color { e == .ultra ? ember : Theme.accentSecondary }

    static func label(_ e: Effort) -> AnyShapeStyle {
        switch e {
        case .ultra: return AnyShapeStyle(red)
        case .xhigh: return AnyShapeStyle(LinearGradient(colors: [Theme.accent, pink], startPoint: .leading, endPoint: .trailing))
        default: return AnyShapeStyle(Theme.accent)
        }
    }
}

/// The red light around a menu or the message box at Ultra Brain. It breathes
/// slowly; with Reduce Motion it stays still.
struct UltraAura<S: InsettableShape>: View {
    let shape: S
    var strength: Double = 1
    @Environment(\.accessibilityReduceMotion) private var systemStill

    var body: some View {
        let light = ZStack {
            shape.stroke(EffortLook.ember.opacity(0.55 * strength), lineWidth: 10).blur(radius: 14)
            shape.stroke(EffortLook.ember.opacity(0.7 * strength), lineWidth: 2.5).blur(radius: 3)
        }
        Group {
            if MenuLook.still(systemStill) {
                light.opacity(0.85)
            } else {
                light.phaseAnimator([0.55, 1.0]) { v, k in v.opacity(k) } animation: { _ in .easeInOut(duration: 1.5) }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The effort slider: the level's name, a track with a stop for each level,
/// and what the level does. Drag, or tap anywhere on the track.
///
/// At Extra High the fill turns into a flowing accent and pink gradient and
/// sparks rise off the knob. At Ultra Brain all of it burns red, in an aura.
/// Reduce Motion keeps the colors and stops the moving.
struct EffortSlider: View {
    @Binding var effort: Effort
    /// Under the track, in place of what the level does.
    var note: LocalizedStringKey? = nil

    @Environment(\.accessibilityReduceMotion) private var systemStill
    private var still: Bool { MenuLook.still(systemStill) }
    @State private var dragging = false
    /// Clears itself when iOS takes the drag away, which skips onEnded.
    @GestureState private var touching = false
    /// Set each time one of the top levels is reached; drives the ring.
    @State private var burst: Date?

    private let levels = Effort.allCases
    private let h: CGFloat = 34

    private var idx: Int { levels.firstIndex(of: effort) ?? 0 }
    private var pos: CGFloat { CGFloat(idx) / CGFloat(levels.count - 1) }
    private var hot: Bool { effort == .xhigh || effort == .ultra }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("Effort")
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.text)
                Spacer(minLength: 8)
                Text(verbatim: effort.label)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(EffortLook.label(effort))
                    .lineLimit(1)
                    .contentTransition(.opacity)
            }
            .frame(height: 34)
            .accessibilityHidden(true)
            track
            Group {
                if let note { Text(note) } else { Text(verbatim: effort.summary) }
            }
            .font(.system(size: 12.5))
            .foregroundStyle(Theme.textSecondary)
            .lineLimit(2)
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .topLeading)
            .padding(.top, 9)
            .accessibilityHidden(true)
        }
        .sensoryFeedback(trigger: effort) { _, new in
            guard MenuLook.haptics else { return nil }
            return new == .ultra ? .impact(weight: .heavy) : new == .xhigh ? .impact(weight: .medium) : .selection
        }
        .onChange(of: touching) { _, on in if !on { letGo() } }
        .onDisappear { letGo() }
        .onChange(of: effort) { old, new in
            if old != new, new == .xhigh || new == .ultra { burst = .now }
        }
    }

    // MARK: track

    private var track: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let x: CGFloat = h / 2 + (w - h) * pos
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.hover)
                Capsule().strokeBorder(Theme.edge, lineWidth: 0.75)
                fill(width: h + (w - h) * pos)
                stops(w)
                if hot && !still { Sparks(color: EffortLook.shine(effort)).position(x: x, y: h / 2) }
                ring.position(x: x, y: h / 2)
                knob.position(x: x, y: h / 2)
            }
            .contentShape(Capsule())
            .gesture(drag(w))
        }
        .frame(height: h)
        .background {
            if effort == .ultra { UltraAura(shape: Capsule()).transition(.opacity) }
        }
        .animation(still ? nil : .spring(response: 0.3, dampingFraction: 0.86), value: idx)
        .animation(still ? nil : .spring(response: 0.28, dampingFraction: 0.68), value: dragging)
        .accessibilityElement()
        .accessibilityLabel(Text("Effort"))
        .accessibilityValue(Text(verbatim: effort.label + ". " + effort.summary))
        .accessibilityAdjustableAction { way in
            switch way {
            case .increment: set(idx + 1)
            case .decrement: set(idx - 1)
            @unknown default: break
            }
        }
    }

    private func stops(_ w: CGFloat) -> some View {
        ForEach(0..<levels.count, id: \.self) { i in
            let on = i <= idx
            let at: CGFloat = h / 2 + (w - h) * CGFloat(i) / CGFloat(levels.count - 1)
            Circle()
                .fill(on ? (hot ? Color.white.opacity(0.85) : Theme.accent) : Theme.muted.opacity(0.55))
                .frame(width: 6, height: 6)
                .position(x: at, y: h / 2)
        }
    }

    private func drag(_ w: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($touching) { _, on, _ in on = true }
            .onChanged { v in
                dragging = true
                EffortLook.held = true
                let t: CGFloat = (v.location.x - h / 2) / max(1, w - h)
                set(Int((min(1, max(0, t)) * CGFloat(levels.count - 1)).rounded()))
            }
            .onEnded { _ in letGo() }
    }

    private func letGo() {
        dragging = false
        EffortLook.held = false
    }

    private func set(_ i: Int) {
        let level = levels[min(max(i, 0), levels.count - 1)]
        if level != effort { effort = level }
    }

    @ViewBuilder private func fill(width: CGFloat) -> some View {
        if hot {
            let colors = LinearGradient(colors: EffortLook.flow(effort), startPoint: .leading, endPoint: .trailing)
            TimelineView(.animation(paused: still)) { ctx in
                let t = ctx.date.timeIntervalSinceReferenceDate
                let flow = CGFloat(t.truncatingRemainder(dividingBy: 3.2) / 3.2)
                HStack(spacing: 0) {
                    colors.frame(width: width * 3)
                    colors.frame(width: width * 3)
                }
                .offset(x: still ? -width : (flow - 1) * width * 3)
                .frame(width: width, alignment: .leading)
                .clipShape(Capsule())
            }
            .frame(width: width)
            .shadow(color: EffortLook.shine(effort).opacity(0.55), radius: 9)
        } else {
            Capsule().fill(Theme.gradient).opacity(0.24).frame(width: width)
        }
    }

    private var knob: some View {
        Circle()
            .fill(.white)
            .frame(width: h - 6, height: h - 6)
            .shadow(color: hot ? EffortLook.shine(effort).opacity(0.9) : .black.opacity(0.3), radius: hot ? 10 : 3, y: hot ? 0 : 2)
            .scaleEffect(dragging ? 1.12 : 1)
            .allowsHitTesting(false)
    }

    /// Bursts out of the knob once when a top level is reached.
    private var ring: some View {
        Circle()
            .strokeBorder(EffortLook.shine(effort), lineWidth: 2)
            .frame(width: h, height: h)
            .keyframeAnimator(initialValue: Burst(), trigger: still ? nil : burst) { v, k in
                v.scaleEffect(k.scale).opacity(k.opacity)
            } keyframes: { _ in
                KeyframeTrack(\.scale) {
                    LinearKeyframe(0.6, duration: 0.001)
                    CubicKeyframe(2.6, duration: 0.75)
                }
                KeyframeTrack(\.opacity) {
                    LinearKeyframe(0.9, duration: 0.001)
                    LinearKeyframe(0, duration: 0.75)
                }
            }
            .allowsHitTesting(false)
    }

    private struct Burst {
        var scale: CGFloat = 0.6
        var opacity: Double = 0
    }
}

/// Six sparks rising off the knob at the two top levels.
private struct Sparks: View {
    let color: Color
    private static let xs: [CGFloat] = [-14, 10, -4, 16, -18, 6]

    var body: some View {
        TimelineView(.animation) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            ZStack {
                ForEach(0..<6, id: \.self) { k in spark(k, at: t) }
            }
        }
        .frame(width: 0, height: 0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func spark(_ k: Int, at t: Double) -> some View {
        let p = CGFloat((t + Double(k) * 0.27).truncatingRemainder(dividingBy: 1.6) / 1.6)
        let rise: CGFloat = 1 - (1 - p) * (1 - p)
        let size: CGFloat = k % 2 == 0 ? 3 : 5
        let seen: CGFloat = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85
        return Circle()
            .fill(.white)
            .frame(width: size, height: size)
            .shadow(color: color.opacity(0.9), radius: 3)
            .scaleEffect(0.6 - 0.4 * rise)
            .offset(x: Self.xs[k] * rise, y: -34 * rise)
            .opacity(Double(seen))
    }
}
