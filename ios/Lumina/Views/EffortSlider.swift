import SwiftUI

/// The thinking-effort slider from the website's model picker
/// (js/picker.js, css/picker.css): the level on top with a reset button,
/// a 34 pt pill track with a stop dot per level and a white knob, and
/// what the level does underneath. Drag or tap anywhere on the track.
///
/// At Extra High the slider "powers up" like on the web: the fill turns
/// into a flowing accent → pink gradient with a light sweep, the knob
/// glows and sparks rise off it, and reaching it plays a one-time ring
/// burst and pop. Reduce Motion turns the moving parts off.
struct EffortSlider: View {
    @Binding var effort: Effort

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.

    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }
    @State private var dragging = false
    /// Set each time Extra High is reached; drives the one-time burst.
    @State private var burst: Date?

    private let levels = Effort.allCases
    private let defaultLevel = Effort.medium
    /// Track height (css --h).
    private let h: CGFloat = 34
    static let pink = Color(hex: 0xf472b6)

    private var idx: Int { levels.firstIndex(of: effort) ?? 1 }
    private var pos: CGFloat { CGFloat(idx) / CGFloat(levels.count - 1) }
    private var isMax: Bool { idx == levels.count - 1 }

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                levelLabel
                HStack { Spacer(); resetButton }
            }
            .frame(minHeight: 28)
            .padding(.bottom, 12)

            track

            Text(verbatim: effort.summary)
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 18)
                .padding(.top, 10)
        }
        .padding(.vertical, 8)
        .haptic(.selection, trigger: effort)
        .haptic(.impact(weight: .heavy), trigger: burst)
        .onChange(of: effort) { old, new in
            if new == levels.last, old != new { burst = .now }
        }
    }

    // MARK: Top row

    private var levelLabel: some View {
        Text(verbatim: effort.label)
            .font(.system(size: 17, weight: .bold))
            .tracking(-0.17)
            .foregroundStyle(isMax
                ? AnyShapeStyle(LinearGradient(colors: [Theme.accent, Self.pink, Theme.accentSecondary],
                                               startPoint: .leading, endPoint: .trailing))
                : AnyShapeStyle(Theme.accent))
            .keyframeAnimator(initialValue: 1.0, trigger: reduceMotion ? nil : burst) { content, s in
                content.scaleEffect(s)
            } keyframes: { _ in
                CubicKeyframe(1.15, duration: 0.2)
                CubicKeyframe(1.0, duration: 0.3)
            }
            .contentTransition(.opacity)
            .accessibilityHidden(true)
    }

    private var resetButton: some View {
        let shown = effort != defaultLevel
        return Button {
            effort = defaultLevel
        } label: {
            Image(systemName: "arrow.counterclockwise")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Theme.muted)
                .frame(width: 30, height: 30)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .opacity(shown ? 1 : 0)
        .rotationEffect(.degrees(shown ? 0 : 40))
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: shown)
        .disabled(!shown)
        .accessibilityHidden(!shown)
        .accessibilityLabel("Reset effort")
    }

    // MARK: Track

    private var track: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let x = { (p: CGFloat) in h / 2 + (w - h) * p }
            let fillWidth = h + (w - h) * pos

            ZStack(alignment: .leading) {
                TrackGlass()

                fill(width: fillWidth)

                ForEach(0..<levels.count, id: \.self) { i in
                    Circle()
                        .fill(i <= idx ? (isMax ? Color.white.opacity(0.9) : Theme.accent)
                                       : Theme.muted.opacity(0.55))
                        .frame(width: 6, height: 6)
                        .position(x: x(CGFloat(i) / CGFloat(levels.count - 1)), y: h / 2)
                }

                if isMax && !reduceMotion {
                    Sparks().position(x: x(pos), y: h / 2).allowsHitTesting(false)
                }
                ring.position(x: x(pos), y: h / 2).allowsHitTesting(false)
                knob.position(x: x(pos), y: h / 2)
            }
            .contentShape(Capsule())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { v in
                        dragging = true
                        setIndex(index(at: v.location.x, width: w))
                    }
                    .onEnded { _ in dragging = false }
            )
        }
        .frame(height: h)
        .animation(.spring(response: 0.3, dampingFraction: 0.86), value: idx)
        .animation(.spring(response: 0.28, dampingFraction: 0.68), value: dragging)
        .accessibilityElement()
        .accessibilityLabel("Effort")
        .accessibilityValue(Text(verbatim: effort.label))
        .accessibilityAdjustableAction { dir in
            switch dir {
            case .increment: setIndex(idx + 1)
            case .decrement: setIndex(idx - 1)
            @unknown default: break
            }
        }
    }

    /// Normal: the brand gradient at 22 %. Extra High: a flowing
    /// accent → pink gradient with a light sweep and a glow.
    @ViewBuilder private func fill(width fw: CGFloat) -> some View {
        if isMax {
            TimelineView(.animation(paused: reduceMotion)) { ctx in
                let t = ctx.date.timeIntervalSinceReferenceDate
                let flow = CGFloat(t.truncatingRemainder(dividingBy: 3.2) / 3.2)
                let sweepRaw = CGFloat(t.truncatingRemainder(dividingBy: 2.4) / 2.4)
                let sweep = sweepRaw * sweepRaw * (3 - 2 * sweepRaw) // ease-in-out
                let a = Theme.accent, b = Theme.accentSecondary, p = Self.pink
                let flowing = LinearGradient(colors: [a, b, p, b, a], startPoint: .leading, endPoint: .trailing)

                ZStack(alignment: .leading) {
                    HStack(spacing: 0) {
                        flowing.frame(width: fw * 3)
                        flowing.frame(width: fw * 3)
                    }
                    .offset(x: reduceMotion ? 0 : (flow - 1) * fw * 3)

                    if !reduceMotion {
                        LinearGradient(stops: [.init(color: .clear, location: 0.3),
                                               .init(color: .white.opacity(0.45), location: 0.5),
                                               .init(color: .clear, location: 0.7)],
                                       startPoint: .leading, endPoint: .trailing)
                            .frame(width: fw * 2.5)
                            .offset(x: fw * (0.25 - 2 * sweep))
                            .blendMode(.overlay)
                    }
                }
                .frame(width: fw, alignment: .leading)
                .clipShape(Capsule())
                .opacity(0.95)
            }
            .frame(width: fw)
            .shadow(color: Theme.accentSecondary.opacity(0.55), radius: 9)
        } else {
            Capsule()
                .fill(Theme.gradient)
                .opacity(0.22)
                .frame(width: fw)
        }
    }

    /// White at rest; while you drag it lifts into a wider glass lens over
    /// the track (iOS 26 Liquid Glass, frosted glass before that).
    private var knob: some View {
        TimelineView(.animation(paused: !isMax || reduceMotion)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            let turn: Double = 2 * Double.pi * t / 1.8
            let glow: Double = isMax && !reduceMotion ? 0.06 * (1 - cos(turn)) : 0
            let knobWidth: CGFloat = dragging ? h + 10 : h - 6
            let knobHeight: CGFloat = dragging ? h + 4 : h - 6
            KnobGlass(lifted: dragging)
                .frame(width: knobWidth, height: knobHeight)
                .overlay {
                    if isMax {
                        Capsule()
                            .strokeBorder(Theme.accentSecondary.opacity(0.45), lineWidth: 3)
                            .padding(-3)
                    }
                }
                .shadow(color: isMax ? Theme.accentSecondary.opacity(0.6) : .clear, radius: 11)
                .brightness(glow)
        }
        .keyframeAnimator(initialValue: 1.0, trigger: reduceMotion ? nil : burst) { content, s in
            content.scaleEffect(s)
        } keyframes: { _ in
            CubicKeyframe(1.25, duration: 0.2)
            CubicKeyframe(1.0, duration: 0.3)
        }
    }

    /// The one-time ring that bursts out of the knob when Extra High is reached.
    private var ring: some View {
        Circle()
            .strokeBorder(Color(hex: Theme.mix(Theme.accentB, 0xffffff, 0.85)), lineWidth: 2)
            .frame(width: h, height: h)
            .keyframeAnimator(initialValue: RingBurst(), trigger: reduceMotion ? nil : burst) { content, v in
                content.scaleEffect(v.scale).opacity(v.opacity)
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
    }

    // MARK: Input

    private func index(at x: CGFloat, width w: CGFloat) -> Int {
        let pad = h / 2 // stops sit inside the rounded ends
        let t = (x - pad) / max(1, w - pad * 2)
        return Int((min(1, max(0, t)) * CGFloat(levels.count - 1)).rounded())
    }

    private func setIndex(_ i: Int) {
        let i = min(max(i, 0), levels.count - 1)
        if levels[i] != effort { effort = levels[i] }
    }
}

private struct RingBurst {
    var scale: CGFloat = 0.6
    var opacity: Double = 0
}

/// Six sparks rising off the knob at Extra High (css .mp-sparks).
private struct Sparks: View {
    private static let xs: [CGFloat] = [-14, 10, -4, 16, -18, 6]

    var body: some View {
        TimelineView(.animation) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            ZStack {
                ForEach(0..<6, id: \.self) { k in
                    let raw = (t - Double(k) * 0.27).truncatingRemainder(dividingBy: 1.6) / 1.6
                    let p = CGFloat(raw < 0 ? raw + 1 : raw)
                    let eased = 1 - (1 - p) * (1 - p) // ease-out
                    let opacity = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85
                    let size: CGFloat = k % 2 == 0 ? 3 : 5
                    Circle()
                        .fill(.white)
                        .frame(width: size, height: size)
                        .shadow(color: Color(hex: Theme.mix(Theme.accentB, 0xffffff, 0.8)).opacity(0.9), radius: 3)
                        .scaleEffect(0.6 - 0.4 * eased)
                        .offset(x: Self.xs[k] * eased, y: -34 * eased)
                        .opacity(opacity)
                }
            }
        }
        .frame(width: 0, height: 0)
    }
}

/// The track: Liquid Glass on iOS 26, frosted glass on iOS 17–25.
private struct TrackGlass: View {
    var body: some View {
        if #available(iOS 26.0, *) {
            Capsule()
                .fill(Theme.hover)
                .glassEffect(.regular.tint(Theme.hover), in: Capsule())
        } else {
            Capsule()
                .fill(.ultraThinMaterial)
                .overlay { Capsule().fill(Theme.hover) }
                .overlay {
                    Capsule().strokeBorder(Theme.edge, lineWidth: 1)
                    Capsule().strokeBorder(LinearGradient(colors: [Theme.rim.opacity(0.6), .clear],
                                                          startPoint: .top, endPoint: .center),
                                           lineWidth: 1)
                }
        }
    }
}

/// The knob. At rest a white pill like the website's; while dragging it
/// turns into clear glass you can see the track through, the way iOS 26's
/// own sliders do. Before iOS 26 the lifted knob is frosted glass with a
/// bright rim and a soft shadow, like the tab bar's lens.
private struct KnobGlass: View {
    let lifted: Bool

    var body: some View {
        if #available(iOS 26.0, *) {
            Capsule()
                .fill(lifted ? Color.clear : Color.white)
                .glassEffect(lifted ? .clear.interactive() : .regular.tint(.white).interactive(), in: Capsule())
                .shadow(color: .black.opacity(lifted ? 0.18 : 0.3), radius: lifted ? 8 : 3, y: 2)
        } else {
            Capsule()
                .fill(lifted ? AnyShapeStyle(.ultraThinMaterial) : AnyShapeStyle(Color.white))
                .overlay {
                    if lifted {
                        // a specular sheen on the top half and a bright rim
                        Capsule().fill(LinearGradient(colors: [Color.white.opacity(0.35), Color.white.opacity(0.04)],
                                                      startPoint: .top, endPoint: .center))
                        Capsule().strokeBorder(LinearGradient(colors: [Theme.rim, Theme.edge],
                                                              startPoint: .top, endPoint: .bottom),
                                               lineWidth: 1)
                    }
                }
                .shadow(color: .black.opacity(lifted ? 0.25 : 0.3), radius: lifted ? 10 : 3, y: lifted ? 4 : 2)
        }
    }
}
