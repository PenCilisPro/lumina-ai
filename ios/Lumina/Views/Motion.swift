import SwiftUI

// Small interface animations: the sliding highlight on filter chips, and
// icon swaps (send ↔ stop, copy → tick). The menus' own are in MenuKit.
// Every one falls back to a plain fade with Reduce Motion on.

enum Motion {
    /// The sliding chip highlight.
    static let slide = Animation.spring(duration: 0.32, bounce: 0.2)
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
