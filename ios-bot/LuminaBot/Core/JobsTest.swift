import Foundation

/// Questions before a job and the checklist (Shared/Jobs.swift), for the jobs-…
/// screens of screenshot mode.
extension DemoMode {
    static func jobMessages(now: Date = Date()) -> [BotMessage] {
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        let thai = Locale.preferredLanguages.first?.hasPrefix("th") == true
        func say(_ en: String, _ th: String) -> String { thai ? th : en }
        func step(_ en: String, _ th: String, _ s: JobStep.State) -> JobStep { JobStep(title: say(en, th), state: s) }
        let want = say("help me plan mom's birthday dinner", "ช่วยวางแผนดินเนอร์วันเกิดแม่หน่อย")
        let mine = BotMessage(role: .user, text: want, raw: want, createdAt: ago(3))
        let intro = say("Ooh yes. Three quick things first.", "ได้เลย ขอถามสามข้อก่อนนะ")
        var asks = BotMessage(role: .assistant, text: intro, raw: intro, createdAt: ago(2))
        asks.ask = [
            JobQuestion(q: say("Where should it be?", "อยากจัดที่ไหน"), options: [
                .init(text: say("At home", "ที่บ้าน"), note: say("we cook, cosy and cheap", "ทำเอง อบอุ่น ประหยัด")),
                .init(text: say("A restaurant", "ร้านอาหาร"), note: say("nobody washes up", "ไม่ต้องล้างจาน")),
                .init(text: say("Outside", "ข้างนอก"), note: say("a picnic or the river", "ปิกนิกหรือริมแม่น้ำ"))
            ]),
            JobQuestion(q: say("How many people?", "มากี่คน"), options: [.init(text: "2 - 4"), .init(text: "5 - 8")]),
            JobQuestion(q: say("What does she love?", "แม่ชอบอะไร"), many: true, options: [.init(text: say("Seafood", "ซีฟู้ด")), .init(text: say("Cake", "เค้ก"))])
        ]
        if screen.hasPrefix("jobs-ask") { return [mine, asks] }

        let said = say("Where should it be? → At home\nHow many people? → 5 - 8\nWhat does she love? → Seafood, Cake",
                       "อยากจัดที่ไหน → ที่บ้าน\nมากี่คน → 5 - 8\nแม่ชอบอะไร → ซีฟู้ด, เค้ก")
        let answers = BotMessage(role: .user, text: said, raw: said, createdAt: ago(1))
        let writing = screen.hasPrefix("jobs-steps")
        let text = writing ? "" : say("Menu: steamed sea bass, prawn curry, and a coconut cake.\n\nShopping: fish and prawns on the morning of, the rest the day before.",
                                      "เมนู: ปลากะพงนึ่งมะนาว แกงกุ้ง แล้วก็เค้กมะพร้าว\n\nซื้อของ: ปลากับกุ้งซื้อเช้าวันงาน ที่เหลือซื้อวันก่อนหน้า")
        var reply = BotMessage(role: .assistant, text: text, raw: text, createdAt: ago(0.2))
        reply.jobSteps = [step("Pick the menu", "เลือกเมนู", .done), step("Shopping list", "รายการซื้อของ", .done),
                          step("Cooking times", "เวลาทำอาหาร", writing ? .now : .todo), step("A small surprise", "เซอร์ไพรส์เล็กๆ", .todo)]
        return [mine, asks, answers, reply]
    }
}

#if DEBUG
/// The same, with the app's own code and made-up replies. -BotScreen
/// jobs-selftest prints a line per check, then "SELFTEST PASS" or
/// "SELFTEST FAIL", and quits.
@MainActor
enum JobsTest {
    static func run(_ s: TaskTalkTest.Stores) async {
        var bad = 0
        func check(_ name: String, _ ok: Bool, _ got: Any = "") {
            if !ok { bad += 1 }
            print((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
        }
        let chat = s.chat, me = s.companions.active.id
        var script: [ReplyResult] = [], sent: [[String: Any]] = []
        ReplyRunner.scripted = { messages, _, _, _ in
            sent = messages
            try? await Task.sleep(for: .milliseconds(20))
            return script.isEmpty ? ReplyResult(text: "ok") : script.removeFirst()
        }
        func say(_ text: String, _ reply: ReplyResult, jobs: JobsLeft? = nil, voice: Bool = false) async -> BotMessage {
            script = [reply]
            chat.send(text, jobs: jobs, voice: voice, companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth, account: s.account)
            var n = 0
            for _ in 0..<400 where n < 5 {
                try? await Task.sleep(for: .milliseconds(20))
                n = chat.generating ? 0 : n + 1
            }
            return chat.messages(me).last ?? BotMessage(role: .user, text: "", raw: "")
        }
        func history() -> String { sent.compactMap { $0["content"] as? String }.joined(separator: "\n") }

        chat.demoSet([], in: me)
        let ask = "Sure! Two things first.\n\n```ask\nQ: ไปกี่วันคะ\n- Two days\n- A week: slower\n\nQ: What for? (pick any)\n- Food\n- Nature\n```"
        var m = await say("make me a pdf plan for Chiang Mai", ReplyResult(text: ask))
        check("questions become a card", m.ask?.count == 2 && m.ask?[1].many == true && m.text == "Sure! Two things first." && m.error == nil, m.text)
        check("a companion asks without khrap or kha", m.ask?[0].q == "ไปกี่วัน", m.ask?[0].q ?? "")
        check("they are there after a restart", (try? JSONEncoder().encode(m)).flatMap { try? JSONDecoder().decode(BotMessage.self, from: $0) } == m)
        m = await say("x", ReplyResult(text: "```ask\nQ: Which one?\n- This\n- That\n```"))
        check("questions alone aren't an empty reply", m.ask?.count == 1 && m.error == nil && m.text.isEmpty && !m.isLost)

        chat.demoSet([], in: me)
        _ = await say("make me a pdf plan for Chiang Mai", ReplyResult(text: ask))
        let steps = "```steps\n- Where to stay\n- Day one\n- Day two\n```\n\n"
        let half = ReplyResult(text: steps + "[[step 1]]\nStay near the old town, everything is close.\n[[step 2]]\nWat Umong in the morn", cut: true)
        m = await say("ไปกี่วัน → Two days", half)
        check("the model reads the questions it asked", history().contains("```ask") && history().contains("- A week: slower"))
        check("answers are still about a file", ChatStore.maxTokens(for: chat.messages(me)) == LuminaConfig.fileTokens)
        check("cut short: the step it was on stays open", m.jobSteps?.map(\.state) == [.done, .todo, .todo] && !m.text.contains("[["), m.jobSteps ?? [])
        guard let left = JobsLeft(m.jobSteps ?? []) else { check("something is left", false); exit(1) }
        check("keep going asks for what is left", left.left == [2, 3] && left.words == "Keep going: Day one, Day two", left)
        check("and the server is told", (ChatStore.jobs([{ var x = BotMessage(role: .user, text: "", raw: ""); x.jobs = left; return x }()]) as? [String: Any])?["left"] as? [Int] == [2, 3])
        m = await say(left.words, ReplyResult(text: steps + "[[step 2]]\nWat Umong in the morning, then khao soi.\n[[step 3]]\nThe Sunday market, then home by eight."), jobs: left)
        check("ticks from before stay", m.jobSteps?.allSatisfy { $0.state == .done } == true, m.jobSteps ?? [])
        m = await say("and now a poem", ReplyResult(text: "Roses are red, and so is the sky tonight."))
        check("an ordinary reply has neither", m.ask == nil && m.jobSteps == nil)
        m = await say("plan my day", ReplyResult(text: "Get up at seven, then swim."), voice: true)
        check("nothing of it on a call", m.ask == nil && m.jobSteps == nil)

        // The card itself: taps, your own words, back, and what is sent.
        let list = Jobs.read(ask).ask ?? [], p = JobPicks.of("t", list)
        p.tap(0)
        check("one answer moves on", p.at == 1)
        p.tap(1); p.tap(0); p.tap(1); p.typed(" tea ")
        check("pick any, and your own words", p.words == "ไปกี่วันคะ → Two days\nWhat for? → Food, tea", p.words)
        p.at = 0
        p.typed("ten days")
        check("your own words replace a single choice", p.answer(0) == ["ten days"])
        check("what you picked is still there when it's drawn again", JobPicks.of("t", list) === p)

        print(bad == 0 ? "SELFTEST PASS" : "SELFTEST FAIL")
        exit(bad == 0 ? 0 : 1)
    }
}
#endif
