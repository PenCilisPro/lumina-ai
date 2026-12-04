import SwiftUI
import UIKit

/// The website's themes and accents (css/themes.css, js/themes.js),
/// translated to SwiftUI. RootView rebuilds the screen when they change.
enum Theme {
    struct Palette {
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
        "lumina-dark": Palette(app: 0x171717, background: 0x212121, bubble: 0x2f2f2f, text: 0xececec, textSecondary: 0xb4b4b4, muted: 0x9b9b9b, edgeBase: 0xffffff, edgeAlpha: 0.10, strongAlpha: 0.17, dark: true),
        "midnight": Palette(app: 0x0a0a0c, background: 0x111114, bubble: 0x1d1d22, text: 0xe6e6eb, textSecondary: 0x9b9ba6, muted: 0x6b6b77, edgeBase: 0xffffff, edgeAlpha: 0.07, strongAlpha: 0.14, dark: true),
        "aurora": Palette(app: 0x0c1517, background: 0x101d20, bubble: 0x163036, text: 0xdcefe9, textSecondary: 0x9ab8b2, muted: 0x62857f, edgeBase: 0x94e9d2, edgeAlpha: 0.12, strongAlpha: 0.22, dark: true),
        "deep-space": Palette(app: 0x0d0b16, background: 0x14111f, bubble: 0x221c38, text: 0xeae6fb, textSecondary: 0xaaa2d4, muted: 0x7670a3, edgeBase: 0xa78bfa, edgeAlpha: 0.13, strongAlpha: 0.24, dark: true),
        "light": Palette(app: 0xf9f9f9, background: 0xffffff, bubble: 0xf0f0f0, text: 0x0d0d0d, textSecondary: 0x5d5d5d, muted: 0x6e6e6e, edgeBase: 0x0d0d0d, edgeAlpha: 0.09, strongAlpha: 0.18, dark: false)
    ]

    private(set) static var palette = palettes["lumina-dark"]!
    private(set) static var accentA: UInt32 = 0x3b82f6
    private(set) static var accentB: UInt32 = 0x8b5cf6

    static func apply(theme: String, accent: String) {
        palette = palettes[theme] ?? palettes["lumina-dark"]!
        let a = accents.first { $0.id == accent } ?? accents[0]
        accentA = a.a
        accentB = a.b
    }

    static var isDark: Bool { palette.dark }
    static var scheme: ColorScheme { palette.dark ? .dark : .light }

    static var app: Color { Color(hex: palette.app) }
    static var background: Color { Color(hex: palette.background) }
    static var surface: Color { Color(hex: palette.bubble) }
    static var text: Color { Color(hex: palette.text) }
    static var textSecondary: Color { Color(hex: palette.textSecondary) }
    static var muted: Color { Color(hex: palette.muted) }
    static var codeBackground: Color { palette.dark ? Color(hex: 0x0d0d0d) : Color(hex: 0xf6f6f6) }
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

    /// The user's bubble: the accent mixed into the background.
    static var bubble: Color { Color(hex: mix(accentA, palette.background, palette.dark ? 0.18 : 0.12)) }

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

/// The soft accent glow behind everything (body::before on the web).
struct AmbientBackground: View {
    @State private var drift = false

    var body: some View {
        GeometryReader { geo in
            let m = max(geo.size.width, geo.size.height)
            let k = Theme.isDark ? 1.0 : 0.4
            ZStack {
                Theme.app
                RadialGradient(colors: [Theme.accent.opacity(0.38 * k), .clear], center: .topLeading,
                               startRadius: 0, endRadius: m * 0.36)
                    .scaleEffect(x: 1.2, y: 1, anchor: .topLeading)
                RadialGradient(colors: [Theme.accentSecondary.opacity(0.34 * k), .clear],
                               center: UnitPoint(x: 1, y: 0.18), startRadius: 0, endRadius: m * 0.34)
                RadialGradient(colors: [Theme.accentSecondary.opacity(0.22 * k), .clear],
                               center: UnitPoint(x: 0.4, y: 1.1), startRadius: 0, endRadius: m * 0.45)
                    .scaleEffect(x: 1.4, y: 1, anchor: UnitPoint(x: 0.4, y: 1.1))
            }
            .scaleEffect(drift ? 1.08 : 1)
            .offset(x: drift ? -geo.size.width * 0.04 : 0, y: drift ? geo.size.height * 0.03 : 0)
        }
        .ignoresSafeArea()
        .onAppear {
            withAnimation(.easeInOut(duration: 26).repeatForever(autoreverses: true)) { drift = true }
        }
        .accessibilityHidden(true)
    }
}

/// Glass for floating surfaces (composer, toasts, cards over the
/// background). iOS 26: Apple's Liquid Glass. Before that: frosted glass,
/// a blur of what's behind, a tint, a 1px edge and a bright top rim (the
/// web's .topbar / .composer).
struct FrostedGlass<S: InsettableShape>: ViewModifier {
    let shape: S
    var tint: Double = 0.52

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: shape)
        } else {
            frosted(content)
        }
    }

    private func frosted(_ content: Content) -> some View {
        content
            .background {
                shape.fill(.ultraThinMaterial)
                shape.fill(Theme.background.opacity(tint))
                shape.fill(LinearGradient(colors: [Color.white.opacity(Theme.isDark ? 0.08 : 0.5), .clear],
                                          startPoint: .top, endPoint: .center))
            }
            .overlay {
                shape.strokeBorder(Theme.edge, lineWidth: 1)
                shape.strokeBorder(LinearGradient(colors: [Theme.rim, .clear], startPoint: .top, endPoint: .init(x: 0.5, y: 0.25)),
                                   lineWidth: 1)
            }
            .clipShape(shape)
            .shadow(color: .black.opacity(Theme.isDark ? 0.28 : 0.08), radius: 18, y: 10)
    }
}

extension View {
    func glass<S: InsettableShape>(_ shape: S, tint: Double = 0.52) -> some View {
        modifier(FrostedGlass(shape: shape, tint: tint))
    }

    /// A round, outlined icon button like the composer's (+ / globe / bulb).
    func circleButton(active: Bool = false, size: CGFloat = 36) -> some View {
        self
            .font(.system(size: 17, weight: .regular))
            .frame(width: size, height: size)
            .foregroundStyle(active ? Theme.accent : Theme.text.opacity(0.85))
            .background(Circle().fill(active ? Theme.accent.opacity(0.16) : Theme.elevated))
            .overlay(Circle().strokeBorder(active ? Theme.accent.opacity(0.5) : Theme.borderStrong, lineWidth: 1))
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
    @ViewBuilder func sheetBackground() -> some View {
        if #available(iOS 26.0, *) {
            self
        } else {
            self.background(Theme.background)
        }
    }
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
