import SwiftUI

// The menus over the message box: the + menu and the model list. Both iPhone
// apps carry this file and it must be the same in both (test/ios-shared.test.js).

enum MenuLook {
    static let width: CGFloat = 316
    static let radius: CGFloat = 32
    /// From the card's edge to the icons and the lines.
    static let edge: CGFloat = 22
    /// Lists inside a menu scroll past this height.
    static let listMax: CGFloat = 336

    /// Opening and closing a menu.
    static func motion(_ still: Bool) -> Animation {
        still ? .easeOut(duration: 0.16) : .spring(duration: 0.36, bounce: 0.16)
    }

    /// The curve the keyboard itself moves on, so the message box and what's
    /// around it move with it as one.
    static func keyboard(_ still: Bool) -> Animation {
        still ? .easeOut(duration: 0.2) : .interpolatingSpring(mass: 3, stiffness: 1000, damping: 500, initialVelocity: 0)
    }

    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.
    static func still(_ system: Bool) -> Bool { system || UserDefaults.standard.bool(forKey: "set.reduceMotion") }

    static var haptics: Bool { UserDefaults.standard.object(forKey: "set.haptics") as? Bool ?? true }
}

/// The menus' surface: thinner glass than the message box, so the chat
/// behind it stays faintly there.
struct MenuGlass<S: InsettableShape>: ViewModifier {
    let shape: S

    func body(content: Content) -> some View {
        let dark = Theme.isDark
        let rim = LinearGradient(colors: dark ? [.white.opacity(0.2), .white.opacity(0.07)] : [.white.opacity(0.9), .black.opacity(0.08)],
                                 startPoint: .top, endPoint: .bottom)
        if #available(iOS 26.0, *) {
            content
                .glassEffect(Glass.regular.tint(Theme.raised.opacity(dark ? 0.42 : 0.4)), in: shape)
                .overlay { shape.strokeBorder(rim, lineWidth: 0.75).allowsHitTesting(false) }
                .shadow(color: .black.opacity(dark ? 0.4 : 0.12), radius: 24, y: 10)
        } else {
            content
                .background {
                    ZStack {
                        shape.fill(.ultraThinMaterial)
                        shape.fill(Theme.raised.opacity(dark ? 0.5 : 0.42))
                    }
                    .shadow(color: .black.opacity(dark ? 0.4 : 0.12), radius: 24, y: 10)
                }
                .overlay { shape.strokeBorder(rim, lineWidth: 0.75).allowsHitTesting(false) }
        }
    }
}

/// A menu's card. At Ultra Brain it sits in a red aura.
struct FloatingMenu<Content: View>: View {
    var aura = false
    @ViewBuilder let content: () -> Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: MenuLook.radius, style: .continuous)
        VStack(alignment: .leading, spacing: 0) { content() }
            .padding(.vertical, 12)
            .frame(width: MenuLook.width)
            .clipShape(shape)
            .modifier(MenuGlass(shape: shape))
            .background { if aura { UltraAura(shape: shape).transition(.opacity) } }
            .environment(\.colorScheme, Theme.scheme)
            .animation(.easeOut(duration: 0.35), value: aura)
    }
}

/// Grows out of the button under its bottom left corner, and back into it.
private struct MenuGrow: ViewModifier {
    let shown: Bool
    func body(content: Content) -> some View {
        content
            .scaleEffect(shown ? 1 : 0.4, anchor: .bottomLeading)
            .blur(radius: shown ? 0 : 8)
            .opacity(shown ? 1 : 0)
    }
}

extension AnyTransition {
    static func menuGrow(still: Bool) -> AnyTransition {
        still ? .opacity : .modifier(active: MenuGrow(shown: false), identity: MenuGrow(shown: true))
    }
}

/// Where a menu hangs: a strip without height on top of the message box (or
/// a call's row of buttons), so the menu grows up from it and moves nothing.
struct MenuPerch<Menu: View>: View {
    var gap: CGFloat = 10
    @ViewBuilder let menu: () -> Menu

    var body: some View {
        ZStack(alignment: .bottomLeading) { menu() }
            .padding(.bottom, gap)
            .frame(width: MenuLook.width, height: 0, alignment: .bottomLeading)
    }
}

extension View {
    /// A tap anywhere outside an open menu closes it.
    func closesMenuOutside(_ open: Bool, close: @escaping () -> Void) -> some View {
        background {
            if open {
                Color.black.opacity(0.001)
                    .frame(width: 3000, height: 3000)
                    .onTapGesture(perform: close)
                    .accessibilityHidden(true)
            }
        }
    }
}

// MARK: - Rows

/// A row of a menu: icon, title, and a value, a tick or a › on the right.
struct MenuRow: View {
    let title: Text
    let icon: String?
    var detail: String?
    var checked: Bool
    /// The row opens a list.
    var chevron: Bool
    /// No room for more of these: greyed out.
    var off: Bool
    /// The + menu's own rows are bigger than those of the lists in it.
    var big: Bool
    let action: () -> Void

    init(_ title: Text, icon: String? = nil, detail: String? = nil, checked: Bool = false, chevron: Bool = false,
         off: Bool = false, big: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.detail = detail
        self.checked = checked
        self.chevron = chevron
        self.off = off
        self.big = big
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: big ? 16 : 14) {
                if let icon {
                    Icon(icon, size: big ? 25 : 20)
                        .foregroundStyle(Theme.text)
                        .frame(width: big ? 26 : 24)
                }
                title
                    .font(.system(size: big ? 19 : 17))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                Spacer(minLength: 6)
                if let detail {
                    Text(verbatim: detail)
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
                if checked { Icon("checkmark", size: 18).foregroundStyle(Theme.accent) }
                if chevron { Icon("chevron.right", size: 15).foregroundStyle(Theme.muted) }
            }
            .padding(.horizontal, MenuLook.edge)
            .frame(height: big ? 50 : 46)
            .contentShape(Rectangle())
        }
        .buttonStyle(MenuRowStyle())
        .disabled(off)
        .opacity(off ? 0.4 : 1)
        .accessibilityAddTraits(checked ? .isSelected : [])
    }
}

/// The line between a menu's groups.
struct MenuLine: View {
    var body: some View {
        Rectangle().fill(Theme.borderStrong).frame(height: 0.75)
            .padding(.vertical, 8).padding(.horizontal, MenuLook.edge)
    }
}

/// ‹ and the page's name, on top of a list inside a menu.
struct MenuBackRow: View {
    let title: LocalizedStringKey
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Icon("chevron.left", size: 18)
                    .foregroundStyle(Theme.text)
                    .frame(width: 24)
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.text)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, MenuLook.edge - 2)
            .frame(height: 46)
            .contentShape(Rectangle())
        }
        .buttonStyle(MenuRowStyle())
        .accessibilityLabel(Text("Back"))
        .accessibilityHint(Text(title))
    }
}

/// A list inside a menu: as tall as its rows, then it scrolls.
struct MenuList<Rows: View>: View {
    let count: Int
    var row: CGFloat = 46
    @ViewBuilder let rows: () -> Rows

    var body: some View {
        ScrollView {
            VStack(spacing: 0) { rows() }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(CGFloat(count) * row, MenuLook.listMax))
    }
}

/// A soft highlight while a menu row is held down.
struct MenuRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(Theme.hover.opacity(configuration.isPressed ? 1 : 0))
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// Skills, narrowed as you type after a "/" in the message box.
struct SlashMenu<Rows: View>: View {
    let count: Int
    @ViewBuilder let rows: () -> Rows

    var body: some View {
        FloatingMenu {
            Text("Skills")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, MenuLook.edge)
                .padding(.bottom, 6)
            MenuList(count: count, rows: rows)
        }
    }
}

// MARK: - Model

/// A model as the list shows it.
struct ModelChoice: Identifiable, Equatable {
    let id: String
    let name: String
    let summary: String
    /// How much of the daily limit a message takes, next to Flash's 1.
    let cost: Int
    /// Listed under "More models".
    let more: Bool
    /// The plan that has it, when yours doesn't.
    let plan: String?
}

/// The model's name in the message box. A tap opens the list.
struct ModelChip: View {
    let name: String
    let effort: Effort
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Text(verbatim: name).foregroundStyle(Theme.text)
                if effort == .ultra {
                    Text(verbatim: effort.label).foregroundStyle(EffortLook.red)
                }
            }
            .font(.system(size: 15, weight: .medium))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, 13)
            .frame(height: 38)
            .background(Capsule().fill(Theme.surface))
            .contentShape(Capsule())
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(Text("Model"))
        .accessibilityValue(Text(verbatim: name + ", " + effort.label))
    }
}

/// The model list, the way Claude's phone app has it: the models with what
/// they're for, then Effort and the other models.
struct ModelMenu: View {
    let choices: [ModelChoice]
    /// The model in use.
    let current: String
    @Binding var effort: Effort
    /// A quiet line at the bottom: how full the chat is.
    var note: String? = nil
    let onPick: (ModelChoice) -> Void

    private enum Page { case main, more, effort }
    @State private var page: Page = DemoMode.screen == "models-effort" ? .effort : DemoMode.screen == "models-more" ? .more : .main

    /// The everyday models, and the one in use wherever it's from.
    private var first: [ModelChoice] { choices.filter { !$0.more || $0.id == current } }
    private var others: [ModelChoice] { choices.filter { $0.more && $0.id != current } }

    var body: some View {
        FloatingMenu(aura: effort == .ultra) {
            switch page {
            case .main: main
            case .more:
                MenuBackRow(title: "More models") { page = .main }
                MenuLine()
                ForEach(others) { row($0) }
            case .effort:
                MenuBackRow(title: "Effort") { page = .main }
                MenuLine()
                ForEach(Effort.allCases) { level in
                    line(Text(verbatim: level.label), summary: Text(verbatim: level.summary), checked: level == effort) {
                        effort = level
                        page = .main
                    }
                }
            }
        }
        .animation(.snappy(duration: 0.22), value: page)
    }

    @ViewBuilder private var main: some View {
        ForEach(first) { row($0) }
        MenuLine()
        MenuRow(Text("Effort"), detail: effort.label, chevron: true) { page = .effort }
        if !others.isEmpty {
            MenuRow(Text("More models"), chevron: true) { page = .more }
        }
        if let note {
            Text(verbatim: note)
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, MenuLook.edge)
                .padding(.top, 6)
        }
    }

    private func row(_ m: ModelChoice) -> some View {
        line(Text(verbatim: m.name), summary: Text(LocalizedStringKey(m.summary)), side: m.plan ?? "\(m.cost)×",
             locked: m.plan != nil, checked: m.id == current) { onPick(m) }
    }

    private func line(_ title: Text, summary: Text, side: String? = nil, locked: Bool = false, checked: Bool,
                      action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    title.font(.system(size: 17, weight: .medium)).foregroundStyle(Theme.text)
                    summary.font(.system(size: 13.5)).foregroundStyle(Theme.textSecondary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .layoutPriority(1)
                Spacer(minLength: 6)
                if checked {
                    Icon("checkmark", size: 19).foregroundStyle(Theme.accent)
                } else if let side {
                    HStack(spacing: 4) {
                        Text(verbatim: side).font(.system(size: 13, weight: .medium))
                        if locked { Icon("lock", size: 14) }
                    }
                    .fixedSize()
                    .foregroundStyle(Theme.muted)
                }
            }
            .padding(.horizontal, MenuLook.edge)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(MenuRowStyle())
        .accessibilityAddTraits(checked ? .isSelected : [])
    }
}
