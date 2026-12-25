#if DEBUG
import SwiftUI

/// The tab bar: the space icons in one solid capsule, with a lighter
/// lens under the chosen one.
///
/// - Tap a space and the lens slides over. On the way it stretches toward
///   where it is going and thins a little, then lands with a small wobble,
///   like a drop of liquid.
/// - Press anywhere on the bar and it swells a touch, with light gathering
///   under your finger. Drag along it and the lens follows; letting go picks
///   the space under it.
/// - With Reduce Motion on (iPhone or Lumina's own switch) the lens just
///   fades across and nothing swells.
struct OldTabBar: View {
    let tabs: [AppTab]
    let selected: AppTab
    let locked: (AppTab) -> Bool
    let badge: (AppTab) -> Int
    let onSelect: (AppTab) -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    /// Lens position in slots (0 = first space). Animated.
    @State private var pos: CGFloat = 0
    /// Where the current slide started and where it lands, for the stretch.
    @State private var from: CGFloat = 0
    @State private var to: CGFloat = 0
    @State private var pressed = false
    @State private var dragging = false
    @State private var touchX: CGFloat = 0
    @State private var slotWidth: CGFloat = 0

    static let height = BarMetrics.height
    private let inset = BarMetrics.inset

    var body: some View {
        GeometryReader { geo in
            let slot = (geo.size.width - inset * 2) / CGFloat(max(tabs.count, 1))
            ZStack {
                // Light gathering under the finger while pressed.
                RadialGradient(colors: [Theme.text.opacity(Theme.isDark ? 0.13 : 0.08), .clear],
                               center: UnitPoint(x: geo.size.width > 0 ? touchX / geo.size.width : 0.5, y: 0.5),
                               startRadius: 0, endRadius: 110)
                    .opacity(pressed && !reduceMotion ? 1 : 0)
                    .allowsHitTesting(false)

                // The lens.
                OldLensShape(pos: pos, from: from, to: to, slot: slot, inset: inset)
                    .fill(Theme.text.opacity(Theme.isDark ? (pressed ? 0.15 : 0.11) : (pressed ? 0.1 : 0.07)))
                    .overlay {
                        OldLensShape(pos: pos, from: from, to: to, slot: slot, inset: inset)
                            .stroke(Self.rim, lineWidth: 0.75)
                    }
                    .allowsHitTesting(false)

                HStack(spacing: 0) {
                    ForEach(Array(tabs.enumerated()), id: \.element) { i, t in
                        item(t, active: Int(to.rounded()) == i)
                            .frame(width: slot)
                    }
                }
                .padding(.horizontal, inset)
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .onAppear { slotWidth = slot }
            .onChange(of: slot) { _, w in slotWidth = w }
            .contentShape(Capsule())
            .gesture(press(slot: slot))
        }
        .frame(height: Self.height)
        .barSurface()
        .frame(maxWidth: BarMetrics.slot * CGFloat(tabs.count) + BarMetrics.inset * 2)
        .scaleEffect(pressed && !reduceMotion ? 1.035 : 1)
        .animation(.spring(duration: 0.32, bounce: 0.38), value: pressed)
        .onAppear { place(index(of: selected), animated: false) }
        .onChange(of: selected) { _, t in
            place(index(of: t), animated: true)
            if DemoMode.screen == "anim-tabs" { demoPress(at: index(of: t)) }
        }
        .haptic(.selection, trigger: selected)
        .accessibilityElement(children: .contain)
    }

    // MARK: pieces

    private func item(_ t: AppTab, active: Bool) -> some View {
        let isLocked = locked(t)
        let count = badge(t)
        return Icon(isLocked ? "lock" : t.icon, size: 22)
            .foregroundStyle(Theme.text.opacity(active ? 1 : 0.62))
            .scaleEffect(active && pressed && !reduceMotion ? 1.08 : 1)
            .overlay(alignment: .topTrailing) {
                if count > 0 {
                    Text(verbatim: count > 99 ? "99+" : "\(count)")
                        .font(.system(size: 11, weight: .bold))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .padding(.horizontal, 5)
                        .frame(minWidth: 17, minHeight: 17)
                        .background(Capsule().fill(Theme.danger))
                        .offset(x: 11, y: -9)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
            .animation(.easeOut(duration: 0.18), value: active)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(t.label))
            .accessibilityValue(count > 0 ? Text(verbatim: "\(count)") : Text(verbatim: ""))
            .accessibilityAddTraits(t == selected ? [.isButton, .isSelected] : .isButton)
            .accessibilityAction { onSelect(t) }
    }

    private static var rim: LinearGradient {
        LinearGradient(colors: Theme.isDark
                       ? [.white.opacity(0.2), .white.opacity(0.05)]
                       : [.white.opacity(0.9), .black.opacity(0.06)],
                       startPoint: .top, endPoint: .bottom)
    }

    // MARK: motion

    private func index(of t: AppTab) -> Int { tabs.firstIndex(of: t) ?? 0 }

    private func place(_ i: Int, animated: Bool) {
        let target = CGFloat(i)
        guard animated else {
            pos = target; from = target; to = target
            return
        }
        from = pos
        to = target
        withAnimation(reduceMotion ? Motion.fade : .spring(duration: 0.44, bounce: 0.3)) {
            pos = target
        }
    }

    /// Tap: picks the space under the finger. Drag: the lens follows.
    private func press(slot: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { v in
                touchX = v.location.x
                if !pressed { pressed = true }
                if dragging || abs(v.translation.width) > 10 {
                    dragging = true
                    let p = min(max((v.location.x - inset) / slot - 0.5, 0), CGFloat(tabs.count - 1))
                    from = p
                    to = p
                    withAnimation(.interactiveSpring(response: 0.22, dampingFraction: 0.82)) { pos = p }
                }
            }
            .onEnded { v in
                pressed = false
                dragging = false
                guard !tabs.isEmpty else { return }
                let raw = (v.location.x - inset) / slot - 0.5
                let i = Int(min(max(raw.rounded(), 0), CGFloat(tabs.count - 1)))
                let t = tabs[i]
                if t != selected { onSelect(t) }
                // Locked (or the same space): the lens goes back home.
                if t == selected || locked(t) { place(index(of: selected), animated: true) }
            }
    }

    /// Screen recordings only: the bar swells as if pressed on each switch.
    private func demoPress(at i: Int) {
        touchX = inset + (CGFloat(i) + 0.5) * slotWidth
        pressed = true
        Task {
            try? await Task.sleep(for: .milliseconds(260))
            pressed = false
        }
    }
}

/// The lens: a capsule one slot wide that stretches toward where it is going
/// while it slides and thins as it stretches. Past its target (a spring's
/// overshoot) it briefly narrows and grows taller, which reads as a wobble.
private struct OldLensShape: Shape {
    var pos: CGFloat
    let from: CGFloat
    let to: CGFloat
    let slot: CGFloat
    let inset: CGFloat

    var animatableData: CGFloat {
        get { pos }
        set { pos = newValue }
    }

    func path(in rect: CGRect) -> Path {
        guard slot > 0 else { return Path() }
        let distance = abs(to - from)
        // 0 at the start, 1 on landing, a little over 1 while overshooting.
        let t = distance > 0.01 ? (pos - from) / (to - from) : 1
        let s = sin(.pi * min(max(t, 0), 1.3))
        let reach = 0.55 * pow(min(distance, 3), 0.6)
        let width = slot * max(1 + reach * s, 0.7)
        let height = (rect.height - inset * 2) * (1 - 0.12 * s)
        // The front edge leads: shift the centre a little toward the target.
        let direction: CGFloat = to >= from ? 1 : -1
        let centerX = inset + (pos + 0.5) * slot + direction * max(s, 0) * slot * reach * 0.25
        let r = CGRect(x: centerX - width / 2, y: rect.midY - height / 2, width: width, height: height)
        return Capsule(style: .continuous).path(in: r)
    }
}
#endif
