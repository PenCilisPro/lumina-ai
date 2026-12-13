import SwiftUI

/// The short branded moment after the system launch screen.
///
/// The launch screen (Info.plist UILaunchScreen) is the frosted glass moon
/// from the app icon, centred on black. This view starts as exactly that
/// picture, in the same place and size, so the hand-off can't be seen. Then
/// the moon's glow brightens, a light sheen crosses the glass, and the moon
/// opens out into the app. The app is already built and loading underneath,
/// and taps go straight through, so it never holds the app up: it plays for
/// just under a second. Reduce Motion: a plain fade.
struct LaunchSplash: View {
    var onFinish: () -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion

    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.

    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }
    @State private var glow = false
    @State private var sheen: CGFloat = -1
    @State private var leaving = false

    /// The LaunchMoon image's size in points. The launch screen shows it at
    /// this size, so it must stay the same here.
    static let size: CGFloat = 200

    /// Off in screenshot mode, so screenshots and recordings start on their
    /// screen, except for the "launch" screen that records this one.
    static var shouldShow: Bool { !DemoMode.isOn || DemoMode.screen == "launch" }

    var body: some View {
        let size = Self.size
        ZStack {
            Color.black
            ZStack {
                // A soft copy behind the moon, for the glow.
                moon(size)
                    .blur(radius: 22)
                    .scaleEffect(glow ? 1.08 : 1)
                    .opacity(glow ? 0.85 : 0)
                moon(size)
                // Light crossing the frosted glass, only where the moon is.
                LinearGradient(colors: [.clear, .white.opacity(0.5), .clear],
                               startPoint: .leading, endPoint: .trailing)
                    .frame(width: size * 0.4, height: size * 1.6)
                    .rotationEffect(.degrees(22))
                    .offset(x: sheen * size)
                    .blendMode(.plusLighter)
                    .mask(
                        // The glass only, not its glow (LaunchMoonMask).
                        Image("LaunchMoonMask").resizable().frame(width: size, height: size)
                    )
                    .opacity(reduceMotion ? 0 : 1)
            }
            .frame(width: size, height: size)
            .scaleEffect(leaving && !reduceMotion ? 1.2 : 1)
        }
        .opacity(leaving ? 0 : 1)
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .task { await play() }
    }

    private func moon(_ size: CGFloat) -> some View {
        Image("LaunchMoon")
            .resizable()
            .interpolation(.high)
            .frame(width: size, height: size)
    }

    private func play() async {
        if reduceMotion {
            try? await Task.sleep(for: .milliseconds(300))
            withAnimation(.easeOut(duration: 0.3)) { leaving = true }
            try? await Task.sleep(for: .milliseconds(320))
            onFinish()
            return
        }
        withAnimation(.easeOut(duration: 0.45)) { glow = true }
        withAnimation(.easeInOut(duration: 0.65).delay(0.05)) { sheen = 1 }
        try? await Task.sleep(for: .milliseconds(560))
        withAnimation(.easeIn(duration: 0.34)) { leaving = true }
        try? await Task.sleep(for: .milliseconds(360))
        onFinish()
    }
}
