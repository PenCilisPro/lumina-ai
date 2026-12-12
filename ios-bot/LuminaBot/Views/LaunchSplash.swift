import SwiftUI

/// Lumi waking up: the short branded moment after the system launch screen.
///
/// The launch screen (LuminaBot-Info.plist UILaunchScreen) is Lumi's moon
/// from the app icon with the face left off, centred on black. This view
/// starts as exactly that picture, then draws the face on top: the eyes
/// open, the smile draws in, Lumi gives a little hop, blinks once and the
/// moon opens out into the app. The app is already loading underneath and
/// taps go straight through, so it never holds the app up (about 1.2 s).
/// Reduce Motion: the face fades in, then a plain fade.
struct LaunchSplash: View {
    var onFinish: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var eyes: CGFloat = 0.05   // vertical scale: shut to open
    @State private var faceOn = false
    @State private var smile: CGFloat = 0
    @State private var hop = false
    @State private var leaving = false

    /// The LaunchLumi image's size in points. The launch screen shows it at
    /// this size, so it must stay the same here.
    static let size: CGFloat = 180
    /// LaunchLumi is an 800 px square cut from the 1024 px icon; the face
    /// below is placed in those pixels, where the icon has it.
    private static let art: CGFloat = 800

    /// Off in screenshot mode, so screenshots start on their screen, except
    /// for the "launch" screen that records this one.
    static var shouldShow: Bool { !DemoMode.isOn || DemoMode.screen == "launch" }

    var body: some View {
        let size = Self.size
        ZStack {
            Color.black
            ZStack(alignment: .topLeading) {
                Image("LaunchLumi")
                    .resizable()
                    .interpolation(.high)
                    .frame(width: size, height: size)
                face(scale: size / Self.art)
            }
            .frame(width: size, height: size)
            .offset(y: hop ? -10 : 0)
            .rotationEffect(.degrees(hop ? -5 : 0))
            .scaleEffect(leaving && !reduceMotion ? 1.18 : 1)
        }
        .opacity(leaving ? 0 : 1)
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .task { await play() }
    }

    /// Eyes and smile as in the icon, in its pixels (origin 105, 98).
    private func face(scale k: CGFloat) -> some View {
        let glow = Color(red: 0.78, green: 0.72, blue: 1.0)
        return ZStack(alignment: .topLeading) {
            eye(cx: 474 - 105, cy: 493 - 98, w: 52, h: 78, k: k)
            eye(cx: 694.5 - 105, cy: 483 - 98, w: 51, h: 76, k: k)
            SmilePath(from: CGPoint(x: (551 - 105) * k, y: (522 - 98) * k),
                      to: CGPoint(x: (623 - 105) * k, y: (522 - 98) * k),
                      control: CGPoint(x: (587 - 105) * k, y: (560 - 98) * k))
                .trim(from: 0.5 - smile / 2, to: 0.5 + smile / 2)
                .stroke(Color.white, style: StrokeStyle(lineWidth: 22 * k, lineCap: .round))
        }
        .frame(width: Self.size, height: Self.size, alignment: .topLeading)
        .shadow(color: glow.opacity(0.9), radius: 3)
        .shadow(color: glow.opacity(0.6), radius: 8)
        .opacity(faceOn ? 1 : 0)
    }

    private func eye(cx: CGFloat, cy: CGFloat, w: CGFloat, h: CGFloat, k: CGFloat) -> some View {
        Capsule()
            .fill(Color.white)
            .frame(width: w * k, height: h * k)
            .scaleEffect(x: 1, y: eyes, anchor: .center)
            .position(x: cx * k, y: cy * k)
    }

    private func play() async {
        if reduceMotion {
            eyes = 1
            smile = 1
            withAnimation(.easeOut(duration: 0.25)) { faceOn = true }
            try? await Task.sleep(for: .milliseconds(650))
            withAnimation(.easeOut(duration: 0.3)) { leaving = true }
            try? await Task.sleep(for: .milliseconds(320))
            onFinish()
            return
        }
        try? await Task.sleep(for: .milliseconds(80))
        withAnimation(.easeOut(duration: 0.12)) { faceOn = true }
        withAnimation(.spring(response: 0.3, dampingFraction: 0.55)) { eyes = 1 }
        withAnimation(.easeOut(duration: 0.3).delay(0.1)) { smile = 1 }
        withAnimation(.spring(response: 0.22, dampingFraction: 0.6).delay(0.1)) { hop = true }
        withAnimation(.spring(response: 0.3, dampingFraction: 0.55).delay(0.32)) { hop = false }
        try? await Task.sleep(for: .milliseconds(520))
        // One blink.
        withAnimation(.easeIn(duration: 0.07)) { eyes = 0.1 }
        try? await Task.sleep(for: .milliseconds(80))
        withAnimation(.easeOut(duration: 0.1)) { eyes = 1 }
        try? await Task.sleep(for: .milliseconds(260))
        withAnimation(.easeIn(duration: 0.32)) { leaving = true }
        try? await Task.sleep(for: .milliseconds(340))
        onFinish()
    }
}

/// The smile: one curve, so it can be drawn in from the middle.
private struct SmilePath: Shape {
    let from: CGPoint, to: CGPoint, control: CGPoint
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: from)
        p.addQuadCurve(to: to, control: control)
        return p
    }
}
