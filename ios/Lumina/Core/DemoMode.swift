import Foundation

/// Screenshot mode, for the iOS screenshots workflow
/// (.github/workflows/ios-screenshots.yml). Debug builds only.
///
/// Launched with `-LuminaDemo YES`, the app skips sign-in with a stand-in
/// session, shows sample chats held in memory (nothing is written to disk
/// and nothing syncs), and opens the screen named by `-LuminaScreen`:
/// welcome, chat, chat-memory (a reply with "Memory updated" under it),
/// chat-waiting (a message waiting for a connection),
/// drawer, settings, settings-memory, attach or models, or in Lumina Code:
/// code, code-add (the + sheet), code-connectors, code-skills, code-market
/// code-model, code-vm (a VM command waiting for Allow) or code-vm-screen (the VM screen sheet over it); in Creations: creations, creations-page, creations-doc or
/// creations-images; library, library-images, library-image,
/// library-connectors, library-skills,
/// library-market, or get-bot; for the animation recordings
/// (ios/scripts/animations.sh), anim-tabs, anim-chips, anim-plus, anim-send
/// or anim-copy, which play the animation a few times on their own; launch
/// (the start-up splash, ios/scripts/launch.sh; the splash is off on every
/// other screen). `-set.theme light` picks the theme, as the Settings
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
        // chat-memory: a reply after which Lumina saved something to memory.
        var remembered = ChatMessage(role: .assistant, content: """
        Ten minutes a day is plenty if it's the same ten every day:

        1. **3 min:** review yesterday's flashcards.
        2. **4 min:** five new N4 words, said out loud.
        3. **3 min:** read one short graded story.

        July is about 28 weeks away, so that's roughly 700 new words by the exam.
        """)
        remembered.memoryUpdated = true
        // chat-waiting: a message written without a connection.
        var waiting = ChatMessage(role: .assistant, content: "")
        waiting.replyId = "demo-waiting"
        waiting.pending = "queued"
        let first = screen == "chat-waiting"
            ? conv(chatID, "Packing for Chiang Mai", ago: hour / 60, [
                ChatMessage(role: .user, content: "What should I pack for three days in Chiang Mai in January?"), waiting
            ])
            : screen == "chat-memory"
            ? conv(chatID, "Daily Japanese routine", ago: hour / 6, [
                ChatMessage(role: .user, content: "I'm learning Japanese and I take the JLPT N4 in July. Give me a 10-minute daily routine."),
                remembered
            ])
            : conv(chatID, "Debounce a search input", ago: hour / 6, [
                ChatMessage(role: .user, content: "How do I debounce a search box in vanilla JS?"),
                answer
            ])
        return [
            first,
            conv("demo-trip", "Plan a 3-day trip to Chiang Mai", ago: 2 * hour),
            conv("demo-page", "Landing page for a coffee shop", ago: 5 * hour, [
                ChatMessage(role: .user, content: "Make a simple landing page for my coffee shop, Slow Pour."),
                ChatMessage(role: .assistant, content: pageAnswer)
            ]),
            conv("demo-script", "Rename photos by date", ago: 9 * hour, [
                ChatMessage(role: .user, content: "Write a script that renames my photos by the date they were taken."),
                ChatMessage(role: .assistant, content: scriptAnswer)
            ]),
            conv("demo-plan", "Two-week study plan for finals", ago: 30 * hour, [
                ChatMessage(role: .user, content: "Write me a two-week study plan for finals: maths, physics and English."),
                ChatMessage(role: .assistant, content: planAnswer)
            ]),
            conv("demo-notes", "Summarise chapter 4 notes", ago: 26 * hour),
            conv("demo-grid", "Fix a CSS grid overflow", ago: 80 * hour),
            conv("demo-quiz", "Thai football quiz ideas", ago: 120 * hour)
        ]
    }

    // Sample replies for the Creations screenshots: a page, a script and a
    // document, as Lumina would write them in a chat.

    static let pageAnswer = """
    Here's a one-file page you can open in any browser:

    ```html
    <!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Slow Pour Coffee</title>
      <style>
        body { margin: 0; font-family: -apple-system, system-ui, sans-serif; background: #faf6f0; color: #2b211a; }
        header { padding: 56px 24px 40px; text-align: center; }
        .tag { display: inline-block; background: #c0763a; color: #fff; border-radius: 99px; padding: 4px 12px; font-size: 13px; }
        h1 { font-size: 40px; margin: 16px 0 8px; }
        p { color: #6b5a4c; line-height: 1.5; }
        a.cta { display: inline-block; margin-top: 20px; background: #2b211a; color: #fff; padding: 14px 24px; border-radius: 12px; text-decoration: none; }
        .menu { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding: 0 24px 48px; }
        .menu div { background: #fff; border-radius: 16px; padding: 16px; box-shadow: 0 1px 3px rgba(0,0,0,.06); }
        .menu b { display: block; } .menu span { color: #c0763a; }
      </style>
    </head>
    <body>
      <header>
        <span class="tag">Open 7am to 4pm</span>
        <h1>Coffee worth slowing down for</h1>
        <p>Single-origin pour-overs, fresh pastries and a quiet corner to read.</p>
        <a class="cta" href="#menu">See the menu</a>
      </header>
      <section class="menu" id="menu">
        <div><b>Pour-over</b><span>$4.50</span></div>
        <div><b>Flat white</b><span>$4.00</span></div>
        <div><b>Iced oat latte</b><span>$5.00</span></div>
        <div><b>Banana bread</b><span>$3.50</span></div>
      </section>
    </body>
    </html>
    ```

    Change the prices and opening hours in the HTML and it's ready to put online.
    """

    static let scriptAnswer = """
    This reads each photo's date from its EXIF data and renames it, skipping files without one:

    ```python
    from pathlib import Path
    from PIL import Image

    def taken(path):
        exif = Image.open(path).getexif()
        stamp = exif.get(36867) or exif.get(306)
        return stamp.replace(":", "-").replace(" ", "_") if stamp else None

    for photo in sorted(Path("Photos").glob("*.jpg")):
        name = taken(photo)
        if name:
            photo.rename(photo.with_name(f"{name}.jpg"))
            print("renamed", photo.name, "->", name)
    ```
    """

    static let planAnswer = """
    # Two-week finals plan

    Three subjects, fourteen days. Each day has two focused blocks and one short review, so nothing gets left until the last night.

    ## Week 1: understand

    - **Mon to Wed:** maths. Work through every past paper topic once, and mark the ones that feel shaky. Finish each day with ten minutes of flash cards.
    - **Thu and Fri:** physics. Redo the worked examples from class without looking, then check them. Write each formula you forget on one sheet.
    - **Sat:** English. Reread the two set texts and write a one-page summary of each theme, with three quotes you can use.
    - **Sun:** rest in the morning, then a light review of the week's shaky topics.

    ## Week 2: practise

    - **Mon to Thu:** one timed past paper a day, rotating subjects. Mark it the same evening and redo every question you dropped marks on.
    - **Fri:** your weakest subject only. Short sessions of twenty-five minutes with five-minute breaks.
    - **Sat:** English essay plans: five plans in fifteen minutes each, no full essays.
    - **Sun:** read your formula sheet and quote list once, pack your bag, and sleep early.

    ## Every day

    Sleep at least eight hours, keep your phone in another room during study blocks, and eat a proper breakfast on exam days. If a day goes badly, move the block to Sunday instead of skipping it.
    """
}
