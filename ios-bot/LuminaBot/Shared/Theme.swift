// Both iPhone apps carry this file and it must be the same in each:
// ios/Lumina/Views/Theme.swift and ios-bot/LuminaBot/Shared/Theme.swift.
// The colors match css/themes.css. test/one-look.test.js checks both.

import SwiftUI
import UIKit

/// The website's themes and accents (css/themes.css, js/themes.js),
/// translated to SwiftUI. RootView rebuilds the screen when they change.
enum Theme {
    struct Palette: Equatable {
        let app: UInt32, background: UInt32, bubble: UInt32
        let text: UInt32, textSecondary: UInt32, muted: UInt32
        /// Border tint (white on dark themes) and its opacity.
        let edgeBase: UInt32, edgeAlpha: Double, strongAlpha: Double
        let dark: Bool
    }

    static let themes: [(id: String, name: String)] = [
        ("lumina-dark", "Lumina Dark"), ("midnight", "Midnight"), ("aurora", "Aurora"),
        ("deep-space", "Deep Space"), ("light", "Light")
    ]
    static let accents: [(id: String, name: String, a: UInt32, b: UInt32)] = [
        ("blue", "Blue", 0x3b82f6, 0x8b5cf6), ("purple", "Purple", 0x8b5cf6, 0xd946ef),
        ("indigo", "Indigo", 0x6366f1, 0xa855f7), ("violet", "Violet", 0x7c3aed, 0xec4899),
        ("cyan", "Cyan", 0x06b6d4, 0x3b82f6)
    ]

    private static let palettes: [String: Palette] = [
        "lumina-dark": Palette(app: 0x171717, background: 0x212121, bubble: 0x2f2f2f, text: 0xececec, textSecondary: 0xb4b4b4, muted: 0xa3a3a3, edgeBase: 0xffffff, edgeAlpha: 0.10, strongAlpha: 0.17, dark: true),
        "midnight": Palette(app: 0x000000, background: 0x000000, bubble: 0x1c1c1e, text: 0xf2f2f2, textSecondary: 0xa1a1a6, muted: 0x8e8e94, edgeBase: 0xffffff, edgeAlpha: 0.10, strongAlpha: 0.18, dark: true),
        "aurora": Palette(app: 0x0c1517, background: 0x101d20, bubble: 0x163036, text: 0xdcefe9, textSecondary: 0x9ab8b2, muted: 0x7fa39c, edgeBase: 0x94e9d2, edgeAlpha: 0.12, strongAlpha: 0.22, dark: true),
        "deep-space": Palette(app: 0x0d0b16, background: 0x14111f, bubble: 0x221c38, text: 0xeae6fb, textSecondary: 0xaaa2d4, muted: 0x9089be, edgeBase: 0xa78bfa, edgeAlpha: 0.13, strongAlpha: 0.24, dark: true),
        "light": Palette(app: 0xf9f9f9, background: 0xffffff, bubble: 0xf0f0f0, text: 0x0d0d0d, textSecondary: 0x5d5d5d, muted: 0x696969, edgeBase: 0x0d0d0d, edgeAlpha: 0.09, strongAlpha: 0.18, dark: false)
    ]

    /// The chosen palette and accent live in an observable object, so every
    /// view that reads a Theme color redraws the moment the theme changes:
    /// open sheets and pushed screens included, without rebuilding the
    /// screen the person is on.
    @Observable
    final class Live: @unchecked Sendable {
        var palette = Theme.palettes["lumina-dark"]!
        var accentA: UInt32 = 0x3b82f6
        var accentB: UInt32 = 0x8b5cf6
    }
    static let state = Live()

    static var palette: Palette { state.palette }
    static var accentA: UInt32 { state.accentA }
    static var accentB: UInt32 { state.accentB }

    /// A theme's palette without choosing it (for Settings' swatches).
    static func preview(_ id: String) -> Palette { palettes[id] ?? palettes["lumina-dark"]! }

    static func apply(theme: String, accent: String) {
        let p = palettes[theme] ?? palettes["lumina-dark"]!
        let a = accents.first { $0.id == accent } ?? accents[0]
        if state.palette != p { state.palette = p }
        if state.accentA != a.a { state.accentA = a.a }
        if state.accentB != a.b { state.accentB = a.b }
    }

    static var isDark: Bool { palette.dark }
    static var scheme: ColorScheme { palette.dark ? .dark : .light }

    static var app: Color { Color(hex: palette.app) }
    static var background: Color { Color(hex: palette.background) }
    static var surface: Color { Color(hex: palette.bubble) }
    /// Raised panels (composer, cards): a step up from the background.
    static var raised: Color { palette.dark ? Color(hex: mix(palette.bubble, palette.background, 0.75)) : .white }
    static var text: Color { Color(hex: palette.text) }
    static var textSecondary: Color { Color(hex: palette.textSecondary) }
    static var muted: Color { Color(hex: palette.muted) }
    static var codeBackground: Color {
        if palette.background == 0x000000 { return Color(hex: 0x111113) }  // Midnight: a step off pure black
        return palette.dark ? Color(hex: 0x0d0d0d) : Color(hex: 0xf6f6f6)
    }
    static var accent: Color { Color(hex: accentA) }
    static var accentSecondary: Color { Color(hex: accentB) }
    static var elevated: Color { Color(hex: palette.edgeBase).opacity(palette.dark ? 0.055 : 0.045) }
    static var hover: Color { Color(hex: palette.edgeBase).opacity(0.09) }
    static var edge: Color { Color(hex: palette.edgeBase).opacity(palette.edgeAlpha) }
    static var rim: Color { palette.dark ? Color.white.opacity(0.22) : Color.white.opacity(0.9) }
    static var borderStrong: Color { Color(hex: palette.edgeBase).opacity(palette.strongAlpha) }
    static let danger = Color(hex: 0xef4444)
    static let success = Color(hex: 0x22c55e)

    static var gradient: LinearGradient {
        LinearGradient(colors: [accent, accentSecondary], startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    /// Your own message, in every Lumina app: the accent mixed into the
    /// background, strong enough to stand out from it (css/themes.css --bubble).
    static var bubble: Color { Color(hex: mix(accentA, palette.background, palette.dark ? 0.42 : 0.18)) }
    /// Tags and links inside your own bubble, where the plain accent is too dim.
    static var onBubble: Color { Color(hex: palette.dark ? mix(accentA, 0xffffff, 0.35) : mix(accentA, 0x000000, 0.7)) }

    /// The hint in an empty text box. The system's own is about 2:1 on these
    /// backgrounds; this one is at least 4.5:1 in every theme.
    static var placeholder: Color { muted }

    /// Text on the send button (inverse of the theme).
    static var onText: Color { palette.dark ? .black : .white }

    static func mix(_ a: UInt32, _ b: UInt32, _ t: Double) -> UInt32 {
        func ch(_ v: UInt32, _ s: UInt32) -> Double { Double((v >> s) & 0xff) }
        func m(_ s: UInt32) -> UInt32 { UInt32((ch(a, s) * t + ch(b, s) * (1 - t)).rounded()) }
        return (m(16) << 16) | (m(8) << 8) | m(0)
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xff) / 255,
                  green: Double((hex >> 8) & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255)
    }
}

/// The screen's background. "Quiet Standard" (DESIGN.md): one flat
/// theme color, no glow, so the conversation is the only thing to look at.
/// (The name is kept from the old glowing background.)
struct AmbientBackground: View {
    var body: some View {
        Theme.background
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }
}

/// Floating surfaces (composer, suggestion cards, the sign-in card): a
/// solid raised panel with a 1px edge and a soft shadow, the same on
/// every iOS version. The system's own bars (tab bar, navigation bar,
/// sheets) keep Apple's Liquid Glass on iOS 26.
struct FrostedGlass<S: InsettableShape>: ViewModifier {
    let shape: S
    var tint: Double = 0.52

    func body(content: Content) -> some View {
        content
            .background { shape.fill(Theme.raised) }
            .overlay { shape.strokeBorder(Theme.edge, lineWidth: 1) }
            .clipShape(shape)
            .shadow(color: .black.opacity(Theme.isDark ? 0.22 : 0.06), radius: 14, y: 6)
    }
}

/// Lumina's glass, in the style of Claude Duet's bars: real Liquid Glass on
/// iOS 26, tinted part of the way toward the theme's surface so it reads as a
/// calm dark (or light) panel while what scrolls under it still bends through,
/// with a thin rim that catches light along the top and a soft shadow under it.
/// Before iOS 26: a blurred material with the same tint, rim and shadow.
/// Used by the tab bar, the composer and the menus that open from it.
struct DuetGlass<S: InsettableShape>: ViewModifier {
    let shape: S
    var fill: Color = Theme.raised
    var interactive = false

    func body(content: Content) -> some View {
        let dark = Theme.isDark
        let rim = LinearGradient(colors: dark
                                 ? [.white.opacity(0.17), .white.opacity(0.04)]
                                 : [.white.opacity(0.95), .black.opacity(0.07)],
                                 startPoint: .top, endPoint: .bottom)
        if #available(iOS 26.0, *) {
            let glass = Glass.regular.tint(fill.opacity(dark ? 0.62 : 0.58))
            content
                .glassEffect(interactive ? glass.interactive() : glass, in: shape)
                .overlay { shape.strokeBorder(rim, lineWidth: 0.75).allowsHitTesting(false) }
                .shadow(color: .black.opacity(dark ? 0.32 : 0.08), radius: 18, y: 8)
        } else {
            content
                .background {
                    ZStack {
                        shape.fill(.ultraThinMaterial)
                        shape.fill(fill.opacity(dark ? 0.74 : 0.66))
                    }
                    .shadow(color: .black.opacity(dark ? 0.3 : 0.08), radius: 18, y: 8)
                }
                .overlay { shape.strokeBorder(rim, lineWidth: 0.75).allowsHitTesting(false) }
        }
    }
}

/// The tab bar's surface in both apps: solid, so a photo or a list behind it
/// never tints it or shows through, with a thin rim and a soft shadow.
struct BarSurface: ViewModifier {
    func body(content: Content) -> some View {
        content
            .background { Capsule(style: .continuous).fill(Theme.raised) }
            .overlay { Capsule(style: .continuous).strokeBorder(Theme.edge, lineWidth: 1).allowsHitTesting(false) }
            .shadow(color: .black.opacity(Theme.isDark ? 0.3 : 0.1), radius: 12, y: 6)
    }
}

/// The page fading out under the floating tab bar, so rows end softly
/// instead of running into it. Sits behind the bar, on top of the page.
struct BarFade: View {
    var body: some View {
        LinearGradient(stops: [.init(color: Theme.background.opacity(0), location: 0),
                               .init(color: Theme.background.opacity(0.94), location: 0.5),
                               .init(color: Theme.background, location: 1)],
                       startPoint: .top, endPoint: .bottom)
            .ignoresSafeArea(.container, edges: .bottom)
            .frame(height: BarMetrics.height + 14)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// One tab bar for both apps and the phone website (css/phone.css).
enum BarMetrics {
    static let height: CGFloat = 58
    static let slot: CGFloat = 76
    static let inset: CGFloat = 5
}

/// The composer's and menus' glass: now the same Claude Duet-style glass as
/// the tab bar (the name is kept so call sites don't change).
struct QuietGlass<S: InsettableShape>: ViewModifier {
    let shape: S
    var fill: Color = Theme.raised
    var interactive = false

    func body(content: Content) -> some View {
        content.modifier(DuetGlass(shape: shape, fill: fill, interactive: interactive))
    }
}

extension View {
    func glass<S: InsettableShape>(_ shape: S, tint: Double = 0.52) -> some View {
        modifier(FrostedGlass(shape: shape, tint: tint))
    }

    func quietGlass<S: InsettableShape>(_ shape: S, fill: Color = Theme.raised, interactive: Bool = false) -> some View {
        modifier(QuietGlass(shape: shape, fill: fill, interactive: interactive))
    }

    func duetGlass<S: InsettableShape>(_ shape: S, fill: Color = Theme.raised, interactive: Bool = false) -> some View {
        modifier(DuetGlass(shape: shape, fill: fill, interactive: interactive))
    }

    func barSurface() -> some View { modifier(BarSurface()) }

    /// A round, outlined icon button like the composer's +.
    func circleButton(active: Bool = false, size: CGFloat = 36) -> some View {
        self
            .font(.system(size: 17, weight: .regular))
            .frame(width: size, height: size)
            .foregroundStyle(active ? Theme.accent : Theme.text.opacity(0.85))
            .background(Circle().fill(active ? Theme.accent.opacity(0.14) : Color.clear))
            .overlay(Circle().strokeBorder(active ? Theme.accent.opacity(0.45) : Theme.borderStrong, lineWidth: 1))
            .contentShape(Circle())
    }

    /// The composer's text pills: "🌐 Search", "💡 Deep Think", "Skill".
    func pill(active: Bool = false) -> some View {
        self
            .font(.system(size: 14, weight: .medium))
            .padding(.horizontal, 12)
            .frame(height: 34)
            .foregroundStyle(active ? Theme.accent : Theme.text.opacity(0.85))
            .background(Capsule().fill(active ? Theme.accent.opacity(0.16) : Theme.elevated))
            .overlay(Capsule().strokeBorder(active ? Theme.accent.opacity(0.5) : Theme.borderStrong, lineWidth: 1))
            .contentShape(Capsule())
    }

    /// A rounded card like the website's .lg-card / .set-group.
    func card(radius: CGFloat = 18) -> some View {
        self
            .background(Theme.elevated, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Theme.edge, lineWidth: 1))
    }
}

/// The primary button. iOS 26: accent-tinted Liquid Glass that reacts to
/// touch, like the system's prominent glass buttons. Before that: the
/// website's accent gradient.
struct PrimaryButtonStyle: ButtonStyle {
    var danger = false
    func makeBody(configuration: Configuration) -> some View {
        let label = configuration.label
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 18)
            .frame(minHeight: 42)
        if #available(iOS 26.0, *) {
            label
                .glassEffect(.regular.tint(danger ? Theme.danger : Theme.accent).interactive(), in: Capsule())
        } else {
            label
                .background {
                    if danger { Capsule().fill(Theme.danger) } else { Capsule().fill(Theme.gradient) }
                }
                .opacity(configuration.isPressed ? 0.8 : 1)
        }
    }
}

/// The secondary button. iOS 26: clear Liquid Glass. Before that: an
/// outlined capsule.
struct GhostButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        let label = configuration.label
            .font(.system(size: 15, weight: .medium))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 16)
            .frame(minHeight: 40)
        if #available(iOS 26.0, *) {
            label.glassEffect(.regular.interactive(), in: Capsule())
        } else {
            label
                .background(Capsule().fill(Theme.elevated))
                .overlay(Capsule().strokeBorder(Theme.borderStrong, lineWidth: 1))
                .opacity(configuration.isPressed ? 0.7 : 1)
        }
    }
}

extension View {
    /// Sheet backgrounds: iOS 26 draws its own (Liquid Glass at partial
    /// heights), so leave it alone there; earlier iOS gets the theme color.
    /// Every sheet takes the theme's own background (Midnight's black,
    /// Light's white), on every iOS version, instead of the system's grey
    /// glass.
    func sheetBackground() -> some View {
        self
            .background { Theme.background.ignoresSafeArea() }
            .presentationBackground(Theme.background)
    }

    /// A sheet in the chosen theme: its background, accent and light or dark.
    func themedSheet() -> some View {
        self
            .presentationBackground(Theme.background)
            .tint(Theme.accent)
            .preferredColorScheme(Theme.scheme)
    }

    /// System lists and forms (Settings, Schedule, pickers) in the theme's
    /// colors instead of iPhone's grey: the theme background behind, and
    /// the theme's surface behind each row. Rows take their color from
    /// `themedRows()` on each Section.
    func themedList() -> some View {
        self
            .scrollContentBackground(.hidden)
            .background { Theme.background.ignoresSafeArea() }
            .tint(Theme.accent)
    }

    /// The row color for a Section (or a single row) in a themed list.
    func themedRows() -> some View {
        listRowBackground(Theme.surface)
    }
}

extension Text {
    /// The hint in an empty text box: `TextField("Name", text: $name, prompt: .hint("Name"))`.
    /// The system's default is too faint on these backgrounds.
    static func hint(_ key: LocalizedStringKey) -> Text { Text(key).foregroundStyle(Theme.placeholder) }
    static func hint(verbatim text: String) -> Text { Text(verbatim: text).foregroundStyle(Theme.placeholder) }
}

/// The Lumina crescent logo, drawn like the website's SVG.
struct LuminaLogo: View {
    var size: CGFloat = 28
    var body: some View {
        Image("Logo")
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// Buttons that shrink a touch while held, and spring back.
struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.spring(response: 0.25, dampingFraction: 0.7), value: configuration.isPressed)
    }
}
