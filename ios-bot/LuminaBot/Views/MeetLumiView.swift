import SwiftUI

/// "Meet Lumi": a one-time hello from the app's character, so the first
/// thing people see is who they're talking to and not a page of settings.
struct MeetLumiView: View {
    let lumi: Companion
    var onDone: () -> Void

    @State private var mood: Mood = .idle

    var body: some View {
        VStack(spacing: 18) {
            Spacer(minLength: 8)
            AvatarView(companion: lumi, mood: mood, size: 220)
            VStack(spacing: 6) {
                Text("Hi, I'm Lumi")
                    .font(.system(size: 28, weight: .bold))
                Text("A little moon who lives in your phone.")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.textSecondary)
            }
            VStack(alignment: .leading, spacing: 14) {
                line("sparkles", "I notice the small stuff you tell me and bring it back up later.")
                line("star", "Finish something and it's one more star. I keep count.")
                line("moon.zzz", "I'm a night owl, so I'm around when the day gets quiet.")
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card()
            .padding(.horizontal, 20)
            Spacer(minLength: 8)
            Button {
                Feedback.tap()
                onDone()
            } label: {
                Text("Hi, Lumi")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 15)
                    .background(Theme.accent, in: Capsule())
                    .foregroundStyle(.white)
            }
            .buttonStyle(PressableStyle())
            .padding(.horizontal, 20)
            Text("Prefer someone else? Pick another companion or make your own any time.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
                .padding(.bottom, 8)
        }
        .task {
            try? await Task.sleep(for: .milliseconds(700))
            mood = .happy
            try? await Task.sleep(for: .seconds(1.6))
            mood = .idle
        }
    }

    private func line(_ icon: String, _ text: LocalizedStringKey) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.accent)
                .frame(width: 22)
            Text(text)
                .font(.system(size: 15))
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
