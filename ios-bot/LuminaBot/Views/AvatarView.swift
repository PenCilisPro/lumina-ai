import SwiftUI

/// The companion: a soft gradient body that breathes and wobbles, with a
/// face that blinks, looks around, listens, thinks and talks. Drawn in
/// code (no artwork), so every companion and colour works.
struct AvatarView: View {
    let companion: Companion
    var mood: Mood = .idle
    var size: CGFloat = 200
    /// Off for small, static avatars in lists.
    var animate = true

    var body: some View {
        Group {
            if animate {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { tl in
                    canvas(t: tl.date.timeIntervalSinceReferenceDate)
                }
            } else {
                canvas(t: 1.0)
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel(Text(verbatim: companion.name))
        .accessibilityValue(Text(mood.caption))
    }

    private func canvas(t: Double) -> some View {
        let a = companion.colorA
        let b = companion.colorB
        let mood = self.mood
        let animate = self.animate
        return Canvas { ctx, sz in
            AvatarPainter(t: t, mood: mood, a: a, b: b, animate: animate).draw(&ctx, sz)
        }
    }
}

/// All the drawing, split into small steps with explicit types (Xcode's
/// type checker gives up on long SwiftUI math expressions).
private struct AvatarPainter {
    let t: Double
    let mood: Mood
    let a: Color
    let b: Color
    let animate: Bool

    func draw(_ ctx: inout GraphicsContext, _ sz: CGSize) {
        let side: CGFloat = min(sz.width, sz.height)
        let bob: CGFloat = animate ? CGFloat(sin(t * 1.6)) * side * 0.018 : 0
        let breathe: CGFloat = animate ? 1 + CGFloat(sin(t * 1.1)) * 0.012 : 1
        let pulse: CGFloat = mood == .thinking ? 1 + CGFloat(sin(t * 5)) * 0.02 : 1
        let bodySide: CGFloat = side * 0.72 * breathe * pulse
        let center = CGPoint(x: sz.width / 2, y: sz.height / 2 + bob)
        let rect = CGRect(x: center.x - bodySide / 2, y: center.y - bodySide / 2, width: bodySide, height: bodySide)
        let wobble: Double = mood == .talking ? 1.6 : (mood == .thinking ? 1.2 : 1.0)
        let blob = MorphBlob(phase: animate ? t : 0, wobble: wobble).path(in: rect)

        // Glow behind the body.
        let glowOpacity: Double = mood == .thinking ? 0.5 + 0.2 * sin(t * 4) : 0.38
        ctx.drawLayer { layer in
            layer.addFilter(.blur(radius: side * 0.09))
            layer.opacity = glowOpacity
            layer.fill(blob, with: .linearGradient(Gradient(colors: [a, b]),
                                                   startPoint: CGPoint(x: rect.minX, y: rect.minY),
                                                   endPoint: CGPoint(x: rect.maxX, y: rect.maxY)))
        }

        // Body.
        ctx.fill(blob, with: .linearGradient(Gradient(colors: [a, b]),
                                             startPoint: CGPoint(x: rect.minX, y: rect.minY),
                                             endPoint: CGPoint(x: rect.maxX, y: rect.maxY)))

        // Soft light on the upper left.
        ctx.drawLayer { layer in
            layer.clip(to: blob)
            layer.addFilter(.blur(radius: side * 0.05))
            let hl = CGRect(x: rect.minX + bodySide * 0.12, y: rect.minY + bodySide * 0.06,
                            width: bodySide * 0.5, height: bodySide * 0.34)
            layer.fill(Path(ellipseIn: hl), with: .color(.white.opacity(0.28)))
        }

        // Thinking: a ring that spins around the body.
        if mood == .thinking {
            let ringRect = rect.insetBy(dx: -side * 0.05, dy: -side * 0.05)
            let ring = Path(ellipseIn: ringRect)
            let shading = GraphicsContext.Shading.conicGradient(
                Gradient(colors: [a.opacity(0), b, a, a.opacity(0)]),
                center: center, angle: .radians(t * 2.4))
            ctx.stroke(ring, with: shading, style: StrokeStyle(lineWidth: side * 0.018, lineCap: .round))
        }

        drawFace(&ctx, center: center, s: bodySide)
    }

    private func drawFace(_ ctx: inout GraphicsContext, center: CGPoint, s: CGFloat) {
        let white = Color.white.opacity(0.96)
        // Where the eyes look.
        var lookX: CGFloat = 0
        var lookY: CGFloat = 0
        if animate {
            switch mood {
            case .idle, .happy: lookX = CGFloat(sin(t * 0.45)) * s * 0.035
            case .listening: lookY = s * 0.04
            case .thinking: lookX = s * 0.05; lookY = -s * 0.05
            default: break
            }
        }
        let eyeY: CGFloat = center.y - s * 0.06 + lookY
        let gap: CGFloat = s * 0.17
        let eyeW: CGFloat = s * 0.1
        let eyeH: CGFloat = s * 0.16
        let cycle: Double = t.truncatingRemainder(dividingBy: 4.3)
        let blinking: Bool = animate && cycle < 0.13 && mood != .happy && mood != .sleepy

        for side in [-1.0, 1.0] {
            let x: CGFloat = center.x + CGFloat(side) * gap + lookX
            switch mood {
            case .happy:
                // ^ ^
                var p = Path()
                p.move(to: CGPoint(x: x - eyeW * 0.7, y: eyeY + eyeH * 0.12))
                p.addQuadCurve(to: CGPoint(x: x + eyeW * 0.7, y: eyeY + eyeH * 0.12),
                               control: CGPoint(x: x, y: eyeY - eyeH * 0.55))
                ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: eyeW * 0.42, lineCap: .round))
            case .sleepy:
                var p = Path()
                p.move(to: CGPoint(x: x - eyeW * 0.65, y: eyeY))
                p.addQuadCurve(to: CGPoint(x: x + eyeW * 0.65, y: eyeY),
                               control: CGPoint(x: x, y: eyeY + eyeH * 0.35))
                ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: eyeW * 0.36, lineCap: .round))
            default:
                let h: CGFloat = blinking ? eyeH * 0.12 : eyeH
                let r = CGRect(x: x - eyeW / 2, y: eyeY - h / 2, width: eyeW, height: h)
                ctx.fill(Path(roundedRect: r, cornerRadius: eyeW / 2), with: .color(white))
            }
        }

        // Cheeks when happy or talking.
        if mood == .happy || mood == .talking {
            for side in [-1.0, 1.0] {
                let cx: CGFloat = center.x + CGFloat(side) * gap * 1.45
                let r = CGRect(x: cx - s * 0.055, y: eyeY + eyeH * 0.55, width: s * 0.11, height: s * 0.06)
                ctx.fill(Path(ellipseIn: r), with: .color(Color(hex: 0xff7ab6).opacity(0.38)))
            }
        }

        // Mouth.
        let mouthY: CGFloat = center.y + s * 0.13 + lookY * 0.5
        let mx: CGFloat = center.x + lookX * 0.6
        switch mood {
        case .talking:
            let open: CGFloat = s * (0.025 + 0.045 * CGFloat(abs(sin(t * 13))))
            let r = CGRect(x: mx - s * 0.06, y: mouthY - open / 2, width: s * 0.12, height: open)
            ctx.fill(Path(ellipseIn: r), with: .color(white))
        case .thinking:
            let r = CGRect(x: mx + s * 0.02, y: mouthY - s * 0.02, width: s * 0.05, height: s * 0.04)
            ctx.fill(Path(ellipseIn: r), with: .color(white))
        case .sleepy, .listening:
            var p = Path()
            p.move(to: CGPoint(x: mx - s * 0.04, y: mouthY))
            p.addLine(to: CGPoint(x: mx + s * 0.04, y: mouthY))
            ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: s * 0.024, lineCap: .round))
        default:
            let w: CGFloat = mood == .happy ? s * 0.11 : s * 0.075
            var p = Path()
            p.move(to: CGPoint(x: mx - w, y: mouthY - s * 0.01))
            p.addQuadCurve(to: CGPoint(x: mx + w, y: mouthY - s * 0.01),
                           control: CGPoint(x: mx, y: mouthY + (mood == .happy ? s * 0.09 : s * 0.05)))
            ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: s * 0.026, lineCap: .round))
        }
    }
}

/// A round blob whose edge ripples slowly.
struct MorphBlob: Shape {
    var phase: Double
    var wobble: Double = 1

    func path(in rect: CGRect) -> Path {
        let cx: Double = Double(rect.midX)
        let cy: Double = Double(rect.midY)
        let base: Double = Double(min(rect.width, rect.height)) / 2
        let n = 48
        var pts: [CGPoint] = []
        pts.reserveCapacity(n)
        for i in 0..<n {
            let ang: Double = Double(i) / Double(n) * 2 * Double.pi
            let w1: Double = sin(3 * ang + phase * 1.1) * 0.035
            let w2: Double = sin(5 * ang - phase * 0.7) * 0.02
            let r: Double = base * (1 + (w1 + w2) * wobble)
            pts.append(CGPoint(x: cx + cos(ang) * r, y: cy + sin(ang) * r))
        }
        func mid(_ p: CGPoint, _ q: CGPoint) -> CGPoint { CGPoint(x: (p.x + q.x) / 2, y: (p.y + q.y) / 2) }
        var path = Path()
        path.move(to: mid(pts[n - 1], pts[0]))
        for i in 0..<n {
            path.addQuadCurve(to: mid(pts[i], pts[(i + 1) % n]), control: pts[i])
        }
        path.closeSubpath()
        return path
    }
}
