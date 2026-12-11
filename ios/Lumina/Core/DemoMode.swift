import Foundation

/// Screenshot mode, for the iOS screenshots workflow
/// (.github/workflows/ios-screenshots.yml). Debug builds only.
///
/// Launched with `-LuminaDemo YES`, the app skips sign-in with a stand-in
/// session, shows sample chats held in memory (nothing is written to disk
/// and nothing syncs), and opens the screen named by `-LuminaScreen`:
/// welcome, chat, drawer, settings, attach or models, or in Lumina Code:
/// code, code-add (the + sheet), code-connectors, code-skills, code-market
/// or code-model. `-set.theme light` picks the theme, as the Settings
/// screen would; `-set.codeSkill <id>` turns a skill on in Code.
enum DemoMode {
    static let isOn: Bool = {
        #if DEBUG
        return UserDefaults.standard.bool(forKey: "LuminaDemo")
        #else
        return false
        #endif
    }()

    static var screen: String { isOn ? (UserDefaults.standard.string(forKey: "LuminaScreen") ?? "chat") : "" }

    static let chatID = "demo-debounce"

    /// Not a real token: every network call with it fails quietly.
    static var session: AuthSession {
        AuthSession(accessToken: "demo", refreshToken: "demo", expiresAt: .distantFuture,
                    email: "alex@example.com", name: "Alex")
    }

    static var conversations: [Conversation] {
        let now = Date().millis
        let hour: Millis = 3_600_000
        func conv(_ id: String, _ title: String, ago: Millis, _ messages: [ChatMessage] = []) -> Conversation {
            var c = Conversation(id: id, title: title)
            c.createdAt = now - ago
            c.updatedAt = now - ago
            c.messages = messages.isEmpty
                ? [ChatMessage(role: .user, content: title), ChatMessage(role: .assistant, content: "Sure.")]
                : messages
            return c
        }
        var answer = ChatMessage(role: .assistant, content: """
        Wait until the person stops typing, then search once. A short timer does it:

        ```javascript
        function debounce(fn, ms = 250) {
          let t;
          return (...args) => {
            clearTimeout(t);
            t = setTimeout(() => fn(...args), ms);
          };
        }
        ```

        | Delay | Feels | Use for |
        | --- | --- | --- |
        | 100 ms | Instant | Filters |
        | 250 ms | Snappy | Search |
        | 500 ms | Calm | API calls |

        **Tip:** pair it with an `AbortController` so a slow request never overwrites a newer one.
        """)
        answer.reasoning = "The user wants a debounced search box in plain JavaScript."
        answer.thinkMs = 3000
        return [
            conv(chatID, "Debounce a search input", ago: hour / 6, [
                ChatMessage(role: .user, content: "How do I debounce a search box in vanilla JS?"),
                answer
            ]),
            conv("demo-trip", "Plan a 3-day trip to Chiang Mai", ago: 2 * hour),
            conv("demo-notes", "Summarise chapter 4 notes", ago: 26 * hour),
            conv("demo-grid", "Fix a CSS grid overflow", ago: 80 * hour),
            conv("demo-quiz", "Thai football quiz ideas", ago: 120 * hour)
        ]
    }
}
