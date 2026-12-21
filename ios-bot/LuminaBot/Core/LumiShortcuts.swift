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
        AppShortcut(
            intent: AskLumiIntent(),
            phrases: [
                "Ask Lumi in \(.applicationName)",
                "Message Lumi in \(.applicationName)"
            ],
            shortTitle: "Ask Lumi",
            systemImageName: "bubble.left.and.text.bubble.right.fill"
        )
        AppShortcut(
            intent: StartJobIntent(),
            phrases: [
                "Give Lumi a job in \(.applicationName)",
                "Start a job in \(.applicationName)",
                "Have Lumi work on something in \(.applicationName)"
            ],
            shortTitle: "Give Lumi a Job",
            systemImageName: "briefcase.fill"
        )
        AppShortcut(
            intent: JobStatusIntent(),
            phrases: [
                "What's Lumi working on in \(.applicationName)",
                "Check my jobs in \(.applicationName)"
            ],
            shortTitle: "Check Jobs",
            systemImageName: "list.bullet.clipboard"
        )
    }

    static let shortcutTileColor: ShortcutTileColor = .purple
}

/// How "Ask Lumi" reaches the chat. The intent runs in the app's process
/// (`openAppWhenRun`), so a notification is enough.
enum LumiAskBridge {
    static let ask = Notification.Name("luminabot.ask")
    /// A message that arrived before the screen was listening (cold start).
    @MainActor static var pending: String? = nil
}

/// "Hey Siri, ask Lumi in Lumina Bot", or a step in any shortcut: opens
/// Lumina Bot and sends the text to your active companion, as if you typed
/// it. Use it at the end of your own shortcuts to hand Lumi something from
/// another app (a copied text, a note, a calendar event's details).
struct AskLumiIntent: AppIntent {
    static let title: LocalizedStringResource = "Ask Lumi"
    static let openAppWhenRun = true

    @Parameter(title: "Message", requestValueDialog: "What should I ask Lumi?")
    var message: String

    @MainActor
    func perform() async throws -> some IntentResult {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return .result() }
        LumiAskBridge.pending = String(text.prefix(4000))
        NotificationCenter.default.post(name: LumiAskBridge.ask, object: nil)
        return .result()
    }
}
