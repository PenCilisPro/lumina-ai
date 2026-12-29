#if DEBUG
import Foundation
import UIKit

/// Checks that need the app's own code but no screen, run in the Simulator
/// by ios-bot/scripts/screenshots.sh (-BotScreen selftest), on the sample
/// stores. Prints one line per check, then "SELFTEST PASS" or
/// "SELFTEST FAIL", and quits.
@MainActor
enum SelfTest {
    static func run(chat: ChatStore, todos: TodoStore, companions: CompanionStore) -> Never {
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
        let talk = VoiceCall(companionID: "lumi", language: "en-US")
        check("something typed on a call is taken in", talk.phase == .speaking && talk.take("hi") && talk.phase == .thinking && talk.heard == "hi" && talk.saying.isEmpty)
        check("one at a time", !talk.take("again") && talk.heard == "hi")
        talk.end()
        func me(_ t: String, call: String? = nil) -> BotMessage { BotMessage(role: .user, text: t, raw: t, call: call) }
        func them(_ t: String, _ who: String? = nil) -> BotMessage { BotMessage(role: .assistant, text: t, raw: t, speaker: who) }
        let c = "lumi", g = "demo-group"

        // Only the newest exchange can change.
        let a = me("one"), b = them("two"), d = me("three"), e = them("four")
        chat.demoSet([a, b, d, e], in: c)
        check("newest message can be edited", chat.canEdit(d.id, in: c))
        check("newest reply can be redone", chat.canRedo(e.id, in: c))
        check("older ones can't", !chat.canEdit(a.id, in: c) && !chat.canRedo(b.id, in: c))
        check("a reply isn't editable, your message isn't redoable", !chat.canEdit(e.id, in: c) && !chat.canRedo(d.id, in: c))

        // Two messages sent in a row are answered together.
        chat.demoSet([a, b, d, me("also"), e], in: c)
        check("both messages of a pair can be edited", chat.canEdit(d.id, in: c))

        // A check-in that came later closes the exchange before it.
        chat.demoSet([d, e, them("morning!")], in: c)
        check("a later check-in is kept", !chat.canRedo(e.id, in: c) && !chat.canEdit(d.id, in: c))

        chat.demoSet([me("on a call", call: "x"), them("yes")], in: c)
        check("calls are left alone", !chat.canRedo(chat.messages(c)[1].id, in: c))

        var busy = them("running it")
        var run = DeviceProposal(kind: .vm, title: "ls")
        run.status = .working
        busy.proposals = [run]
        chat.demoSet([d, busy], in: c)
        check("not while a command runs", !chat.canRedo(busy.id, in: c) && !chat.canEdit(d.id, in: c))

        // Taking a reply back takes back what it did to the list.
        let added = todos.add(title: "Buy a gift for mum", due: nil, allDay: false, remind: false, byCompanion: true)
        let finished = todos.add(title: "Send the slides", due: nil, allDay: false, remind: false, byCompanion: false)
        todos.toggle(finished.id)
        var said = me("gift for mum, slides are done")
        said.botReaction = "👍"
        said.botReactor = "lumi"
        var did = them("Both done.")
        did.todosAdded = [added.id]
        did.todosDone = [finished.id]
        chat.demoSet([a, b, said, did], in: c)
        chat.rewind(from: 3, in: c, todos: todos)
        check("the to-do it added is gone", !todos.items.contains { $0.id == added.id })
        check("the to-do it ticked is open again", todos.items.first { $0.id == finished.id }?.done == false)
        check("its reaction is gone", chat.messages(c).last?.botReaction == nil)
        check("your message stays", chat.messages(c).map(\.text) == ["one", "two", "gift for mum, slides are done"])

        // A to-do you've since finished yourself stays finished.
        let kept = todos.add(title: "Call the bank", due: nil, allDay: false, remind: false, byCompanion: true)
        todos.toggle(kept.id)
        var r = them("Added.")
        r.todosAdded = [kept.id]
        chat.demoSet([a, r], in: c)
        chat.rewind(from: 1, in: c, todos: todos)
        check("a to-do you finished stays", todos.items.contains { $0.id == kept.id })

        // Groups: from the reply you picked, the earlier speaker stays.
        let l = them("rest", "lumi"), n = them("agree", "nova")
        chat.demoSet([d, l, n], in: g)
        check("any reply of the round", chat.canRedo(l.id, in: g) && chat.canRedo(n.id, in: g))
        chat.rewind(from: 2, in: g, todos: todos)
        check("the one before it stays", chat.messages(g).map(\.id) == [d.id, l.id])

        // Several messages in a row: when the answer starts.
        let t0 = Date()
        func left(_ now: Double, last: Double = 0, typed: Double = -60, drafting: Bool = false) -> Double {
            ChatStore.pauseLeft(now: t0 + now, first: t0, last: t0 + last, typed: t0 + typed, drafting: drafting)
        }
        check("a short pause after a message", left(0) > 0.5 && left(1.3) == 0)
        check("a second message starts it again", left(1.3, last: 1.2) > 0)
        check("longer while you're typing, not for ever", left(3, typed: 2.9, drafting: true) > 0 && left(12, typed: 11.9, drafting: true) == 0)
        check("words left in the box don't hold it up", left(6, typed: 2.9, drafting: true) == 0)

        // A pause after an unfinished sentence doesn't end your turn.
        check("unfinished waits longest", VoiceCall.turnPause("remind me to call mum and") == .milliseconds(4500)
              && VoiceCall.turnPause("พรุ่งนี้อยากให้เตือนเพราะ") == .milliseconds(4500))
        check("two seconds to think never ends a turn", ["What time is it?", "I want to tell you something.", "เตือนหกโมงหน่อย", "yes", "", "Thanks."].allSatisfy { VoiceCall.turnPause($0) >= .milliseconds(2500) })
        check("a question is answered sooner than a full stop", VoiceCall.turnPause("What time is it?") == .milliseconds(2500)
              && VoiceCall.turnPause("I want to tell you something.") == .milliseconds(3000))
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
        check("no polite endings", Natural.noPolite("ได้เลยครับ พรุ่งนี้เจอกันค่ะ") == "ได้เลย พรุ่งนี้เจอกัน", Natural.noPolite("ได้เลยครับ พรุ่งนี้เจอกันค่ะ"))
        check("words and quotes are kept", Natural.noPolite("คะแนนดีมาก ค่าใช้จ่าย \"ขอบคุณครับ\"") == "คะแนนดีมาก ค่าใช้จ่าย \"ขอบคุณครับ\"")

        // Natural voices, in pieces the server takes.
        let spoken = "One. " + String(repeating: "This sentence is here to be long enough. ", count: 20)
        let pieces = CloudVoice.pieces(spoken)
        check("a reply is cut so that no piece leaves a silence", CloudVoice.pieces("Honestly, I'd make egg fried rice. Use cold rice and a really hot pan, push the rice to the side, scramble the eggs in the empty space, and then mix it all with a bit of soy sauce at the very end. It takes ten minutes.") == [
            "Honestly, I'd make egg fried rice.",
            "Use cold rice and a really hot pan,",
            "push the rice to the side,",
            "scramble the eggs in the empty space,",
            "and then mix it all with a bit of soy sauce at the very end. It takes ten minutes."
        ])
        check("a word or two doesn't go alone, the first piece stays short", pieces.first == "One. This sentence is here to be long enough.", pieces.first ?? "")
        check("no piece is too long, nothing is lost", pieces.allSatisfy { $0.count <= 140 }
              && pieces.joined(separator: " ") == spoken.trimmingCharacters(in: .whitespaces), pieces.map(\.count))
        check("each companion has its own Thai voice", Set((0..<4).compactMap { CloudVoice.voice(choice: "lumina:" + CloudVoice.thai[$0].id, index: 0, lang: "th")?.name }).count == 4)

        // "Hang up": the same sentences as the website's test.
        if let path = UserDefaults.standard.string(forKey: "HangUpTests"), let d = FileManager.default.contents(atPath: path),
           let said = (try? JSONSerialization.jsonObject(with: d)) as? [String: [String]], let ends = said["ends"], let stays = said["stays"] {
            check("asking to hang up ends the call (\(ends.count) ways)", ends.allSatisfy(HangUp.asked), ends.filter { !HangUp.asked($0) })
            check("talking about it doesn't (\(stays.count) ways)", !stays.contains(where: HangUp.asked), stays.filter(HangUp.asked))
        } else {
            check("the hang-up sentences were found", false, UserDefaults.standard.string(forKey: "HangUpTests") ?? "no path")
        }
        check("the AI can end the call, a goodbye can't", HangUp.marked(" [Call ended]") && !HangUp.marked("Have a great day!"))

        // The line that shows how loud you are: flat for a quiet room.
        func loud(_ peak: Float) -> Float {
            let wave = (0..<2048).map { sin(Float($0) * 0.12) * peak }
            return wave.withUnsafeBufferPointer { SpeechEars.loudness($0) }
        }
        check("the line is flat when it's quiet and full when you're loud", loud(0) == 0 && loud(0.002) < 0.1 && loud(0.4) == 1
              && loud(0.02) > 0.2 && loud(0.02) < loud(0.08), [loud(0), loud(0.002), loud(0.02), loud(0.08), loud(0.4)])
        check("a picked phone voice stays picked", CloudVoice.voice(choice: "com.apple.voice.compact.en-US.Samantha", index: 0) == nil
              && CloudVoice.voice(choice: "lumina:M1", index: 0)?.name == "Leo" && CloudVoice.voice(choice: nil, index: 0)?.name == "Mia")
        var aloud = me("add milk")
        aloud.voice = true
        let saved = (try? JSONEncoder().encode(aloud)).flatMap { try? JSONDecoder().decode(BotMessage.self, from: $0) }
        check("said aloud is remembered", saved?.voice == true)
        // What this Simulator has, for the record (a real iPhone may differ).
        for lang in ["th", "en"] {
            let list = VoiceCall.allVoices(for: lang)
            print("VOICES \(lang): \(list.count): " + list.map { "\($0.name) \($0.language) q\($0.quality.rawValue)" }.joined(separator: ", "))
        }

        // Search.
        chat.demoSet([me("The Istanbul final in 2005"), them("พรุ่งนี้มีประชุมตอนสิบโมง"), me("Café at noon")], in: c)
        chat.demoSet([them("istanbul again?", "nova")], in: g)
        func find(_ q: String) -> [String] { ChatSearch.find(q, in: chat.threads, companions: companions).map(\.message.text) }
        check("search looks in every chat", Set(find("ISTANBUL")) == ["The Istanbul final in 2005", "istanbul again?"], find("ISTANBUL"))
        check("search needs every word", find("2005 final") == ["The Istanbul final in 2005"], find("2005 final"))
        check("search in Thai", find("ประชุม").count == 1, find("ประชุม"))
        check("search ignores accents", find("cafe") == ["Café at noon"], find("cafe"))
        check("blank finds nothing", find("  ").isEmpty)
        let long = String(repeating: "word ", count: 60) + "needle in here"
        let cut = String(ChatSearch.excerpt(long, query: "needle").characters)
        check("excerpt shows the match", cut.hasPrefix("…") && cut.contains("needle") && cut.count < 80, cut)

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

        print(bad == 0 ? "SELFTEST PASS" : "SELFTEST FAIL")
        exit(bad == 0 ? 0 : 1)
    }
}
#endif
