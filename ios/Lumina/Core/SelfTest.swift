#if DEBUG
import Foundation
import UIKit

/// Checks that need the app's own code but no screen, run in the Simulator
/// by ios/scripts/screenshots.sh (-LuminaScreen selftest). Prints one line
/// per check, then "SELFTEST PASS" or "SELFTEST FAIL", and quits.
@MainActor
enum SelfTest {
    static func run() async -> Never {
        // Each line is out at once, so a crash shows where it was.
        setvbuf(stdout, nil, _IOLBF, 0)
        var bad = 0
        func check(_ name: String, _ ok: Bool, _ got: Any = "") {
            if !ok { bad += 1 }
            print((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
        }

        // The camera panel keeps the part of a photo it showed, the right way up.
        let shape = UIGraphicsImageRendererFormat()
        shape.scale = 1
        let wide = UIGraphicsImageRenderer(size: CGSize(width: 400, height: 300), format: shape).image { $0.fill(CGRect(x: 0, y: 0, width: 400, height: 300)) }
        let upright = wide.cgImage.flatMap { UIImage(cgImage: $0, scale: 1, orientation: .right).jpegData(compressionQuality: 0.9) } ?? Data()
        let half = UIImage(data: CameraEngine.cut(upright, to: CGRect(x: 0.25, y: 0, width: 0.5, height: 1)))
        check("a panel photo is cut to what was shown", half?.size == CGSize(width: 300, height: 200) && half?.imageOrientation == .right, half?.size ?? .zero)
        check("and kept whole when that isn't known", CameraEngine.cut(upright, to: nil) == upright && CameraEngine.cut(upright, to: CGRect(x: 2, y: 2, width: 1, height: 1)) == upright)

        // Typing on a call: it stops talking, waits for the answer, and takes one thing at a time.
        let talk = LumiCall(language: "en-US")
        check("something typed on a call is taken in", talk.phase == .speaking && talk.take("hi") && talk.phase == .thinking && talk.heard == "hi" && talk.saying.isEmpty)
        check("one at a time", !talk.take("again") && talk.heard == "hi")
        talk.end()

        // Talking to Lumi: the pause before your turn ends, natural voices
        // for English and Thai, and the voice flag on what was said.
        check("unfinished waits longest", TurnPause.after("remind me to call mum and") == .milliseconds(4500)
              && TurnPause.after("พรุ่งนี้อยากให้เตือนเพราะ") == .milliseconds(4500))
        check("two seconds to think never ends a turn", ["What time is it?", "I want to tell you something.", "เตือนหกโมงหน่อย", "yes", "", "Thanks."].allSatisfy { TurnPause.after($0) >= .milliseconds(2500) })
        check("a question is answered sooner than a full stop", TurnPause.after("What time is it?") == .milliseconds(2500)
              && TurnPause.after("I want to tell you something.") == .milliseconds(3000))
        // What Apple's recognizer sends around a pause: its text starts over
        // with the new words, or goes on, and nothing you said is lost.
        func heard(_ steps: [(String, Bool)]) -> String {
            var h = HeardText()
            for s in steps { h.add(s.0, ended: s.1) }
            return h.text
        }
        // Said with a Thai accent, with real confidences from Dec 26 2026.
        func chosen(_ en: (String, Float?), _ th: (String, Float?), _ last: String) -> String? {
            SpeechLanguages.pick([("en-US", en.0, en.1), ("th-TH", th.0, th.1)], preferred: last)?.locale
        }
        check("accented English isn't written down as Thai", chosen(("Set an alarm for 7:30 tomorrow morning", 0.37), ("Slime Force เธอที่ทาโร", nil), "en-US") == "en-US"
              && chosen(("What should I cook tonight with egg and rice", 0.4), ("ว่าชื่อไอคเธอได้", 0.13), "th-TH") == "en-US")
        check("nor is English with a strong accent", chosen(("What should I cook tonight with egg and rice", 0.04), ("ชื่อว่า with intro เธอน่าจะ", nil), "en-US") == "en-US"
              && chosen(("I got a good idea that one", 0.19), ("กระดาษเอส Haywood PDF", 0.1), "th-TH") == "en-US")
        check("Thai with English words stays Thai", chosen(("Pro Nemo Anton tomorrow", 0.1), ("พรุ่งนี้มี Meeting กับใครตอน 10 โมงอ่ะ", 0.45), "en-US") == "th-TH"
              && chosen(("Write email", 0.01), ("ช่วยแชร์อีเมลให้หน่อย", 0), "th-TH") == "th-TH")
        let doubt = SpeechEars.Doubt("What should I say about the pie", sure: 0.6, others: ["What should I say about the price"], in: "en-US", among: ["en-US", "th-TH"])
        check("the AI is told what unclear words may have been", doubt?.note.contains("about the price") == true && doubt?.thaiAccent == true)
        check("and nothing when they were clear", SpeechEars.Doubt("Hang up", sure: 0.95, others: ["Get up"], in: "en-US", among: ["en-US", "th-TH"]) == nil)
        check("and Thai is still Thai", chosen(("One can already make up how you bun", 0.2), ("วันนี้กินอะไรดี", nil), "en-US") == "th-TH"
              && chosen(("Email", 0.42), ("ช่วยแชร์อีเมลให้หน่อย", 0.6), "en-US") == "th-TH")
        check("words from before a pause are kept", heard([("Can you", false), ("Can you remind me", false), ("Can you remind me.", true), ("to", false), ("to call mum", false), ("To call mum at six.", true)])
              == "Can you remind me. To call mum at six.")
        check("also when the pause wasn't marked", heard([("I was thinking about the weekend", false), ("and", false), ("and maybe a trip", false)])
              == "I was thinking about the weekend and maybe a trip")
        check("text that just goes on isn't doubled", heard([("Right a", false), ("Write a letter.", true), ("Write a letter to mum", false), ("Write a letter to mum.", true)]) == "Write a letter to mum.")
        check("the whole turn sent again isn't doubled", heard([("Call mum.", true), ("at six", false), ("At six.", true), ("Call mum at six.", true)]) == "Call mum at six.")
        // Apple's newer recognizer writes phrase by phrase; it can't run here.
        var phrases = WrittenPieces()
        phrases.add("What should", final: false)
        phrases.add("What should I cook", final: false)
        check("an unfinished phrase is replaced, not repeated", phrases.text == "What should I cook")
        phrases.add("What should I cook tonight?", final: true, sure: [0.9, 0.7], others: ["What should I look tonight?"])
        phrases.add(" With eggs", final: true, sure: [0.5])
        phrases.add(".", final: true)
        check("finished phrases are joined", phrases.text == "What should I cook tonight? With eggs.", phrases.text)
        check("with how sure it was and what else it may be", abs((phrases.confidence ?? 0) - 0.7) < 0.01 && phrases.others == ["What should I look tonight? With eggs."], phrases.others.joined())
        check("the usual recognizer listens unless the newer one is switched on", NewerSpeech.shared.kit(for: "en-US") == nil)
        var longTurn = HeardText()
        longTurn.add("I am writing a message to my teacher about the homework", ended: true)
        longTurn.close()
        for s in ["I could not feel it because I was sick on Monday", "I could not feel it because I was sick on Monday, but I will send it tomorrow morning before class"] { longTurn.add(s, ended: false) }
        check("a long second sentence doesn't push the first one out", longTurn.text.hasPrefix("I am writing") && longTurn.text.hasSuffix("before class"), longTurn.text)
        var straightOn = HeardText()
        straightOn.add("I am writing a message to my teacher about the homework", ended: true)
        straightOn.add("I could not feel it because I was sick on Monday, but I will send it tomorrow morning before class", ended: false)
        check("nor when the recognizer was never started again", straightOn.text.hasPrefix("I am writing"), straightOn.text)
        check("Thai is kept over a pause too", heard([("พรุ่งนี้ช่วยเตือน", true), ("โทรหา", false), ("โทรหาแม่", true)]) == "พรุ่งนี้ช่วยเตือน โทรหาแม่")
        // "Hang up": the same sentences as the website's test.
        if let path = UserDefaults.standard.string(forKey: "HangUpTests"), let d = FileManager.default.contents(atPath: path),
           let said = (try? JSONSerialization.jsonObject(with: d)) as? [String: [String]], let ends = said["ends"], let stays = said["stays"] {
            check("asking to hang up ends the call (\(ends.count) ways)", ends.allSatisfy(HangUp.asked), ends.filter { !HangUp.asked($0) })
            check("talking about it doesn't (\(stays.count) ways)", !stays.contains(where: HangUp.asked), stays.filter(HangUp.asked))
        } else {
            check("the hang-up sentences were found", false, UserDefaults.standard.string(forKey: "HangUpTests") ?? "no path")
        }
        check("the AI can end the call, a goodbye can't", HangUp.marked(" [Call ended]") && !HangUp.marked("Have a great day!"))
        let long = "One. " + String(repeating: "This sentence is here to be long enough. ", count: 20)
        let pieces = CloudVoice.pieces(long)
        check("a reply is cut so that no piece leaves a silence", CloudVoice.pieces("Honestly, I'd make egg fried rice. Use cold rice and a really hot pan, push the rice to the side, scramble the eggs in the empty space, and then mix it all with a bit of soy sauce at the very end. It takes ten minutes.") == [
            "Honestly, I'd make egg fried rice.",
            "Use cold rice and a really hot pan,",
            "push the rice to the side,",
            "scramble the eggs in the empty space,",
            "and then mix it all with a bit of soy sauce at the very end. It takes ten minutes."
        ])
        check("a word or two doesn't go alone, the first piece stays short", pieces.first == "One. This sentence is here to be long enough.", pieces.first ?? "")
        check("no piece is too long", pieces.allSatisfy { $0.count <= 140 }, pieces.map(\.count))
        let thai = String(repeating: "พรุ่งนี้มีประชุมตอนสิบโมงเช้าแล้วค่อยไปกินข้าวด้วยกัน", count: 6)
        let thaiPieces = CloudVoice.pieces(thai, lang: "th")
        check("Thai goes in short pieces, and nothing is lost", thaiPieces.count > 3 && thaiPieces.allSatisfy { $0.count <= 90 }
              && thaiPieces.joined().replacingOccurrences(of: " ", with: "") == thai, thaiPieces)
        check("Thai has natural voices, German doesn't", CloudVoice.voice(choice: "lumina:nont", index: 0, lang: "th")?.name == "Nont"
              && CloudVoice.voice(choice: nil, index: 0, lang: "de") == nil)
        CloudVoice.resting = [:]
        let two = CloudVoice.lines([("สวัสดี", "th"), ("Hello there.", "en")]) { CloudVoice.all($0).first }
        check("a mixed line keeps each voice", two?.map(\.voice.name) == ["Mali", "Mia"], two ?? [])
        CloudVoice.resting["th"] = Date().addingTimeInterval(30)
        check("after a miss the phone reads for a while", CloudVoice.lines([("สวัสดี", "th")]) { CloudVoice.all($0).first } == nil)
        CloudVoice.resting = [:]
        check("code isn't read out in Lumina Code", CodeView.spoken("Here it is:\n```js\nlet a = 1\n```\nRun it.")
              == "Here it is: The code is on the screen. Run it.", CodeView.spoken("Here it is:\n```js\nlet a = 1\n```\nRun it."))
        var aloud = ChatMessage(role: .user, content: "hi")
        aloud.voice = true
        let saved = (try? JSONEncoder().encode(aloud)).flatMap { try? JSONDecoder().decode(ChatMessage.self, from: $0) }
        check("said aloud is remembered", saved?.voice == true)
        // What this Simulator has, for the record (a real iPhone may differ).
        for lang in ["th", "en"] {
            let list = VoiceCatalog.all().filter { $0.language.hasPrefix(lang) && !$0.voiceTraits.contains(.isNoveltyVoice) }
            print("VOICES \(lang): \(list.count): " + list.map { "\($0.name) \($0.language) q\($0.quality.rawValue)" }.joined(separator: ", "))
        }

        let lines = SpokenText.plainLines("""
        ## Two-week *plan* 🎉

        - **Mon:** read [the guide](https://example.com/a_b) first [1]
        - [x] pack `bag`

        ```python
        print("never read this")
        ```

        | Delay | Use for |
        | --- | --- |
        | 100 ms | Filters |

        ---
        > Keep snake_case, see https://example.com
        """)
        check("markdown", lines == ["Two-week plan", "Mon: read the guide first", "pack bag", "Delay, Use for", "100 ms, Filters",
                                    "Keep snake_case, see"], lines)
        check("only code reads nothing", SpokenText.pieces("```\nlet a = 1\n```", fallback: "en").isEmpty)

        func langs(_ s: String, _ fallback: String = "en") -> [String] { SpokenText.pieces(s, fallback: fallback).map(\.language) }
        check("english", langs("Wait until the person stops typing, then search once.") == ["en"])
        check("thai", langs("รอให้หยุดพิมพ์ก่อน แล้วค่อยค้นหาครั้งเดียว") == ["th"])
        check("english words stay in a thai sentence", langs("พรุ่งนี้มี meeting กับ client ตอนสิบโมง") == ["th"],
              langs("พรุ่งนี้มี meeting กับ client ตอนสิบโมง"))
        let mixed = SpokenText.pieces("สรุปง่ายๆ ตามนี้ The first train leaves at seven in the morning", fallback: "th")
        check("thai then an english sentence", mixed.map(\.language) == ["th", "en"], mixed)
        check("only the last stretch ends the line", mixed.map(\.endsLine) == [false, true], mixed)
        check("german", langs("Warte, bis die Person aufhört zu tippen, und suche dann einmal.") == ["de"])
        check("japanese", langs("入力が止まるまで待ってから、一度だけ検索します。") == ["ja"])
        check("a short line follows the reply", langs("Warte, bis die Person aufhört zu tippen, und suche dann einmal.\nTipp") == ["de", "de"])

        // Really read something. Only reported: a build machine may have no sound.
        let began = Date()
        ReadAloud.shared.toggle("selftest", text: "Ready. พร้อมแล้ว")
        check("the button shows it's reading", ReadAloud.shared.messageID == "selftest")
        while ReadAloud.shared.messageID != nil, Date().timeIntervalSince(began) < 20 { try? await Task.sleep(for: .milliseconds(200)) }
        print("note  read aloud " + (ReadAloud.shared.messageID == nil ? "finished by itself after" : "was still going after")
              + String(format: " %.1f s", Date().timeIntervalSince(began)))
        ReadAloud.shared.stop()
        check("stop clears it", ReadAloud.shared.messageID == nil)

        // The context window: the same counts as js/context.js, and /compact.
        check("tokens are counted as on the website", ContextWindow.tokens("How do I debounce a search box in vanilla JS?") == 11
              && ContextWindow.tokens("ช่วยวางแผนเที่ยวเชียงใหม่สามวันหน่อย") == 18 && ContextWindow.tokens("สวัสดี hello 你好 – café 😀") == 10
              && ContextWindow.tokens("if (a[1] > 20) { b = \"x\"; }") == 14)
        func turn(_ role: ChatMessage.Role, _ text: String) -> ChatMessage { ChatMessage(role: role, content: text) }
        let wordy = String(repeating: "word ", count: 200_000)
        let lots = [turn(.user, "first"), turn(.assistant, "ok")] + (0..<6).flatMap { _ in [turn(.user, wordy), turn(.assistant, "ok")] }
        let fits = ContextEstimate(lots, model: "none")
        check("a chat too long loses its oldest messages", fits.dropped > 0 && fits.sent.last?.content == "ok" && fits.tokens <= fits.window, fits.dropped)
        check("a call sends only the last few", ContextEstimate((0..<90).map { turn($0 % 2 == 0 ? .user : .assistant, "\($0)") }, model: "none", cap: 30).sent.count == 30)
        let after = ContextEstimate(lots + [ContextEstimate.mark("SUM", was: 9000, model: "none"), turn(.user, "go on")], model: "none")
        check("after /compact only the summary and what follows goes", after.sent.count == 2 && after.forModel.count == 1
              && after.forModel[0].role == .user && after.forModel[0].content.contains("SUM") && after.forModel[0].content.hasSuffix("go on"), after.forModel.map(\.content))
        check("/compact is read as a command", ContextWindow.command("/compact") == "" && ContextWindow.command(" /Compact the dates ") == "the dates"
              && ContextWindow.command("/compactor") == nil && ContextWindow.command("compact") == nil)
        let line = ContextEstimate.mark("SUM", was: 9000, model: "none")
        let back = (try? JSONEncoder().encode(line)).flatMap { try? JSONDecoder().decode(ChatMessage.self, from: $0) }
        check("the line /compact leaves is saved", back?.compact == true && back?.was == 9000 && back?.now == line.now && (line.now ?? 99) < 10, line.now ?? -1)
        let big = Data(wordy.utf8) + Data(wordy.utf8) + Data(wordy.utf8), packed = LuminaAPI.pack(big)
        check("a long request goes packed", packed.isPacked && packed.data.count < big.count / 10 && !LuminaAPI.pack(Data("{}".utf8)).isPacked
              && (try? (packed.data as NSData).decompressed(using: .zlib)) as Data? == big)

        // Questions before a job and the checklist (the reading itself is checked by ios/scripts/jobs-check).
        let steps = "```steps\n- Write the plan\n- Make the PDF\n- Add up the cost\n```\n\n"
        var cutOff = turn(.assistant, steps + "[[step 1]]\nTwo easy days with one long walk each.\n\n[[step 2]]\n\n")
        cutOff.steps = [{ var s = ActivityStep(kind: .file, state: .done, subject: "plan.pdf", at: cutOff.content.count); s.ms = 1; return s }()]
        cutOff.content += "[[step 3]]\nAbout 4,0"
        cutOff.cut = true
        var job = MessageView.job(cutOff, live: false)
        check("a made file ticks its step, and a cut reply leaves the last one open", job.steps?.map(\.state) == [.done, .done, .todo] && !job.text.contains("[["), job.steps ?? [])
        let whole = turn(.assistant, steps + "[[step 3]]\nAbout 4,000 baht for the two of you.")
        job = MessageView.job(whole, live: false, before: [cutOff])
        check("keep going keeps the ticks", job.steps?.allSatisfy { $0.state == .done } == true, job.steps ?? [])
        var on = turn(.user, "Keep going: Add up the cost")
        on.jobs = JobsLeft(MessageView.job(cutOff, live: false).steps ?? [])
        let kept = (try? JSONEncoder().encode(on)).flatMap { try? JSONDecoder().decode(ChatMessage.self, from: $0) }
        check("the server is told what is left", (ConversationStore.jobs([cutOff, kept ?? on]) as? [String: Any])?["left"] as? [Int] == [3] && ConversationStore.jobs([turn(.user, "hi")]) as? Bool == true)
        check("a made list stays out of Creations", !CreationsIndex.build(chats: [{ var c = Conversation(title: "t"); c.messages = [whole]; return c }()], sessions: [], images: []).contains { $0.body.contains("Write the plan") })

        print(bad == 0 ? "SELFTEST PASS" : "SELFTEST FAIL")
        exit(bad == 0 ? 0 : 1)
    }
}
#endif
