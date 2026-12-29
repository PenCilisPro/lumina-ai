import SwiftUI

/// The signed-out screen: Lumi, awake after the launch screen, with Google
/// and email underneath (Shared/SignIn.swift, the same as the main app's).
struct AuthView: View {
    @State private var mood: Mood = .idle

    var body: some View {
        WelcomeScreen(title: "Hi, I'm Lumi",
                      subtitle: "Your companion that keeps your day on track.",
                      signInTitle: "Sign in with your Lumina account") {
            GeometryReader { geo in
                AvatarView(companion: Companion.presets[0], mood: mood, size: min(geo.size.width * 0.86, 380), onNight: true)
                    .position(x: geo.size.width / 2, y: geo.size.height * 0.31)
            }
        }
        .task {
            guard !DemoMode.isOn else { mood = .happy; return }
            try? await Task.sleep(for: .seconds(1.4))
            mood = .happy
            try? await Task.sleep(for: .seconds(1.8))
            mood = .idle
        }
    }
}
