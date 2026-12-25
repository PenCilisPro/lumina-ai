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
    /// On a picture that is night in every theme (the signed-out screen).
    var onNight = false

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
        let face = FaceStyle.at(companion.face)
        // Lumi's moon has no backdrop: its face is black on Light, white on dark themes.
        let onLight = !Theme.isDark && !onNight
        return Canvas { ctx, sz in
            AvatarPainter(t: t, mood: mood, a: a, b: b, animate: animate, face: face, onLight: onLight).draw(&ctx, sz)
        }
    }
}
