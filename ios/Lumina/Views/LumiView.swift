import SwiftUI

/// Lumi, the little moon from Lumina Bot (drawn from
/// ios-bot/LumiWidgets/Mascot.swift, just the crescent and its face): it
/// sways, blinks, listens, thinks and talks. No disc behind it, so the face
/// is dark on light themes and white on dark ones.
struct LumiView: View {
    enum Mood { case idle, listening, thinking, talking }

    var mood: Mood = .idle
    var size: CGFloat = 96
    /// On something dark whatever the theme (Lumina Code's terminal).
    var onDark = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    var body: some View {
        let still = systemReduceMotion || AppSettings.shared.reduceMotion
        let ink: Color = Theme.isDark || onDark ? .white : Color(hex: 0x111018)
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: still)) { tl in
            let t: Double = still ? 1 : tl.date.timeIntervalSinceReferenceDate
            Canvas { ctx, sz in
                LumiPainter(t: t, mood: mood, moving: !still, ink: ink).draw(&ctx, sz)
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel(Text(verbatim: "Lumi"))
    }
}

/// Split into small steps with explicit types: Xcode's type checker gives
/// up on long SwiftUI math expressions.
private struct LumiPainter {
    let t: Double
    let mood: LumiView.Mood
    let moving: Bool
    let ink: Color
    private let a = Color(hex: 0x3b82f6)
    private let b = Color(hex: 0x8b5cf6)

    func draw(_ ctx: inout GraphicsContext, _ sz: CGSize) {
        let side: CGFloat = min(sz.width, sz.height)
        let bob: CGFloat = moving ? CGFloat(sin(t * 1.6)) * side * 0.02 : 0
        let pulse: CGFloat = mood == .thinking ? 1 + CGFloat(sin(t * 5)) * 0.02 : 1 + CGFloat(sin(t * 1.1)) * 0.012
        let body: CGFloat = side * 0.74 * pulse
        let center = CGPoint(x: sz.width / 2, y: sz.height / 2 + bob)
        let rect = CGRect(x: center.x - body / 2, y: center.y - body / 2, width: body, height: body)
        let r: CGFloat = body / 2
        let sway: CGFloat = moving ? CGFloat(sin(t * 0.8)) * 0.06 : 0
        let turn = CGAffineTransform(translationX: -center.x, y: -center.y)
            .concatenating(CGAffineTransform(rotationAngle: sway))
            .concatenating(CGAffineTransform(translationX: center.x, y: center.y))
        let moon = crescent(rect, center, r).applying(turn)
        let start = CGPoint(x: rect.minX, y: rect.minY)
        let end = CGPoint(x: rect.maxX, y: rect.maxY)
        let fill = GraphicsContext.Shading.linearGradient(Gradient(colors: [a, b]), startPoint: start, endPoint: end)

        ctx.drawLayer { layer in
            layer.addFilter(.blur(radius: side * 0.08))
            layer.opacity = mood == .thinking ? 0.6 + 0.2 * sin(t * 4) : 0.5
            layer.fill(moon, with: fill)
        }
        ctx.fill(moon, with: fill)
        ctx.drawLayer { layer in
            layer.clip(to: moon)
            layer.addFilter(.blur(radius: side * 0.012))
            var streak = Path()
            streak.addArc(center: center, radius: r * 0.8, startAngle: .degrees(200), endAngle: .degrees(250), clockwise: false)
            layer.stroke(streak.applying(turn), with: .color(.white.opacity(0.55)),
                         style: StrokeStyle(lineWidth: r * 0.09, lineCap: .round))
        }
        star(&ctx, at: CGPoint(x: center.x + body * 0.5, y: center.y - body * 0.42), size: body * 0.05, phase: 0)
        star(&ctx, at: CGPoint(x: center.x + body * 0.62, y: center.y - body * 0.2), size: body * 0.035, phase: 1.9)
        face(&ctx, at: CGPoint(x: center.x + r * 0.24, y: center.y + r * 0.08).applying(turn), s: body * 0.8)
    }

    private func crescent(_ rect: CGRect, _ center: CGPoint, _ r: CGFloat) -> Path {
        let cut: CGFloat = r * 0.7
        let c = CGPoint(x: center.x + r * 0.33, y: center.y - r * 0.14)
        let hole = Path(ellipseIn: CGRect(x: c.x - cut, y: c.y - cut, width: cut * 2, height: cut * 2))
        return Path(ellipseIn: rect).subtracting(hole)
    }

    private func star(_ ctx: inout GraphicsContext, at c: CGPoint, size: CGFloat, phase: Double) {
        let tw: Double = moving ? 0.55 + 0.45 * sin(t * 2.2 + phase) : 0.9
        let s: CGFloat = size * CGFloat(0.8 + 0.2 * tw)
        let q: CGFloat = s * 0.28
        var p = Path()
        p.move(to: CGPoint(x: c.x, y: c.y - s))
        p.addQuadCurve(to: CGPoint(x: c.x + s, y: c.y), control: CGPoint(x: c.x + q, y: c.y - q))
        p.addQuadCurve(to: CGPoint(x: c.x, y: c.y + s), control: CGPoint(x: c.x + q, y: c.y + q))
        p.addQuadCurve(to: CGPoint(x: c.x - s, y: c.y), control: CGPoint(x: c.x - q, y: c.y + q))
        p.addQuadCurve(to: CGPoint(x: c.x, y: c.y - s), control: CGPoint(x: c.x - q, y: c.y - q))
        ctx.fill(p, with: .color(b.opacity(0.9 * tw)))
    }

    private func face(_ ctx: inout GraphicsContext, at center: CGPoint, s: CGFloat) {
        var look = CGPoint.zero
        if moving {
            switch mood {
            case .idle: look.x = CGFloat(sin(t * 0.45)) * s * 0.035
            case .listening: look.y = s * 0.03
            case .thinking: look = CGPoint(x: s * 0.05, y: -s * 0.05)
            case .talking: break
            }
        }
        let eyeW: CGFloat = s * 0.1
        let blink: Bool = moving && t.truncatingRemainder(dividingBy: 4.3) < 0.13
        let eyeH: CGFloat = s * 0.16 * (blink ? 0.12 : 1)
        let eyeY: CGFloat = center.y - s * 0.06 + look.y
        for k in [-1.0, 1.0] {
            let x: CGFloat = center.x + CGFloat(k) * s * 0.17 + look.x
            let eye = CGRect(x: x - eyeW / 2, y: eyeY - eyeH / 2, width: eyeW, height: eyeH)
            ctx.fill(Path(roundedRect: eye, cornerRadius: min(eyeW, eyeH) / 2), with: .color(ink))
            if mood == .talking {
                let cx: CGFloat = center.x + CGFloat(k) * s * 0.25
                ctx.fill(Path(ellipseIn: CGRect(x: cx - s * 0.055, y: eyeY + s * 0.09, width: s * 0.11, height: s * 0.06)),
                         with: .color(Color(hex: 0xff7ab6).opacity(0.45)))
            }
        }
        let mx: CGFloat = center.x + look.x * 0.6
        let my: CGFloat = center.y + s * 0.13 + look.y * 0.5
        switch mood {
        case .talking:
            let open: CGFloat = s * (0.025 + 0.045 * CGFloat(abs(sin(t * 13))))
            ctx.fill(Path(ellipseIn: CGRect(x: mx - s * 0.06, y: my - open / 2, width: s * 0.12, height: open)), with: .color(ink))
        case .thinking:
            ctx.fill(Path(ellipseIn: CGRect(x: mx + s * 0.02, y: my - s * 0.02, width: s * 0.05, height: s * 0.04)), with: .color(ink))
        case .idle, .listening:
            var p = Path()
            p.move(to: CGPoint(x: mx - s * 0.075, y: my - s * 0.01))
            p.addQuadCurve(to: CGPoint(x: mx + s * 0.075, y: my - s * 0.01), control: CGPoint(x: mx, y: my + s * 0.05))
            ctx.stroke(p, with: .color(ink), style: StrokeStyle(lineWidth: s * 0.028, lineCap: .round))
        }
    }
}
