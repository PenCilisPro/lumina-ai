import SwiftUI

/// The signed-out screen: the glass moon from the launch screen and the app
/// icon, close up, with Google and email under it (Views/SignIn.swift).
struct AuthView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The launch screen's moon opens out into this one (LaunchSplash).
    @State private var settled = false

    var body: some View {
        WelcomeScreen(title: "Ask anything",
                      asks: ["Explain black holes simply", "Quiz me on photosynthesis", "Make a study plan for my exam"],
                      signInTitle: "Sign in to Lumina") {
            GeometryReader { geo in
                // Wide enough that the crescent runs off the top and left edges.
                let side = max(geo.size.width * 1.9, geo.size.height * 0.86)
                Image("NightMoon")
                    .resizable()
                    .interpolation(.high)
                    .frame(width: side, height: side)
                    .scaleEffect(settled || reduceMotion ? 1 : 0.82)
                    .position(x: geo.size.width * 0.52, y: geo.size.height * 0.3)
            }
        }
        .task {
            guard !DemoMode.isOn else { settled = true; return }
            try? await Task.sleep(for: .milliseconds(500))   // under the splash until then
            withAnimation(.spring(response: 1.1, dampingFraction: 0.9)) { settled = true }
        }
    }
}
