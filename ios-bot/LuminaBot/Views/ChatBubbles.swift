import SwiftUI
import UIKit

extension Theme {
    /// A companion's bubble: the theme's neutral grey, as in every Lumina app
    /// (DESIGN.md, "One look"). In a group it gets a faint wash of the
    /// companion's own colour, so each one is easy to tell apart.
    static func companionBubble(_ c: Companion, inGroup: Bool) -> Color {
        guard inGroup else { return surface }
        let a = Companion.colors[abs(c.color) % Companion.colors.count].a
        return Color(hex: mix(a, palette.bubble, isDark ? 0.16 : 0.10))
    }
}

/// Swipe a message to the left to reply to it, like Reply in the hold menu.
/// The row follows your finger, a reply arrow fades in on the right, and the
/// phone taps once when you've pulled far enough. Let go past that point and
/// the message is quoted above the composer.
struct SwipeToReply: ViewModifier {
    var enabled: Bool
    /// Pull to the right (a companion's bubble, on the left of the screen)
    /// or to the left (your own bubble, on the right).
    var toRight = false
    /// Screenshot mode: start pulled past the point where it replies.
    var demo = false
    var onReply: () -> Void

    @State private var dx: CGFloat = 0
    @State private var armed = false
    private let trigger: CGFloat = 60

    private var sign: CGFloat { toRight ? 1 : -1 }

    func body(content: Content) -> some View {
        content
            .offset(x: dx)
            .overlay(alignment: toRight ? .leading : .trailing) {
                if dx * sign > 2 {
                    let shown = min(1, dx * sign / trigger)
                    Image(systemName: "arrowshape.turn.up.left.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(armed ? Theme.onText : Theme.textSecondary)
                        .frame(width: 32, height: 32)
                        .background(Circle().fill(armed ? Theme.accent : Theme.elevated))
                        .scaleEffect(0.6 + 0.4 * shown)
                        .opacity(shown)
                        .padding(toRight ? .leading : .trailing, 12)
                        .accessibilityHidden(true)
                }
            }
            // Alongside the scroll view and the hold gesture, never instead
            // of them. Measured on the screen, not on the bubble: the bubble
            // moves with the finger, so its own coordinates would too.
            .simultaneousGesture(
                DragGesture(minimumDistance: 12, coordinateSpace: .global)
                    .onChanged { v in
                        let h = v.translation.width * sign
                        // Only a sideways pull the right way; up and down is scrolling.
                        guard dx != 0 || (h > 0 && abs(h) > abs(v.translation.height) * 1.2) else { return }
                        let pulled = max(0, h)
                        dx = sign * (pulled <= trigger ? pulled : trigger + (pulled - trigger) * 0.25)
                        let now = pulled >= trigger
                        if now != armed {
                            armed = now
                            if now { Feedback.tap() }
                        }
                    }
                    .onEnded { _ in
                        if armed { onReply() }
                        armed = false
                        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) { dx = 0 }
                    },
                including: enabled ? .all : .subviews
            )
            .accessibilityAction(named: Text("Reply")) { if enabled { onReply() } }
            .onAppear { if demo { dx = sign * trigger; armed = true } }
    }
}
