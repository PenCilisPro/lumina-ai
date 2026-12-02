import SwiftUI

/// The website's dark "glass" look (css/themes.css, css/glass.css),
/// translated to SwiftUI so the app matches the mobile web app.
enum Theme {
    static let app = Color(hex: 0x171717)          // --bg-app
    static let background = Color(hex: 0x212121)   // --bg-primary
    static let surface = Color(hex: 0x2f2f2f)      // --bubble (flat themes)
    static let text = Color(hex: 0xececec)         // --text-primary
    static let textSecondary = Color(hex: 0xb4b4b4)
    static let muted = Color(hex: 0x9b9b9b)
    static let codeBackground = Color(hex: 0x0d0d0d)
    static let accent = Color(hex: 0x3b82f6)       // --accent-primary
    static let accentSecondary = Color(hex: 0x8b5cf6)
    static let elevated = Color.white.opacity(0.055)
    static let hover = Color.white.opacity(0.09)
    static let edge = Color.white.opacity(0.10)    // --glass-edge
    static let rim = Color.white.opacity(0.22)     // --glass-rim
    static let borderStrong = Color.white.opacity(0.17)

    static let gradient = LinearGradient(colors: [Color(hex: 0x5b8cff), accentSecondary],
                                         startPoint: .topLeading, endPoint: .bottomTrailing)

    /// The user's bubble: accent mixed into the glass tint.
    static let bubble = Color(hex: 0x23314d).opacity(0.92)
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xff) / 255,
                  green: Double((hex >> 8) & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255)
    }
}

/// The soft blue/purple glow behind everything (body::before on the web).
struct AmbientBackground: View {
    @State private var drift = false

    var body: some View {
        GeometryReader { geo in
            let m = max(geo.size.width, geo.size.height)
            ZStack {
                Theme.app
                RadialGradient(colors: [Theme.accent.opacity(0.38), .clear], center: .topLeading,
                               startRadius: 0, endRadius: m * 0.6 * 0.6)
                    .scaleEffect(x: 1.2, y: 1, anchor: .topLeading)
                RadialGradient(colors: [Theme.accentSecondary.opacity(0.34), .clear],
                               center: UnitPoint(x: 1, y: 0.18), startRadius: 0, endRadius: m * 0.55 * 0.62)
                RadialGradient(colors: [Theme.accent.opacity(0.26), .clear],
                               center: UnitPoint(x: 0.4, y: 1.1), startRadius: 0, endRadius: m * 0.7 * 0.64)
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

/// Frosted glass: blur of what's behind, a dark tint, a 1px edge and a
/// bright top rim (the web's .topbar / .composer / .tabbar).
struct Glass<S: InsettableShape>: ViewModifier {
    let shape: S
    var tint: Double = 0.52

    func body(content: Content) -> some View {
        content
            .background {
                shape.fill(.ultraThinMaterial)
                    .environment(\.colorScheme, .dark)
                shape.fill(Theme.background.opacity(tint))
                shape.fill(LinearGradient(colors: [Color.white.opacity(0.08), .clear],
                                          startPoint: .top, endPoint: .center))
            }
            .overlay {
                shape.strokeBorder(Theme.edge, lineWidth: 1)
                shape.strokeBorder(LinearGradient(colors: [Theme.rim, .clear], startPoint: .top, endPoint: .init(x: 0.5, y: 0.25)),
                                   lineWidth: 1)
            }
            .clipShape(shape)
            .shadow(color: .black.opacity(0.28), radius: 18, y: 10)
    }
}

extension View {
    func glass<S: InsettableShape>(_ shape: S, tint: Double = 0.52) -> some View {
        modifier(Glass(shape: shape, tint: tint))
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
}
