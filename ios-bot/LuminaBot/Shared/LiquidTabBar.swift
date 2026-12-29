import SwiftUI

// The tab bar. Both iPhone apps carry this file and it must be the same in
// both (test/ios-shared.test.js).

/// One tab of the bar.
struct BarItem<Tab: Hashable> {
    let tab: Tab
    /// Read by VoiceOver; the bar shows no words.
    let label: LocalizedStringKey
    let icon: String
    var badge = 0
    var locked = false
}

/// The icons in one solid capsule, with a lighter lens under the chosen one:
/// tap a tab and the lens slides over and settles, nothing else moves. Drag
/// along the bar and the lens follows your finger; letting go picks the tab
/// under it. The name is from the older liquid lens.
struct LiquidTabBar<Tab: Hashable>: View {
    let items: [BarItem<Tab>]
    let selected: Tab
    let onSelect: (Tab) -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    /// Where a dragging finger holds the lens, in slots (0 = first tab).
    /// nil when no finger is dragging; it clears itself if a drag is cut off.
    @GestureState private var held: CGFloat?

    private let inset = BarMetrics.inset

    var body: some View {
        GeometryReader { geo in
            let slot: CGFloat = (geo.size.width - inset * 2) / CGFloat(max(items.count, 1))
            let pos: CGFloat = held ?? CGFloat(index(of: selected))
            ZStack(alignment: .leading) {
                Capsule(style: .continuous)
                    .fill(Theme.text.opacity(Theme.isDark ? 0.12 : 0.07))
                    .overlay(Capsule(style: .continuous).strokeBorder(rim, lineWidth: 0.75))
                    .frame(width: slot, height: max(geo.size.height - inset * 2, 0))
                    .offset(x: inset + pos * slot)
                    .allowsHitTesting(false)

                HStack(spacing: 0) {
                    ForEach(Array(items.enumerated()), id: \.element.tab) { i, item in
                        icon(item, active: Int(pos.rounded()) == i)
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
        .frame(height: BarMetrics.height)
        .barSurface()
        .frame(maxWidth: BarMetrics.slot * CGFloat(items.count) + BarMetrics.inset * 2)
        .sensoryFeedback(trigger: selected) { _, _ in MenuLook.haptics ? .selection : nil }
        .accessibilityElement(children: .contain)
    }

    // MARK: pieces

    private func icon(_ item: BarItem<Tab>, active: Bool) -> some View {
        Icon(item.locked ? "lock" : item.icon, size: 22)
            .foregroundStyle(Theme.text.opacity(active ? 1 : 0.62))
            .overlay(alignment: .topTrailing) {
                if item.badge > 0 {
                    Text(verbatim: item.badge > 99 ? "99+" : "\(item.badge)")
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
            .accessibilityLabel(Text(item.label))
            .accessibilityValue(item.badge > 0 ? Text(verbatim: "\(item.badge)") : Text(verbatim: ""))
            .accessibilityAddTraits(item.tab == selected ? [.isButton, .isSelected] : .isButton)
            .accessibilityAction { onSelect(item.tab) }
    }

    private var rim: LinearGradient {
        LinearGradient(colors: Theme.isDark
                       ? [.white.opacity(0.18), .white.opacity(0.04)]
                       : [.white.opacity(0.95), .black.opacity(0.07)],
                       startPoint: .top, endPoint: .bottom)
    }

    // MARK: motion

    private func index(of t: Tab) -> Int { items.firstIndex { $0.tab == t } ?? 0 }

    /// A springy slide; a tighter one while the finger leads.
    private var motion: Animation {
        if MenuLook.still(systemReduceMotion) { return .easeInOut(duration: 0.15) }
        if held != nil { return .interactiveSpring(response: 0.15, dampingFraction: 0.86) }
        return .spring(duration: 0.4, bounce: 0.28)
    }

    /// Tap: picks the tab under the finger. Drag: the lens follows.
    private func press(slot: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($held) { v, state, _ in
                if state != nil || abs(v.translation.width) > 10 {
                    state = min(max((v.location.x - inset) / slot - 0.5, 0), CGFloat(items.count - 1))
                }
            }
            .onEnded { v in
                guard !items.isEmpty, slot > 0 else { return }
                let raw: CGFloat = (v.location.x - inset) / slot - 0.5
                let t = items[Int(min(max(raw.rounded(), 0), CGFloat(items.count - 1)))].tab
                // Locked: onSelect says why, and the lens goes back home.
                if t != selected { onSelect(t) }
            }
    }
}
