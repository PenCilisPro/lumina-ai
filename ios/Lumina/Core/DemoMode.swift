import Foundation

/// Screenshot mode, for the iOS screenshots workflow
/// (.github/workflows/ios-screenshots.yml). Debug builds only.
///
/// Launched with `-LuminaDemo YES`, the app skips sign-in with a stand-in
/// session, shows sample chats held in memory (nothing is written to disk
/// and nothing syncs), and opens the screen named by `-LuminaScreen`:
/// welcome, chat, chat-memory (a reply with "Memory updated" under it),
/// chat-waiting (a message waiting for a connection),
/// chat-jobs-ask, chat-jobs-steps and chat-jobs-left (questions before a job, its checklist while it's written, and one
/// cut short; each also with -thai), code-vm-ask and code-vm-steps (the same in Lumina Code),
/// chat-activity (searches and commands under way), chat-activity-open (the
/// rows opened), context, context-ring, context-mark, context-summary, context-working and
/// context-run (the context window: what fills it, the ring, and /compact), chat-command (a command waiting for Allow), chat-file-open (that PDF opened), chat-files (a
/// PDF, a CSV and an image made in the chat), mic (dictating), call,
/// call-listening, call-demo or call-menu (talking with Lumi; the + menu on
/// a call), drawer, settings, settings-memory, attach (the + menu),
/// attach-more, attach-skills, attach-ultra (Ultra Brain), models (the model
/// list), models-effort, models-more, chat-typing, plugins (the marketplace),
/// plugins-connected or plugins-search, or in Lumina Code:
/// code, code-add (the + menu), code-context, code-chat (a finished reply), code-talk (talking),
/// code-model, code-vm (a VM command waiting for Allow) or code-vm-screen (the VM screen sheet over it); in Creations: creations, creations-page, creations-doc or
/// creations-images; library, library-images, library-image,
/// library-skills or get-bot; for the animation recordings
/// (ios/scripts/animations.sh), anim-tabs, anim-chips, anim-plus, anim-focus
/// (the message box opening), anim-ultra (up to Ultra Brain), anim-send
/// or anim-copy, which play the animation a few times on their own; launch
/// (the start-up splash, ios/scripts/launch.sh; the splash is off on every
/// other screen); lock (the Face ID lock's cover), lock-live (the same with
/// iOS's real prompt), settings-lock, read-aloud (a reply being read),
/// icon-live (changes the app icon for real) or selftest (Core/SelfTest.swift,
/// prints and quits). `-set.theme light` picks the theme, as the Settings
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
    /// nil on the signed-out screens (signin, signin-email, signin-password,
    /// signin-new, signin-sent), so those show.
    static var session: AuthSession? {
        if screen.hasPrefix("signin") { return nil }
        return AuthSession(accessToken: "demo", refreshToken: "demo", expiresAt: .distantFuture,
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
        let activity = activityMessages
        let packing = conv(chatID, "Packing for Chiang Mai", ago: hour / 60, [
            ChatMessage(role: .user, content: "What should I pack for three days in Chiang Mai in January?"), waiting
        ])
        let first = screen == "chat-waiting"
            ? packing
            : screen.hasPrefix("context")
            ? conv(chatID, "Debounce a search input", ago: hour / 6, contextMessages(answer))
            : !activity.isEmpty
            ? conv(chatID, activityTitle, ago: hour / 60, activity)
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

    /// A long chat with a file, for the context screens; context-mark and
    /// context-summary are the same chat after /compact.
    private static func contextMessages(_ answer: ChatMessage) -> [ChatMessage] {
        var list: [ChatMessage] = []
        for i in 0..<24 {
            var ask = ChatMessage(role: .user, content: "How do I debounce a search box in vanilla JS? Step \(i + 1), please.")
            if i == 3 {
                var notes = Attachment(id: "demo-notes-pdf", kind: .pdf, name: "search-notes.pdf", thumb: "")
                notes.pages = 48
                notes.tokens = 31_000
                ask.attachments = [notes]
            }
            var reply = answer
            reply.id = newID()
            reply.content += String(repeating: " It waits for a pause, then searches once.", count: 60)
            if i == 23 { reply.content = answer.content }
            list += [ask, reply]
        }
        guard ["context-mark", "context-summary"].contains(screen) else { return list }
        var mark = ChatMessage(role: .assistant, content: "**What you're doing:** a debounced search box in plain JavaScript.\n\n- Wait 250 ms after the last key.\n- Cancel the older request.\n\n**Next:** test it on a slow connection.")
        mark.compact = true
        mark.was = 49_300
        mark.now = 48
        return list + [mark]
    }

    /// Whether the last reply on this screen is still being written.
    static var streamsReply: Bool { ["chat-activity", "chat-command", "chat-jobs-steps", "chat-jobs-steps-thai"].contains(screen) }
    private static var activityTitle: String { screen.hasPrefix("chat-file") || screen.hasPrefix("chat-jobs") ? "Chiang Mai weekend" : screen.hasPrefix("call") ? "Dinner ideas" : "Is my site up?" }

    /// The chats behind the activity rows, file cards and call screenshots.
    private static var activityMessages: [ChatMessage] {
        func ran(_ kind: ActivityStep.Kind, _ subject: String, _ seconds: Int, _ detail: String? = nil, at: Int = 0) -> ActivityStep {
            var s = ActivityStep(kind: kind, state: .done, subject: subject, detail: detail, at: at)
            s.ms = seconds * 1000
            return s
        }
        switch screen {
        case "chat-activity", "chat-activity-open", "chat-command":
            let intro = "Vercel's status page shows no incidents today. I'll check your site from your own computer too."
            var reply = ChatMessage(role: .assistant, content: intro + "\n\n")
            var search = ran(.search, "vercel status today", 3)
            search.links = [.init(title: "Vercel Status", url: "https://www.vercel-status.com"),
                            .init(title: "Incident history", url: "https://www.vercel-status.com/history")]
            let after = reply.content.count
            var check = ActivityStep(kind: .command, subject: "curl -sI https://lumina-ai-sooty-nine.vercel.app | head -3", at: after)
            if screen == "chat-command" {
                check.state = .waiting
                reply.steps = [search, check]
            } else if screen == "chat-activity" {
                check.startedAt -= 40_000
                reply.steps = [search, check]
            } else {
                check = ran(.command, check.subject, 46, "HTTP/2 200\ncontent-type: text/html; charset=utf-8\nserver: Vercel", at: after)
                reply.content += "Your site is up: it answered with 200 OK."
                reply.steps = [search, check]
            }
            return [ChatMessage(role: .user, content: "Is my website up? Check if Vercel has problems too"), reply]
        case "chat-files", "chat-file-open":
            var a = ChatMessage(role: .assistant, content: "Here's the plan as a PDF: two days, one easy hike and five coffee stops. The budget is in the CSV.")
            a.steps = [ran(.file, "chiang-mai-weekend.pdf", 14), ran(.file, "budget.csv", 3), ran(.image, "A misty mountain temple at sunrise", 9)]
            var picture = MadeFile(name: "demo-image-0.png", kind: .image, source: "A misty mountain temple at sunrise")
            picture.imageID = "demo-image-0"
            let csv = MadeFile(name: "budget.csv", kind: .text, source: "Item,Baht\nGuesthouse,1800\nFood and coffee,1400\nScooter,500\nTemple entry,100")
            var pdf = MadeFile(name: "chiang-mai-weekend.pdf", kind: .pdf, source: DocWriter.settle(planAnswer, name: "chiang-mai-weekend.pdf", said: "", past: []))
            pdf.pages = 2
            a.made = [pdf, csv, picture]
            return [ChatMessage(role: .user, content: "Make me a PDF plan for a Chiang Mai weekend, a budget file and a picture for the cover"), a]
        case let s where s.hasPrefix("chat-jobs"): return jobMessages
        case let s where s.hasPrefix("call"):
            return s == "call-demo" ? [
                ChatMessage(role: .user, content: "What can I make with eggs?"),
                ChatMessage(role: .assistant, content: "An omelette, a frittata, or fried rice if you have leftovers.")
            ] : [
                ChatMessage(role: .user, content: "What can I make with eggs?"),
                ChatMessage(role: .assistant, content: "An omelette, a frittata, or fried rice if you have leftovers."),
                said(.user, "What should I cook tonight with eggs and rice?"),
                said(.assistant, "Egg fried rice. Use cold rice, a hot pan, and add the soy sauce at the very end. Want the steps in the chat?")
            ]
        default:
            return []
        }
    }

    /// Questions before a job, and the checklist of a long one (Jobs.swift).
    private static var jobMessages: [ChatMessage] {
        let thai = screen.hasSuffix("-thai")
        let want = ChatMessage(role: .user, content: thai ? "ช่วยวางแผนเที่ยวเชียงใหม่หน่อย" : "Plan a weekend in Chiang Mai for me")
        let ask = ChatMessage(role: .assistant, content: thai
            ? "ได้เลย ขอถามสั้นๆ ก่อนนะ\n\n```ask\nQ: ไปกับใคร\n- คนเดียว\n- แฟนหรือเพื่อน: กินดื่มสองคน\n- ครอบครัว: เดินน้อยลง พักบ่อยขึ้น\n\nQ: อยากได้ทริปแบบไหน (pick any)\n- ของกิน\n- ธรรมชาติ\n- วัด\n\nQ: งบประมาณเท่าไหร่\n- ประหยัด\n- กลางๆ\n```"
            : "Happy to. A few quick questions first.\n\n```ask\nQ: Who is coming?\n- Just me\n- Two of us: dinners and slow mornings\n- The family: less walking, more breaks\n\nQ: What matters most? (pick any)\n- Food\n- Nature\n- Temples\n\nQ: What's the budget?\n- Keep it cheap\n- Somewhere in the middle\n```")
        if screen.hasPrefix("chat-jobs-ask") { return [want, ask] }
        let said = ChatMessage(role: .user, content: thai ? "ไปกับใคร → แฟนหรือเพื่อน\nอยากได้ทริปแบบไหน → ของกิน, ธรรมชาติ\nงบประมาณเท่าไหร่ → กลางๆ"
            : "Who is coming? → Two of us\nWhat matters most? → Food, Nature\nWhat's the budget? → Somewhere in the middle")
        var work = ChatMessage(role: .assistant, content: thai
            ? "```steps\n- เลือกย่านที่พัก\n- วันเสาร์\n- วันอาทิตย์\n- รวมค่าใช้จ่าย\n```\n\n[[step 1]]\n### ที่พัก\nพักแถวนิมมาน เดินไปร้านกาแฟและร้านอาหารได้ คืนละประมาณ 1,500 บาท\n\n[[step 2]]\n### วันเสาร์\nเช้าเดินป่าเส้นทางม่อนแจ่ม เที่ยงกินข้าวซอย บ่ายพักที่คาเฟ่ริมน้ำ"
            : "```steps\n- Pick the area\n- Saturday\n- Sunday\n- Add up the cost\n```\n\n[[step 1]]\n### Where to stay\nNimman. You can walk to coffee and dinner, and rooms are about 1,500 baht a night.\n\n[[step 2]]\n### Saturday\nA short hike at Mon Cham in the morning, khao soi for lunch, and a cafe by the river")
        if screen.hasPrefix("chat-jobs-left") { work.cut = true }
        return [want, ask, said, work]
    }

    /// Something said while talking to Lumi: it shows the voice icon.
    private static func said(_ role: ChatMessage.Role, _ text: String) -> ChatMessage {
        var m = ChatMessage(role: role, content: text)
        m.voice = true
        return m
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
