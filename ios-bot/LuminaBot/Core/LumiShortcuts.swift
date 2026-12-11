import AppIntents

/// What Siri, Spotlight, the Shortcuts app and the Action Button offer.
/// iOS doesn't let an app use its own wake word, so "Hey Lumi" on its own
/// can't work; these phrases go through "Hey Siri" and must name the app.
/// The Thai phrases are in AppShortcuts.xcstrings.
struct LumiShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: StartLumiCallIntent(),
            phrases: [
                "Talk to Lumi in \(.applicationName)",
                "Call Lumi in \(.applicationName)",
                "Hey Lumi in \(.applicationName)",
                "Start a call in \(.applicationName)"
            ],
            shortTitle: "Talk to Lumi",
            systemImageName: "waveform.circle.fill"
        )
    }

    static let shortcutTileColor: ShortcutTileColor = .purple
}
