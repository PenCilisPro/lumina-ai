import SwiftUI

// Shared by the app and the widget extension (Dynamic Island, Lock Screen),
// so the companion looks the same everywhere.

/// What the avatar's face shows.
enum Mood: String {
    case idle, listening, thinking, talking, happy, sleepy

    var caption: String {
        switch self {
        case .idle: return String(localized: "Here with you")
        case .listening: return String(localized: "Listening…")
        case .thinking: return String(localized: "Thinking…")
        case .talking: return String(localized: "Talking…")
        case .happy: return String(localized: "Done!")
        case .sleepy: return String(localized: "Up late with you")
        }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xff) / 255,
                  green: Double((hex >> 8) & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255)
    }
}

/// The companion drawn once, without animation: for the Dynamic Island and
/// the Lock Screen, which can't run the app's animated avatar.
struct MascotView: View {
    let colorA: UInt32
    let colorB: UInt32
    var face: Int = 0
    var mood: Mood = .idle

    var body: some View {
        let a = Color(hex: colorA)
        let b = Color(hex: colorB)
        let mood = self.mood
        let style = FaceStyle.at(face)
        Canvas { ctx, sz in
            AvatarPainter(t: 1.0, mood: mood, a: a, b: b, animate: false, face: style).draw(&ctx, sz)
        }
    }
}

/// All the drawing, split into small steps with explicit types (Xcode's
/// type checker gives up on long SwiftUI math expressions).
struct AvatarPainter {
    let t: Double
    let mood: Mood
    let a: Color
    let b: Color
    let animate: Bool
    var face: FaceStyle = FaceStyle.at(0)
    /// Lumi's moon on a light screen: no dark disc, and a black face (and
    /// stars in the companion's colour) so it reads on white.
    var onLight = false

    /// The face's colour: white, or black for the moon on a light screen.
    private var faceInk: Color { onLight && face.moon ? .black : .white }

    func draw(_ ctx: inout GraphicsContext, _ sz: CGSize) {
        let side: CGFloat = min(sz.width, sz.height)
        let bob: CGFloat = animate ? CGFloat(sin(t * 1.6)) * side * 0.018 : 0
        let breathe: CGFloat = animate ? 1 + CGFloat(sin(t * 1.1)) * 0.012 : 1
        let pulse: CGFloat = mood == .thinking ? 1 + CGFloat(sin(t * 5)) * 0.02 : 1
        let bodySide: CGFloat = side * 0.72 * breathe * pulse
        let center = CGPoint(x: sz.width / 2, y: sz.height / 2 + bob)
        let rect = CGRect(x: center.x - bodySide / 2, y: center.y - bodySide / 2, width: bodySide, height: bodySide)
        let wobble: Double = mood == .talking ? 1.6 : (mood == .thinking ? 1.2 : 1.0)
        if face.moon {
            drawMoon(&ctx, rect: rect, center: center, side: side, bodySide: bodySide)
            return
        }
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

    /// Lumi's body, as in the app icon: a glossy crescent in the companion's
    /// colours, opening to the upper right, with the face in its hollow.
    /// Nothing is drawn behind the face: it's white on dark screens and black
    /// on light ones (onLight). It sways a little, and two small
    /// stars twinkle off its tips.
    private func drawMoon(_ ctx: inout GraphicsContext, rect: CGRect, center: CGPoint, side: CGFloat, bodySide: CGFloat) {
        let r: CGFloat = bodySide / 2
        let sway: Double = animate ? sin(t * 0.8) * 0.05 : 0
        let turn = CGAffineTransform(translationX: -center.x, y: -center.y)
            .concatenating(CGAffineTransform(rotationAngle: CGFloat(sway)))
            .concatenating(CGAffineTransform(translationX: center.x, y: center.y))
        let moon = MoonShape.path(in: rect, center: center, r: r).applying(turn)
        let start = CGPoint(x: rect.minX, y: rect.minY)
        let end = CGPoint(x: rect.maxX, y: rect.maxY)

        // Glow in the companion's colours.
        let glowOpacity: Double = mood == .thinking ? 0.65 + 0.2 * sin(t * 4) : 0.55
        ctx.drawLayer { layer in
            layer.addFilter(.blur(radius: side * 0.08))
            layer.opacity = glowOpacity
            layer.fill(moon, with: .linearGradient(Gradient(colors: [a, b]), startPoint: start, endPoint: end))
        }
        // No disc behind the face: just the crescent and the face, which is
        // white on dark screens and black on light ones (faceInk).
        // The lit crescent: gradient, a soft inner light and a glossy streak.
        ctx.fill(moon, with: .linearGradient(Gradient(colors: [a, b]), startPoint: start, endPoint: end))
        ctx.drawLayer { layer in
            layer.clip(to: moon)
            layer.opacity = 0.35
            layer.fill(moon, with: .radialGradient(Gradient(colors: [.white, .white.opacity(0)]),
                                                   center: CGPoint(x: rect.minX + bodySide * 0.25, y: rect.minY + bodySide * 0.3),
                                                   startRadius: 0, endRadius: bodySide * 0.7))
        }
        ctx.drawLayer { layer in
            layer.clip(to: moon)
            layer.addFilter(.blur(radius: side * 0.012))
            var streak = Path()
            streak.addArc(center: center, radius: r * 0.8, startAngle: .degrees(200), endAngle: .degrees(250), clockwise: false)
            layer.stroke(streak.applying(turn), with: .color(.white.opacity(0.55)),
                         style: StrokeStyle(lineWidth: r * 0.09, lineCap: .round))
        }

        if mood == .thinking {
            let ringRect = rect.insetBy(dx: -side * 0.05, dy: -side * 0.05)
            let shading = GraphicsContext.Shading.conicGradient(
                Gradient(colors: [a.opacity(0), b, a, a.opacity(0)]),
                center: center, angle: .radians(t * 2.4))
            ctx.stroke(Path(ellipseIn: ringRect), with: shading, style: StrokeStyle(lineWidth: side * 0.018, lineCap: .round))
        }

        // Two small stars off the crescent's tips.
        let stars: [(CGFloat, CGFloat, CGFloat, Double)] = [(0.5, -0.42, 0.05, 0.0), (0.62, -0.2, 0.035, 1.9)]
        for (dx, dy, k, phase) in stars {
            let tw: Double = animate ? 0.55 + 0.45 * sin(t * 2.2 + phase) : 0.9
            let c = CGPoint(x: center.x + dx * bodySide, y: center.y + dy * bodySide)
            let sr: CGFloat = bodySide * k * CGFloat(0.8 + 0.2 * tw)
            let q: CGFloat = sr * 0.28
            var p = Path()
            p.move(to: CGPoint(x: c.x, y: c.y - sr))
            p.addQuadCurve(to: CGPoint(x: c.x + sr, y: c.y), control: CGPoint(x: c.x + q, y: c.y - q))
            p.addQuadCurve(to: CGPoint(x: c.x, y: c.y + sr), control: CGPoint(x: c.x + q, y: c.y + q))
            p.addQuadCurve(to: CGPoint(x: c.x - sr, y: c.y), control: CGPoint(x: c.x - q, y: c.y + q))
            p.addQuadCurve(to: CGPoint(x: c.x, y: c.y - sr), control: CGPoint(x: c.x - q, y: c.y - q))
            ctx.fill(p, with: .color((onLight ? b : Color.white).opacity(0.85 * tw)))
        }

        // The face sits in the hollow, where the icon has it.
        let faceCenter = CGPoint(x: center.x + r * 0.24, y: center.y + r * 0.08).applying(turn)
        drawFace(&ctx, center: faceCenter, s: bodySide * 0.8)
    }

    private func drawFace(_ ctx: inout GraphicsContext, center: CGPoint, s: CGFloat) {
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

        switch face.eyes {
        case .shades:
            drawShades(&ctx, center: CGPoint(x: center.x + lookX, y: eyeY), gap: gap, eyeW: eyeW, eyeH: eyeH)
        case .cyclops:
            drawEye(&ctx, kind: .cyclops, at: CGPoint(x: center.x + lookX, y: eyeY), w: eyeW, h: eyeH,
                    side: 1, blinking: blinking, look: CGPoint(x: lookX, y: lookY))
        default:
            for side in [-1.0, 1.0] {
                let x: CGFloat = center.x + CGFloat(side) * gap + lookX
                let kind: FaceStyle.Eyes = (face.eyes == .wink && side > 0) ? .arc : face.eyes
                drawEye(&ctx, kind: kind, at: CGPoint(x: x, y: eyeY), w: eyeW, h: eyeH,
                        side: CGFloat(side), blinking: blinking, look: CGPoint(x: lookX, y: lookY))
            }
        }

        if face.brows && face.eyes != .shades {
            let lift: CGFloat = (mood == .thinking || mood == .listening) ? s * 0.025 : (mood == .happy ? s * 0.015 : 0)
            let by: CGFloat = eyeY - eyeH * 0.85 - lift
            let sides: [Double] = face.eyes == .cyclops ? [0] : [-1, 1]
            for side in sides {
                let x: CGFloat = center.x + CGFloat(side) * gap + lookX
                var p = Path()
                p.move(to: CGPoint(x: x - eyeW * 0.7, y: by + CGFloat(side) * s * 0.008))
                p.addLine(to: CGPoint(x: x + eyeW * 0.7, y: by - CGFloat(side) * s * 0.008))
                ctx.stroke(p, with: .color(faceInk.opacity(0.9)), style: StrokeStyle(lineWidth: s * 0.022, lineCap: .round))
            }
        }

        // Cheeks when happy or talking, or always for faces that blush.
        if face.blush || mood == .happy || mood == .talking {
            for side in [-1.0, 1.0] {
                let cx: CGFloat = center.x + CGFloat(side) * gap * 1.45
                let r = CGRect(x: cx - s * 0.055, y: eyeY + eyeH * 0.55, width: s * 0.11, height: s * 0.06)
                ctx.fill(Path(ellipseIn: r), with: .color(Color(hex: 0xff7ab6).opacity(0.38)))
            }
        }
        if face.freckles {
            for side in [-1.0, 1.0] {
                let cx: CGFloat = center.x + CGFloat(side) * gap * 1.35
                let cy: CGFloat = eyeY + eyeH * 0.75
                for (dx, dy) in [(-0.03, 0.0), (0.0, 0.022), (0.03, 0.0)] as [(CGFloat, CGFloat)] {
                    let d: CGFloat = s * 0.018
                    let r = CGRect(x: cx + dx * s - d / 2, y: cy + dy * s - d / 2, width: d, height: d)
                    ctx.fill(Path(ellipseIn: r), with: .color(.black.opacity(0.22)))
                }
            }
        }

        drawMouth(&ctx, mx: center.x + lookX * 0.6, y: center.y + s * 0.13 + lookY * 0.5, s: s)
    }

    private func drawEye(_ ctx: inout GraphicsContext, kind: FaceStyle.Eyes, at c: CGPoint, w eyeW: CGFloat,
                         h eyeH: CGFloat, side: CGFloat, blinking: Bool, look: CGPoint) {
        let white = faceInk.opacity(0.96)
        let ink = Color.black.opacity(0.75)
        var shape: FaceStyle.Eyes = kind
        if mood == .sleepy { shape = .closed }
        if mood == .happy, FaceStyle.Eyes.smileWhenHappy.contains(kind) { shape = .arc }
        let squash: CGFloat = blinking && FaceStyle.Eyes.blinks.contains(shape) ? 0.12 : 1
        let x: CGFloat = c.x
        let y: CGFloat = c.y

        switch shape {
        case .arc:
            var p = Path()
            p.move(to: CGPoint(x: x - eyeW * 0.7, y: y + eyeH * 0.12))
            p.addQuadCurve(to: CGPoint(x: x + eyeW * 0.7, y: y + eyeH * 0.12),
                           control: CGPoint(x: x, y: y - eyeH * 0.55))
            ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: eyeW * 0.42, lineCap: .round))
        case .closed:
            var p = Path()
            p.move(to: CGPoint(x: x - eyeW * 0.65, y: y))
            p.addQuadCurve(to: CGPoint(x: x + eyeW * 0.65, y: y),
                           control: CGPoint(x: x, y: y + eyeH * 0.35))
            ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: eyeW * 0.36, lineCap: .round))
        case .line:
            var p = Path()
            p.move(to: CGPoint(x: x - eyeW * 0.65, y: y))
            p.addLine(to: CGPoint(x: x + eyeW * 0.65, y: y))
            ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: eyeW * 0.4, lineCap: .round))
        case .dot, .tiny:
            let d: CGFloat = eyeW * (shape == .tiny ? 0.72 : 1.1)
            let h: CGFloat = d * squash
            ctx.fill(Path(ellipseIn: CGRect(x: x - d / 2, y: y - h / 2, width: d, height: h)), with: .color(white))
        case .round, .cyclops:
            let d: CGFloat = eyeW * (shape == .cyclops ? 2.6 : 1.75)
            let h: CGFloat = d * squash
            ctx.fill(Path(ellipseIn: CGRect(x: x - d / 2, y: y - h / 2, width: d, height: h)), with: .color(white))
            if squash == 1 {
                let pd: CGFloat = d * 0.45
                let px: CGFloat = x + look.x * 0.6
                let py: CGFloat = y + look.y * 0.6
                ctx.fill(Path(ellipseIn: CGRect(x: px - pd / 2, y: py - pd / 2, width: pd, height: pd)), with: .color(ink))
                let sd: CGFloat = pd * 0.35
                ctx.fill(Path(ellipseIn: CGRect(x: px - pd * 0.05, y: py - pd * 0.38, width: sd, height: sd)),
                         with: .color(.white.opacity(0.9)))
            }
        case .oval:
            let w: CGFloat = eyeW * 1.75
            let h: CGFloat = eyeH * 0.72 * squash
            ctx.fill(Path(ellipseIn: CGRect(x: x - w / 2, y: y - h / 2, width: w, height: h)), with: .color(white))
        case .square:
            let sq: CGFloat = eyeW * 1.3
            let h: CGFloat = sq * squash
            ctx.fill(Path(roundedRect: CGRect(x: x - sq / 2, y: y - h / 2, width: sq, height: h),
                          cornerRadius: min(sq, h) * 0.3), with: .color(white))
        case .star:
            let r: CGFloat = eyeW * 0.95
            let k: CGFloat = r * 0.32
            var p = Path()
            p.move(to: CGPoint(x: x, y: y - r))
            p.addLine(to: CGPoint(x: x + k, y: y - k))
            p.addLine(to: CGPoint(x: x + r, y: y))
            p.addLine(to: CGPoint(x: x + k, y: y + k))
            p.addLine(to: CGPoint(x: x, y: y + r))
            p.addLine(to: CGPoint(x: x - k, y: y + k))
            p.addLine(to: CGPoint(x: x - r, y: y))
            p.addLine(to: CGPoint(x: x - k, y: y - k))
            p.closeSubpath()
            ctx.fill(p, with: .color(white))
        case .heart:
            let w: CGFloat = eyeW * 1.6
            let r: CGFloat = w * 0.27
            ctx.fill(Path(ellipseIn: CGRect(x: x - w * 0.5, y: y - w * 0.38, width: r * 2, height: r * 2)), with: .color(white))
            ctx.fill(Path(ellipseIn: CGRect(x: x + w * 0.5 - r * 2, y: y - w * 0.38, width: r * 2, height: r * 2)), with: .color(white))
            var p = Path()
            p.move(to: CGPoint(x: x - w * 0.49, y: y - w * 0.16))
            p.addLine(to: CGPoint(x: x + w * 0.49, y: y - w * 0.16))
            p.addLine(to: CGPoint(x: x, y: y + w * 0.42))
            p.closeSubpath()
            ctx.fill(p, with: .color(white))
        case .lash, .pill, .wink, .shades:
            let h: CGFloat = eyeH * squash
            let r = CGRect(x: x - eyeW / 2, y: y - h / 2, width: eyeW, height: h)
            ctx.fill(Path(roundedRect: r, cornerRadius: eyeW / 2), with: .color(white))
            if shape == .lash && squash == 1 {
                var p = Path()
                p.move(to: CGPoint(x: x + side * eyeW * 0.35, y: y - eyeH * 0.38))
                p.addLine(to: CGPoint(x: x + side * eyeW * 1.0, y: y - eyeH * 0.62))
                ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: eyeW * 0.26, lineCap: .round))
            }
        }
    }

    private func drawShades(_ ctx: inout GraphicsContext, center c: CGPoint, gap: CGFloat, eyeW: CGFloat, eyeH: CGFloat) {
        let lift: CGFloat = mood == .happy ? eyeH * 0.12 : 0
        let w: CGFloat = gap * 2 + eyeW * 2.6
        let h: CGFloat = eyeH * (mood == .sleepy ? 0.7 : 0.95)
        let r = CGRect(x: c.x - w / 2, y: c.y - h / 2 - lift, width: w, height: h)
        ctx.fill(Path(roundedRect: r, cornerRadius: h * 0.45), with: .color(.black.opacity(0.78)))
        var shine = Path()
        shine.move(to: CGPoint(x: r.minX + w * 0.16, y: r.minY + h * 0.68))
        shine.addLine(to: CGPoint(x: r.minX + w * 0.3, y: r.minY + h * 0.3))
        ctx.stroke(shine, with: .color(.white.opacity(0.55)), style: StrokeStyle(lineWidth: h * 0.13, lineCap: .round))
    }

    private func drawMouth(_ ctx: inout GraphicsContext, mx: CGFloat, y mouthY: CGFloat, s: CGFloat) {
        let white = faceInk.opacity(0.96)
        switch mood {
        case .talking:
            let open: CGFloat = s * (0.025 + 0.045 * CGFloat(abs(sin(t * 13))))
            let r = CGRect(x: mx - s * 0.06, y: mouthY - open / 2, width: s * 0.12, height: open)
            ctx.fill(Path(ellipseIn: r), with: .color(white))
            return
        case .thinking:
            let r = CGRect(x: mx + s * 0.02, y: mouthY - s * 0.02, width: s * 0.05, height: s * 0.04)
            ctx.fill(Path(ellipseIn: r), with: .color(white))
            return
        case .sleepy, .listening:
            var p = Path()
            p.move(to: CGPoint(x: mx - s * 0.04, y: mouthY))
            p.addLine(to: CGPoint(x: mx + s * 0.04, y: mouthY))
            ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: s * 0.024, lineCap: .round))
            return
        default:
            break
        }
        let happy: Bool = mood == .happy
        var kind: FaceStyle.Mouth = face.mouth
        if happy && (kind == .flat || kind == .oh) { kind = .smile }

        switch kind {
        case .grin:
            let w: CGFloat = happy ? s * 0.13 : s * 0.11
            var p = Path()
            p.move(to: CGPoint(x: mx - w, y: mouthY - s * 0.015))
            p.addLine(to: CGPoint(x: mx + w, y: mouthY - s * 0.015))
            p.addQuadCurve(to: CGPoint(x: mx - w, y: mouthY - s * 0.015),
                           control: CGPoint(x: mx, y: mouthY + (happy ? s * 0.15 : s * 0.12)))
            p.closeSubpath()
            ctx.fill(p, with: .color(white))
        case .cat:
            let w: CGFloat = s * 0.055
            var p = Path()
            p.move(to: CGPoint(x: mx - w * 2, y: mouthY - s * 0.01))
            p.addQuadCurve(to: CGPoint(x: mx, y: mouthY - s * 0.01), control: CGPoint(x: mx - w, y: mouthY + s * 0.055))
            p.addQuadCurve(to: CGPoint(x: mx + w * 2, y: mouthY - s * 0.01), control: CGPoint(x: mx + w, y: mouthY + s * 0.055))
            ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: s * 0.024, lineCap: .round, lineJoin: .round))
        case .flat:
            var p = Path()
            p.move(to: CGPoint(x: mx - s * 0.055, y: mouthY + s * 0.01))
            p.addLine(to: CGPoint(x: mx + s * 0.055, y: mouthY + s * 0.01))
            ctx.stroke(p, with: .color(white), style: StrokeStyle(lineWidth: s * 0.026, lineCap: .round))
        case .oh:
            let r = CGRect(x: mx - s * 0.035, y: mouthY - s * 0.02, width: s * 0.07, height: s * 0.08)
            ctx.fill(Path(ellipseIn: r), with: .color(white))
        case .tongue:
            let tr = CGRect(x: mx - s * 0.03, y: mouthY + s * 0.005, width: s * 0.06, height: s * 0.06)
            ctx.fill(Path(ellipseIn: tr), with: .color(Color(hex: 0xff6b9d)))
            smile(&ctx, mx: mx, y: mouthY, s: s, w: happy ? s * 0.1 : s * 0.075, depth: happy ? s * 0.08 : s * 0.05)
        case .fang:
            smile(&ctx, mx: mx, y: mouthY, s: s, w: happy ? s * 0.1 : s * 0.075, depth: happy ? s * 0.09 : s * 0.05)
            var p = Path()
            let fx: CGFloat = mx + s * 0.035
            let fy: CGFloat = mouthY + (happy ? s * 0.025 : s * 0.012)
            p.move(to: CGPoint(x: fx - s * 0.017, y: fy))
            p.addLine(to: CGPoint(x: fx + s * 0.017, y: fy))
            p.addLine(to: CGPoint(x: fx, y: fy + s * 0.04))
            p.closeSubpath()
            ctx.fill(p, with: .color(white))
        case .small:
            smile(&ctx, mx: mx, y: mouthY, s: s, w: s * 0.045, depth: happy ? s * 0.05 : s * 0.035)
        case .smile:
            smile(&ctx, mx: mx, y: mouthY, s: s, w: happy ? s * 0.11 : s * 0.075, depth: happy ? s * 0.09 : s * 0.05)
        }
    }

    private func smile(_ ctx: inout GraphicsContext, mx: CGFloat, y mouthY: CGFloat, s: CGFloat, w: CGFloat, depth: CGFloat) {
        var p = Path()
        p.move(to: CGPoint(x: mx - w, y: mouthY - s * 0.01))
        p.addQuadCurve(to: CGPoint(x: mx + w, y: mouthY - s * 0.01), control: CGPoint(x: mx, y: mouthY + depth))
        ctx.stroke(p, with: .color(faceInk.opacity(0.96)), style: StrokeStyle(lineWidth: s * 0.026, lineCap: .round))
    }
}

/// A companion's face: an eye shape, a mouth shape and small extras, all
/// drawn over the same blob. Each still reacts to the mood (blinks, smiles
/// when happy, opens its mouth when talking).
struct FaceStyle {
    enum Eyes: Equatable {
        case pill, dot, tiny, round, oval, square, arc, line, wink, star, heart, lash, cyclops, shades
        case closed // sleepy, drawn by the painter only

        /// Eyes that turn into ^ ^ when happy.
        static let smileWhenHappy: [Eyes] = [.pill, .dot, .tiny, .round, .oval, .square, .line, .lash]
        static let blinks: [Eyes] = [.pill, .dot, .tiny, .round, .oval, .square, .lash, .cyclops]
    }
    enum Mouth: Equatable { case smile, grin, cat, fang, flat, oh, tongue, small }

    var name: String
    var eyes: Eyes
    var mouth: Mouth
    var blush = false
    var freckles = false
    var brows = false
    /// Lumi's crescent moon from the app icon in place of the blob.
    var moon = false

    /// Order is saved by index: add new faces at the end.
    static let all: [FaceStyle] = [
        FaceStyle(name: "Classic", eyes: .pill, mouth: .smile),
        FaceStyle(name: "Dots", eyes: .dot, mouth: .smile),
        FaceStyle(name: "Big eyes", eyes: .round, mouth: .smile),
        FaceStyle(name: "Cat", eyes: .pill, mouth: .cat),
        FaceStyle(name: "Joyful", eyes: .arc, mouth: .grin),
        FaceStyle(name: "Calm", eyes: .line, mouth: .small),
        FaceStyle(name: "Wink", eyes: .wink, mouth: .grin),
        FaceStyle(name: "Sparkle", eyes: .star, mouth: .smile),
        FaceStyle(name: "In love", eyes: .heart, mouth: .smile, blush: true),
        FaceStyle(name: "Boxy", eyes: .square, mouth: .flat),
        FaceStyle(name: "Wide", eyes: .oval, mouth: .grin),
        FaceStyle(name: "Fang", eyes: .dot, mouth: .fang),
        FaceStyle(name: "One eye", eyes: .cyclops, mouth: .smile),
        FaceStyle(name: "Lashes", eyes: .lash, mouth: .smile, blush: true),
        FaceStyle(name: "Surprised", eyes: .round, mouth: .oh),
        FaceStyle(name: "Cheeky", eyes: .pill, mouth: .tongue),
        FaceStyle(name: "Freckles", eyes: .dot, mouth: .smile, freckles: true),
        FaceStyle(name: "Serious", eyes: .pill, mouth: .flat, brows: true),
        FaceStyle(name: "Shades", eyes: .shades, mouth: .grin),
        FaceStyle(name: "Shy", eyes: .tiny, mouth: .small, blush: true),
        // 20: Lumi's own look (from the app icon). Others can pick it too.
        FaceStyle(name: "Moon", eyes: .pill, mouth: .smile, moon: true)
    ]

    /// Lumi's face, by index.
    static let moonIndex = 20

    static func at(_ i: Int?) -> FaceStyle { all[abs(i ?? 0) % all.count] }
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

/// The icon's crescent: a circle with a smaller circle taken out of its
/// upper right. The face goes in the hollow.
enum MoonShape {
    static func path(in rect: CGRect, center: CGPoint, r: CGFloat) -> Path {
        let outer = Path(ellipseIn: rect)
        let cr: CGFloat = r * 0.7
        let cc = CGPoint(x: center.x + r * 0.33, y: center.y - r * 0.14)
        let cut = Path(ellipseIn: CGRect(x: cc.x - cr, y: cc.y - cr, width: cr * 2, height: cr * 2))
        return outer.subtracting(cut)
    }
}
