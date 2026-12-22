import SwiftUI

/// The thinking slider in the + menu: how hard your companion thinks before
/// it answers. The same four stops as the main app's slider
/// (ios/Lumina/Views/EffortSlider.swift) and the website's (js/picker.js),
/// under a menu row that names the level. Drag, or tap anywhere on the track.
///
/// At Extra High the fill turns into a flowing accent and pink gradient and
/// sparks rise off the knob; Reduce Motion keeps the colors and stops the moving.
struct ThinkingRow: View {
    @Environment(BotSettings.self) private var settings
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dragging = false

    private let levels = Effort.allCases
    private let h: CGFloat = 34

    private var idx: Int { levels.firstIndex(of: settings.effort) ?? 0 }
    private var pos: CGFloat { CGFloat(idx) / CGFloat(levels.count - 1) }
    private var isMax: Bool { idx == levels.count - 1 }
    private static let pink = Color(hex: 0xf472b6)

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                Image(systemName: "lightbulb")
                    .font(.system(size: 19, weight: .regular))
                    .foregroundStyle(Theme.text)
                    .frame(width: 26)
                Text("Thinking")
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.text)
                Spacer(minLength: 8)
                Text(verbatim: settings.effort.label)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(isMax
                        ? AnyShapeStyle(LinearGradient(colors: [Theme.accent, Self.pink], startPoint: .leading, endPoint: .trailing))
                        : AnyShapeStyle(Theme.accent))
                    .lineLimit(1)
            }
            .frame(height: 44)
            .accessibilityHidden(true)
            track
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 8)
        .sensoryFeedback(trigger: settings.effort) { _, new in
            guard settings.haptics else { return nil }
            return new == levels.last ? .impact(weight: .heavy) : .selection
        }
    }

    private var track: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let x = { (p: CGFloat) in h / 2 + (w - h) * p }

            ZStack(alignment: .leading) {
                Capsule().fill(Theme.hover)
                fill(width: h + (w - h) * pos)
                ForEach(0..<levels.count, id: \.self) { i in
                    Circle()
                        .fill(i <= idx ? (isMax ? Color.white.opacity(0.9) : Theme.accent) : Theme.muted.opacity(0.55))
                        .frame(width: 6, height: 6)
                        .position(x: x(CGFloat(i) / CGFloat(levels.count - 1)), y: h / 2)
                }
                if isMax && !reduceMotion {
                    ThinkingSparks().position(x: x(pos), y: h / 2)
                }
                Circle()
                    .fill(.white)
                    .frame(width: h - 6, height: h - 6)
                    .shadow(color: isMax ? Theme.accentSecondary.opacity(0.7) : .black.opacity(0.3), radius: isMax ? 9 : 3, y: isMax ? 0 : 2)
                    .scaleEffect(dragging ? 1.1 : 1)
                    .position(x: x(pos), y: h / 2)
            }
            .contentShape(Capsule())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { v in
                        dragging = true
                        let t = (v.location.x - h / 2) / max(1, w - h)
                        set(Int((min(1, max(0, t)) * CGFloat(levels.count - 1)).rounded()))
                    }
                    .onEnded { _ in dragging = false }
            )
        }
        .frame(height: h)
        .animation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.86), value: idx)
        .animation(reduceMotion ? nil : .spring(response: 0.28, dampingFraction: 0.68), value: dragging)
        .accessibilityElement()
        .accessibilityLabel("Thinking")
        .accessibilityValue(Text(verbatim: settings.effort.label + ". " + settings.effort.summary))
        .accessibilityAdjustableAction { way in
            switch way {
            case .increment: set(idx + 1)
            case .decrement: set(idx - 1)
            @unknown default: break
            }
        }
    }

    @ViewBuilder private func fill(width: CGFloat) -> some View {
        if isMax {
            TimelineView(.animation(paused: reduceMotion)) { ctx in
                let flow = CGFloat(ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 3.2) / 3.2)
                let a = Theme.accent, b = Theme.accentSecondary, p = Self.pink
                let colors = LinearGradient(colors: [a, b, p, b, a], startPoint: .leading, endPoint: .trailing)
                HStack(spacing: 0) {
                    colors.frame(width: width * 3)
                    colors.frame(width: width * 3)
                }
                .offset(x: reduceMotion ? 0 : (flow - 1) * width * 3)
                .frame(width: width, alignment: .leading)
                .clipShape(Capsule())
            }
            .frame(width: width)
        } else {
            Capsule().fill(Theme.gradient).opacity(0.22).frame(width: width)
        }
    }

    private func set(_ i: Int) {
        let level = levels[min(max(i, 0), levels.count - 1)]
        if level != settings.effort { settings.effort = level }
    }
}

/// Six sparks rising off the knob at Extra High (css/picker.css .mp-sparks).
private struct ThinkingSparks: View {
    private static let xs: [CGFloat] = [-14, 10, -4, 16, -18, 6]

    var body: some View {
        TimelineView(.animation) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            ZStack {
                ForEach(0..<6, id: \.self) { k in
                    let p = CGFloat((t + Double(k) * 0.27).truncatingRemainder(dividingBy: 1.6) / 1.6)
                    let rise = 1 - (1 - p) * (1 - p)
                    let size: CGFloat = k % 2 == 0 ? 3 : 5
                    Circle()
                        .fill(.white)
                        .frame(width: size, height: size)
                        .shadow(color: Theme.accentSecondary.opacity(0.9), radius: 3)
                        .scaleEffect(0.6 - 0.4 * rise)
                        .offset(x: Self.xs[k] * rise, y: -34 * rise)
                        .opacity(p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85)
                }
            }
        }
        .frame(width: 0, height: 0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
