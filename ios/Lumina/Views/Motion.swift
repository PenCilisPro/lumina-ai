import SwiftUI

// Small interface animations: the sliding highlight on filter chips, the
// gooey + menu reveal, and icon swaps (send ↔ stop, copy → tick).
// Every one falls back to a plain fade with Reduce Motion on.

enum Motion {
    /// The sliding chip highlight.
    static let slide = Animation.spring(duration: 0.32, bounce: 0.2)
    /// The + menu's blob: a touch of bounce so it reads as liquid, settled in ~0.34 s.
    static let goo = Animation.spring(duration: 0.34, bounce: 0.22)
    /// Icon swaps.
    static let swap = Animation.spring(duration: 0.3, bounce: 0.3)
    /// What all of them become with Reduce Motion on.
    static let fade = Animation.easeOut(duration: 0.16)

    static func pick(_ animation: Animation, reduceMotion: Bool) -> Animation {
        reduceMotion ? fade : animation
    }
}

// MARK: - Icon swap

/// The outgoing icon shrinks and blurs away while the new one grows in.
private struct IconSwapEffect: ViewModifier {
    let active: Bool
    func body(content: Content) -> some View {
        content
            .scaleEffect(active ? 0.4 : 1)
            .blur(radius: active ? 3 : 0)
            .opacity(active ? 0 : 1)
    }
}

extension AnyTransition {
    /// For an icon that is replaced by another in the same spot.
    static func iconSwap(reduceMotion: Bool) -> AnyTransition {
        reduceMotion ? .opacity : .modifier(active: IconSwapEffect(active: true), identity: IconSwapEffect(active: false))
    }
}

// MARK: - Gooey reveal

/// A liquid blob that pulls out of a round button and stretches into the
/// menu above it (and sinks back in on close). It is drawn in the button's
/// own colour, so the button looks like it melts into the menu; the real
/// glass menu fades in on top as the blob settles, and the blob fades out.
///
/// Laid out in the coordinates of the bar that holds the button: put it in
/// `.overlay(alignment: .topLeading)` of that bar. The menu sits `gap`
/// points above the bar's top edge, left-aligned with it.
struct GooeyReveal: View, Animatable {
    /// 0 closed … 1 open (springs may overshoot a little).
    var progress: Double
    /// The bar's height (the button sits at its bottom-left corner).
    let barHeight: CGFloat
    /// Centre of the button, from the bar's bottom-left corner.
    let buttonInset: CGFloat
    let buttonRadius: CGFloat
    let menuSize: CGSize
    let menuRadius: CGFloat
    let gap: CGFloat
    let color: Color

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    /// Room around the drawing for the blur to spread into.
    private let pad: CGFloat = 24

    var body: some View {
        let p = min(max(progress, 0), 1.1)
        // The blob shows while it moves; the real menu takes over near the end.
        let fade = progress >= 0.999 ? 0 : 1 - smooth((p - 0.55) / 0.4)
        Canvas(rendersAsynchronously: false) { ctx, _ in
            let menuTop = pad
            let barTop = pad + menuSize.height + gap
            let button = CGPoint(x: pad + buttonInset, y: barTop + barHeight - buttonInset)

            // The menu's edges travel from the button's box to their place;
            // the bottom edge lags, so the blob stretches and then lets go.
            // It never spreads over the bar itself: only a stem the width of
            // the button reaches down into it.
            let lead = pow(p, 0.85)
            let lag = pow(max(p, 0), 1.7)
            let top = lerp(button.y - buttonRadius, menuTop, lead)
            let left = lerp(button.x - buttonRadius, pad, lead)
            let width = lerp(buttonRadius * 2, menuSize.width, lead)
            let bottom = min(lerp(button.y + buttonRadius, menuTop + menuSize.height, lag), barTop - 2)
            let body = CGRect(x: left, y: top, width: width, height: max(bottom - top, 1))
            let corner = min(lerp(buttonRadius, menuRadius, lead), body.height / 2, body.width / 2)
            // The stem narrows as the menu pulls away, so the neck pinches off.
            let stemWidth = buttonRadius * 2 * (1 - 0.55 * min(p, 1))
            let stem = CGRect(x: button.x - stemWidth / 2, y: min(top + corner, button.y),
                              width: stemWidth, height: max(button.y - min(top + corner, button.y), 0))

            ctx.drawLayer { layer in
                layer.addFilter(.alphaThreshold(min: 0.5, color: color))
                layer.addFilter(.blur(radius: 8))
                // The anchor: the button, shrinking as the blob pulls away.
                let r = buttonRadius * (1 - 0.3 * min(p, 1))
                layer.fill(Path(ellipseIn: CGRect(x: button.x - r, y: button.y - r, width: r * 2, height: r * 2)),
                           with: .color(.black))
                if p < 0.92 {
                    layer.fill(Path(roundedRect: stem, cornerRadius: stemWidth / 2, style: .continuous),
                               with: .color(.black))
                }
                if body.height > 2 {
                    layer.fill(Path(roundedRect: body, cornerRadius: max(corner, 0), style: .continuous),
                               with: .color(.black))
                }
            }
            // Leave the real button (and its + icon) and the rest of the bar showing.
            ctx.blendMode = .clear
            ctx.fill(Path(ellipseIn: CGRect(x: button.x - buttonRadius, y: button.y - buttonRadius,
                                            width: buttonRadius * 2, height: buttonRadius * 2)),
                     with: .color(.black))
            ctx.fill(Path(CGRect(x: button.x + buttonRadius, y: barTop, width: menuSize.width + pad, height: barHeight + pad)),
                     with: .color(.black))
        }
        .frame(width: menuSize.width + pad * 2, height: menuSize.height + gap + barHeight + pad * 2)
        .offset(x: -pad, y: -(menuSize.height + gap) - pad)
        .opacity(progress <= 0.001 ? 0 : fade)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func lerp(_ a: CGFloat, _ b: CGFloat, _ t: Double) -> CGFloat { a + (b - a) * CGFloat(t) }
    private func smooth(_ x: Double) -> Double {
        let t = min(max(x, 0), 1)
        return t * t * (3 - 2 * t)
    }
}

// MARK: - Measuring

extension View {
    /// Calls back with this view's size whenever it changes.
    func readSize(_ onChange: @escaping (CGSize) -> Void) -> some View {
        background {
            GeometryReader { g in
                Color.clear
                    .onAppear { onChange(g.size) }
                    .onChange(of: g.size) { _, s in onChange(s) }
            }
        }
    }
}

/// Haptics that follow Settings › General › Haptics.
private struct Haptic<T: Equatable>: ViewModifier {
    let feedback: SensoryFeedback
    let trigger: T
    let condition: (T, T) -> Bool

    func body(content: Content) -> some View {
        let on = AppSettings.shared.haptics
        content.sensoryFeedback(feedback, trigger: trigger) { old, new in on && condition(old, new) }
    }
}

extension View {
    /// `sensoryFeedback`, but silent when Haptics is off in Settings.
    func haptic<T: Equatable>(_ feedback: SensoryFeedback, trigger: T,
                              condition: @escaping (T, T) -> Bool = { _, _ in true }) -> some View {
        modifier(Haptic(feedback: feedback, trigger: trigger, condition: condition))
    }
}
