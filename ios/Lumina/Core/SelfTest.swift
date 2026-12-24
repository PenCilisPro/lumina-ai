#if DEBUG
import Foundation

/// Checks that need the app's own code but no screen, run in the Simulator
/// by ios/scripts/screenshots.sh (-LuminaScreen selftest). Prints one line
/// per check, then "SELFTEST PASS" or "SELFTEST FAIL", and quits.
@MainActor
enum SelfTest {
    static func run() async -> Never {
        var bad = 0
        func check(_ name: String, _ ok: Bool, _ got: Any = "") {
            if !ok { bad += 1 }
            print((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
        }

        // Talking to Lumi: the pause before your turn ends, natural voices
        // for English and Thai, and the voice flag on what was said.
        check("unfinished waits longest", TurnPause.after("remind me to call mum and") == .milliseconds(3200)
              && TurnPause.after("พรุ่งนี้อยากให้เตือนเพราะ") == .milliseconds(3200))
        check("finished answers quickly", TurnPause.after("What time is it?") == .milliseconds(900))
        let long = "One. " + String(repeating: "This sentence is here to be long enough. ", count: 20)
        let pieces = CloudVoice.pieces(long)
        check("the first sentence goes alone", pieces.first == "One.", pieces.first ?? "")
        check("no piece is too long", pieces.allSatisfy { $0.count <= 300 }, pieces.map(\.count))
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

        print(bad == 0 ? "SELFTEST PASS" : "SELFTEST FAIL")
        exit(bad == 0 ? 0 : 1)
    }
}
#endif
