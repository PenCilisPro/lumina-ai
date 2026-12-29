import SwiftUI

/// The tab bar: the space icons in one solid capsule, with a lighter lens
/// under the chosen one. It moves the way Lumina Bot's does (BotTabBar):
/// tap a space and the lens slides over and settles, nothing else moves.
/// Drag along the bar and the lens follows your finger; letting go picks
/// the space under it. The name is from the older liquid lens.
struct LiquidTabBar: View {
    let tabs: [AppTab]
    let selected: AppTab
    let locked: (AppTab) -> Bool
    let badge: (AppTab) -> Int
    let onSelect: (AppTab) -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    /// Where a dragging finger holds the lens, in slots (0 = first space).
    /// nil when no finger is dragging; it clears itself if a drag is cut off.
    @GestureState private var held: CGFloat?

    static let height = BarMetrics.height
    private let inset = BarMetrics.inset

    var body: some View {
        GeometryReader { geo in
            let slot = (geo.size.width - inset * 2) / CGFloat(max(tabs.count, 1))
            let pos = held ?? CGFloat(index(of: selected))
            ZStack(alignment: .leading) {
                Capsule(style: .continuous)
                    .fill(Theme.text.opacity(Theme.isDark ? 0.12 : 0.07))
                    .overlay(Capsule(style: .continuous).strokeBorder(Self.rim, lineWidth: 0.75))
                    .frame(width: slot, height: max(geo.size.height - inset * 2, 0))
                    .offset(x: inset + pos * slot)
                    .allowsHitTesting(false)

                HStack(spacing: 0) {
                    ForEach(Array(tabs.enumerated()), id: \.element) { i, t in
                        item(t, active: Int(pos.rounded()) == i)
                            .frame(width: slot)
                    }
                }
                .padding(.horizontal, inset)
            }
            .frame(width: geo.size.width, height: geo.size.height, alignment: .leading)
            .animation(motion, value: pos)
            .contentShape(Capsule())
            .gesture(press(slot: slot))
        }
        .frame(height: Self.height)
        .barSurface()
        .frame(maxWidth: BarMetrics.slot * CGFloat(tabs.count) + BarMetrics.inset * 2)
        .haptic(.selection, trigger: selected)
        .accessibilityElement(children: .contain)
    }

    // MARK: pieces

    private func item(_ t: AppTab, active: Bool) -> some View {
        let isLocked = locked(t)
        let count = badge(t)
        return Icon(isLocked ? "lock" : t.icon, size: 22)
            .foregroundStyle(Theme.text.opacity(active ? 1 : 0.62))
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
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(t.label))
            .accessibilityValue(count > 0 ? Text(verbatim: "\(count)") : Text(verbatim: ""))
            .accessibilityAddTraits(t == selected ? [.isButton, .isSelected] : .isButton)
            .accessibilityAction { onSelect(t) }
    }

    private static var rim: LinearGradient {
        LinearGradient(colors: Theme.isDark
                       ? [.white.opacity(0.18), .white.opacity(0.04)]
                       : [.white.opacity(0.95), .black.opacity(0.07)],
                       startPoint: .top, endPoint: .bottom)
    }

    // MARK: motion

    private func index(of t: AppTab) -> Int { tabs.firstIndex(of: t) ?? 0 }

    /// Lumina Bot's spring; a tighter one while the finger leads.
    private var motion: Animation {
        if reduceMotion { return .easeInOut(duration: 0.15) }
        if held != nil { return .interactiveSpring(response: 0.15, dampingFraction: 0.86) }
        return .spring(duration: 0.4, bounce: 0.28)
    }

    /// Tap: picks the space under the finger. Drag: the lens follows.
    private func press(slot: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($held) { v, state, _ in
                if state != nil || abs(v.translation.width) > 10 {
                    state = min(max((v.location.x - inset) / slot - 0.5, 0), CGFloat(tabs.count - 1))
                }
            }
            .onEnded { v in
                guard !tabs.isEmpty, slot > 0 else { return }
                let raw = (v.location.x - inset) / slot - 0.5
                let t = tabs[Int(min(max(raw.rounded(), 0), CGFloat(tabs.count - 1)))]
                // Locked: onSelect says why, and the lens goes back home.
                if t != selected { onSelect(t) }
            }
    }
}
