import Foundation
import PDFKit
import WebKit

/// Files a companion made, for the file screens (-BotScreen files,
/// files-thai, file-open, file-open-thai, file-open-csv-thai, file-open-html).
extension DemoMode {
    static var openFile: String {
        ["csv", "html", "docx", "xlsx", "pptx"].first { screen.contains($0) }.map { "demo-" + $0 } ?? "demo-pdf"
    }

    static let budgetXLSX = """
        # Tokyo budget

        ## Costs
        | Item | Price | Qty | Total |
        |---|---|---|---|
        | Hotel, per night | 14000 | 3 | =[Price]*[Qty] |
        | Trains and Suica | 3000 | 3 | =[Price]*[Qty] |
        | teamLab | 4200 | 1 | =[Price]*[Qty] |
        | Food, per day | 6000 | 3 | =[Price]*[Qty] |
        | Total |  |  | =SUM(above) |
        """
    static let slidesPPTX = """
        # Moving to one calendar
        What changes for the team in March

        ## Why now
        - **Double bookings:** eleven in January alone
        - **Lost time:** about two hours a week each
        - **Cost:** we pay for two tools

        ## What we need from you
        - Check your shared events by Friday
        - Tell Mai about anything missing
        """
    static let studyDOCX = studyPDF + """


        ## ชั่วโมงที่ใช้
        ```chart
        type: bar
        title: ชั่วโมงต่อวิชา
        | วิชา | ชั่วโมง |
        |---|---|
        | คณิต | 6 |
        | ฟิสิกส์ | 4 |
        | อังกฤษ | 3 |
        ```
        """

    static let planPDF = """
        # Three days in Tokyo
        14 to 17 January, one cabin bag each.

        ## Day by day
        | Day | Morning | Afternoon | Evening |
        | --- | --- | --- | --- |
        | Wed 14 | Land at Haneda, 09:40 | Asakusa and Senso-ji | Ramen in Ueno |
        | Thu 15 | Tsukiji outer market | teamLab, booked for 14:00 | Shibuya |
        | Fri 16 | Hakone by train | Lake Ashi, Fuji if it's clear | Back by 20:00 |

        ## Before you go
        - Load a **Suica** card into Wallet
        - Print the teamLab tickets
        - Yen for the small ramen places

        > January is cold and dry: 2 to 10 degrees.
        """

    static let studyPDF = """
        # ตารางอ่านหนังสือสอบ
        สัปดาห์สุดท้ายก่อนสอบ วันละสองชั่วโมง พักทุก 45 นาที

        ## แผนรายวัน
        | วัน | วิชา | สิ่งที่ต้องทำ |
        | --- | --- | --- |
        | จันทร์ | คณิตศาสตร์ | ทบทวนตรีโกณมิติ ทำโจทย์เก่า 20 ข้อ |
        | อังคาร | ฟิสิกส์ | กฎของนิวตัน และการเคลื่อนที่แบบโพรเจกไทล์ |
        | พุธ | ภาษาอังกฤษ | คำศัพท์ 50 คำ อ่านบทความ 2 เรื่อง |
        | พฤหัสบดี | ชีววิทยา | ระบบหมุนเวียนเลือด สรุปลงกระดาษแผ่นเดียว |

        ## ก่อนวันสอบ
        - เตรียม **บัตรนักเรียน** ดินสอ 2B และน้ำเปล่า
        - นอนก่อนสี่ทุ่ม ตื่นหกโมงเช้า
        - ไม่อ่านเรื่องใหม่ในคืนสุดท้าย

        > ทำทีละเรื่อง ผิดได้ ไม่เป็นไร
        """

    static let budgetCSV = "Item,Yen\n\"Hotel, three nights\",42000\nTrains and Suica,9000\nteamLab,4200\nFood,18000"
    static let budgetThaiCSV = "รายการ,บาท\nค่าหนังสือ,450\nค่าเดินทาง,320\nค่าขนมตอนอ่านหนังสือ,200\nน้ำดื่ม,80"
    static let pageHTML = """
        <!doctype html><html><head><title>Quiz</title><style>body{font:18px -apple-system;padding:24px}button{font:inherit;padding:10px 16px;border-radius:12px;border:0;background:#3b82f6;color:#fff}</style></head>
        <body><h1>แบบทดสอบสั้น ๆ</h1><p>What is the capital of Japan?</p><button onclick="this.textContent='Tokyo ถูกต้อง'">Show the answer</button><p id="net"></p>
        <script>setTimeout(()=>document.querySelector('button').click(),300);fetch('https://example.com',{mode:'no-cors'}).then(()=>net.textContent='online').catch(()=>net.textContent='closed in');</script></body></html>
        """

    @MainActor
    static func fileMessages(now: Date = Date()) -> [BotMessage] {
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        func say(_ role: BotMessage.Role, _ text: String, _ minutes: Double, _ files: [(id: String, name: String, text: String)] = []) -> BotMessage {
            var m = BotMessage(role: role, text: text, raw: text, createdAt: ago(minutes))
            m.made = files.isEmpty ? nil : files.compactMap { f in
                var made = try? MadeFile.make(name: f.name, content: f.text)
                made?.id = f.id
                return made
            }
            return m
        }
        if screen == "file-writing" || screen == "file-selftest" { return [] }
        if screen.contains("docx") {
            return [
                say(.user, "ทำตารางอ่านหนังสือเป็นไฟล์ Word ให้หน่อย", 6),
                say(.assistant, "ได้แล้ว มีกราฟชั่วโมงให้ด้วย", 5, [("demo-docx", "ตารางอ่านหนังสือ.docx", studyDOCX)])
            ]
        }
        if ["office", "xlsx", "pptx"].contains(where: screen.contains) {
            return [
                say(.user, "make a budget spreadsheet for tokyo", 6),
                say(.assistant, "Totals work themselves out. Food's the one to watch.", 5, [("demo-xlsx", "tokyo-budget.xlsx", budgetXLSX)]),
                say(.user, "and slides about the new calendar", 4),
                say(.assistant, "Three slides, short and clear.", 3, [("demo-pptx", "one-calendar.pptx", slidesPPTX)]),
                say(.user, "ขอตารางอ่านหนังสือเป็น Word ด้วย", 2),
                say(.assistant, "ได้แล้ว มีกราฟชั่วโมงให้ด้วย", 1, [("demo-docx", "ตารางอ่านหนังสือ.docx", studyDOCX)])
            ]
        }
        if screen.contains("thai") {
            return [
                say(.user, "ช่วยทำตารางอ่านหนังสือสอบเป็น PDF ให้หน่อย", 6),
                say(.assistant, "ได้แล้ว อ่านวันละสองชั่วโมงพอ ไม่ต้องหักโหมนะ", 5, [("demo-pdf", "ตารางอ่านหนังสือ.pdf", studyPDF)]),
                say(.user, "ขอไฟล์งบค่าใช้จ่ายช่วงสอบด้วย เปิดใน Excel ได้นะ", 2),
                say(.assistant, "นี่เลย ค่าขนมเผื่อไว้ให้แล้ว 😄", 1, [("demo-csv", "งบช่วงสอบ.csv", budgetThaiCSV)])
            ]
        }
        if screen.contains("html") {
            return [say(.user, "make me a tiny quiz page", 2), say(.assistant, "One question, no pressure.", 1, [("demo-html", "quiz.html", pageHTML)])]
        }
        return [
            say(.user, "can you make a pdf of the tokyo plan so I can print it", 6),
            say(.assistant, "Printed plans, very you. Hakone's on the clear-weather day.", 5, [("demo-pdf", "tokyo-plan.pdf", planPDF)]),
            say(.user, "and the budget as a spreadsheet", 2),
            say(.assistant, "Here you go. Food's the one to watch.", 1, [("demo-csv", "tokyo-budget.csv", budgetCSV)])
        ]
    }
}

#if DEBUG
/// Files made for real in the Simulator, with made-up model replies
/// (ReplyRunner.scripted). -BotScreen file-selftest prints one line per
/// check, then "SELFTEST PASS" or "SELFTEST FAIL", and quits.
@MainActor
enum FileTest {
    /// file-writing: a reply with its file still on the way.
    static func writing(_ s: TaskTalkTest.Stores) {
        ReplyRunner.scripted = { _, _, _, _ in
            s.chat.noteFile(in: "On it.\n[[file: tokyo-plan.pdf]]\n# Three days")
            try? await Task.sleep(for: .seconds(120))
            return ReplyResult(text: "Done.")
        }
        s.chat.send("can you make a pdf of the tokyo plan", companion: s.companions.active, settings: s.settings,
                    todos: s.todos, auth: s.auth, account: s.account)
    }

    static func run(_ s: TaskTalkTest.Stores) async {
        var bad = 0
        func check(_ name: String, _ ok: Bool, _ got: Any = "") {
            if !ok { bad += 1 }
            print((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
        }
        let chat = s.chat, me = s.companions.active.id
        var script: [ReplyResult] = [], sent: [[[String: Any]]] = []
        ReplyRunner.scripted = { messages, _, _, _ in
            sent.append(messages)
            try? await Task.sleep(for: .milliseconds(20))
            return script.isEmpty ? ReplyResult(text: "ok") : script.removeFirst()
        }
        func quiet() async {
            var n = 0
            for _ in 0..<400 where n < 5 {
                try? await Task.sleep(for: .milliseconds(20))
                n = chat.generating ? 0 : n + 1
            }
        }
        /// Say something, get this reply, and look at what the chat shows.
        func say(_ text: String, _ reply: ReplyResult, voice: Bool = false) async -> BotMessage {
            sent = []
            script = [reply]
            chat.send(text, voice: voice, companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth, account: s.account)
            await quiet()
            return chat.messages(me).last ?? BotMessage(role: .user, text: "", raw: "")
        }
        func pdfText(_ f: MadeFile?) async -> String {
            await f?.url().flatMap { PDFDocument(url: $0)?.string } ?? ""
        }
        func bytes(_ f: MadeFile?) async -> Data {
            await f?.url().flatMap { try? Data(contentsOf: $0) } ?? Data()
        }
        func system() -> String { (sent.last?.first?["content"] as? String) ?? "" }

        // A PDF, start to finish.
        var m = await say("make a pdf of the tokyo plan", ReplyResult(text: "Hakone's on the clear day.\n[[file: tokyo-plan.pdf]]\n\(DemoMode.planPDF)\n[[/file]]"))
        check("a PDF is made", m.made?.first?.name == "tokyo-plan.pdf" && m.made?.first?.kind == .pdf && m.error == nil, m)
        check("the message is only the message", m.text == "Hakone's on the clear day." && !m.raw.contains("Senso-ji"), m.text)
        let words = await pdfText(m.made?.first).split(whereSeparator: \.isWhitespace).joined(separator: " ")
        check("the PDF has the words in it", words.contains("Three days in Tokyo") && words.contains("Ramen in Ueno"), words)
        let drawn = await DocPDF.draw(DocsJS.html(kind: "pdf", source: DemoMode.studyDOCX, name: "a.pdf") ?? "").flatMap { PDFDocument(data: $0) }
        check("drawn as a page, with its chart", (drawn?.pageCount ?? 0) >= 1 && drawn?.string?.contains("2B") == true, drawn?.string ?? "nothing")
        check("the companion is told how", system().contains("[[/file]]"))
        let first = m

        // Changing it: the model gets the whole file back.
        m = await say("add a day in Nikko", ReplyResult(text: "Added Nikko.\n[[file: tokyo-plan.pdf]]\n# Four days\nNikko on Saturday\n[[/file]]"))
        check("the last file goes back to be changed", sent.last?.contains { ($0["content"] as? String)?.contains("Senso-ji") == true } == true)
        let second = await pdfText(m.made?.first), earlier = await pdfText(chat.messages(me).first { $0.id == first.id }?.made?.first)
        check("the new version is its own file, marked as updated", m.made?.first?.id != first.made?.first?.id && second.contains("Nikko") && m.made?.first?.again == true && first.made?.first?.again != true, second)
        check("the first one is still there", earlier.contains("Senso-ji"))

        // PROBE
        for f in ["official", "easy", "modern", "geometric", "bold", "rounded", "tech", "serif", "slab", "luxury", "handwritten", "calligraphy"] {
            guard let made = try? MadeFile.make(name: "p.pdf", content: "Style: look=clean, title=\(f), font=\(f), color=blue\n\n# แผนเที่ยวเชียงใหม่\n\nผู้ใหญ่ที่นี่น้ำใจดี\n\nนี่ น้ำ ที่ ปี่ ฝั่ง ฟื้น\n\nที่นี่ นี่น้ำ น้ำแข็ง กตัญญู\n\n**ที่นี่น้ำใจดี** ค่ำ ก็ได้"), let html = made.html else { print("PROBE none", f); continue }
            for (way, css) in [("plain", ""), ("noopt", "*{text-rendering:optimizeSpeed}"), ("spaced", "body{letter-spacing:.01px}"), ("noliga", "*{font-variant-ligatures:none;font-kerning:none}")] {
                guard let d = await DocPDF.draw(css.isEmpty ? html : html.replacingOccurrences(of: "</head>", with: "<style>\(css)</style></head>")) else { print("PROBE undrawn", f); continue }
                print("PROBE", f, way, (PDFDocument(data: d)?.string ?? "none").replacingOccurrences(of: "\n", with: " | "))
                if ["handwritten", "official"].contains(f), way == "plain" || way == "noopt" { print("PROBEPDF", f, way, d.base64EncodedString()) }
            }
        }

        // How a PDF looks: asked for in words, kept, and picked by hand.
        m = await say("ทำแผนเที่ยวเป็น pdf สีชมพู ฟอนต์ลายมือ", ReplyResult(text: "ได้แล้ว\n[[file: ทริป.pdf]]\n# แผนเที่ยวเชียงใหม่\nผู้ใหญ่ที่นี่น้ำใจดี\n[[/file]]"))
        let pink = m.made?.first
        check("a look asked for in Thai", pink?.source.hasPrefix("Style: ") == true && pink?.source.contains("font=handwritten") == true && pink?.source.contains("color=pink") == true, pink?.source ?? "none")
        check("the fonts are in the app", pink?.html?.contains("font/woff2;base64,") == true)
        let inPink = await pdfText(pink).filter { !$0.isWhitespace }
        check("its words can still be read back", inPink.contains("แผนเที่ยวเชียงใหม่") && inPink.contains("ผู้ใหญ่ที่นี่น้ำใจดี") && !inPink.contains("Style"), inPink)
        m = await say("make it green", ReplyResult(text: "Sure, green it is!"))
        check("green, though the model sent no file", m.made?.first?.source.contains("color=green") == true && m.made?.first?.source.contains("font=handwritten") == true && m.made?.first?.again == true, m)
        if let green = m.made?.first {
            chat.dress(green.id, in: m.id, companion: me, "font", "serif")
            let now = chat.messages(me).last?.made?.first
            check("a font picked by hand", now?.source.contains("font=serif") == true && now?.id != green.id, now?.source ?? "none")
        }
        check("the menu has every choice", DocsJS.menu.looks.count == 8 && DocsJS.menu.fonts.count == 12 && DocsJS.menu.colors.count == 16)

        // Word, Excel and PowerPoint: the same writer as on the website.
        for (name, source, inside) in [("ตาราง.docx", DemoMode.studyDOCX, "word/document.xml"), ("budget.xlsx", DemoMode.budgetXLSX, "xl/workbook.xml"), ("deck.pptx", DemoMode.slidesPPTX, "ppt/presentation.xml")] {
            m = await say("make a file", ReplyResult(text: "Here.\n[[file: \(name)]]\n\(source)\n[[/file]]"))
            let d = await bytes(m.made?.first)
            check("\(name) is a real Office file", m.made?.first?.name == name && m.made?.first?.kind == .office && d.starts(with: [0x50, 0x4B, 3, 4]) && d.range(of: Data(inside.utf8)) != nil, m.text)
            check("\(name) can be read in the app", m.made?.first?.html?.contains("<body") == true)
        }
        check("the card says what's in it", (try? MadeFile.make(name: "a.xlsx", content: DemoMode.budgetXLSX))?.meta == "Excel · 5 rows", (try? MadeFile.make(name: "a.xlsx", content: DemoMode.budgetXLSX))?.meta ?? "none")
        check("a broken formula is pointed out", (try? MadeFile.make(name: "a.xlsx", content: "| A | B |\n|---|---|\n| 1 | =[Nope]*2 |"))?.info?.problems?.isEmpty == false)

        // Thai.
        m = await say("ช่วยทำตารางอ่านหนังสือเป็น PDF ให้หน่อย", ReplyResult(text: "ได้แล้วค่ะ สู้ ๆ นะคะ\n[[file: ตารางอ่านหนังสือ.pdf]]\n\(DemoMode.studyPDF)\n\nขอบคุณครับ\n[[/file]]"))
        // PDFKit reads small gaps between Thai letters as spaces ("ฟิ สิกส์").
        let thai = await pdfText(m.made?.first).filter { !$0.isWhitespace }
        check("a Thai PDF with a Thai name", m.made?.first?.name == "ตารางอ่านหนังสือ.pdf" && !thai.isEmpty, m)
        check("its Thai words can be read back", thai.contains("ตารางอ่านหนังสือ") && thai.contains("ฟิสิกส์") && thai.contains("นอนก่อนสี่ทุ่ม"), thai)
        check("no khrap or kha in the message, the file is left alone", m.text == "ได้แล้ว สู้ ๆ นะ" && m.made?.first?.source.contains("ขอบคุณครับ") == true, m.text)

        // A spreadsheet. What's inside a file is never a marker.
        let before = s.todos.items.count
        m = await say("งบเป็นไฟล์ csv", ReplyResult(text: "นี่เลย\n[[file: งบ.csv]]\n```csv\n\(DemoMode.budgetThaiCSV)\n[[todo: ไม่ใช่งาน]]\n```\n[[/file]]\n[[todo: ซื้อหนังสือ]]"))
        let csv = await bytes(m.made?.first)
        check("a CSV says it's UTF-8, so Excel shows Thai", csv.starts(with: [0xEF, 0xBB, 0xBF]) && String(decoding: csv, as: UTF8.self).contains("ค่าหนังสือ,450"))
        check("the fence around it is gone", m.made?.first?.source.contains("```") == false, m.made?.first?.source ?? "")
        check("markers outside still work, inside they don't", s.todos.items.count == before + 1 && m.notes?.count == 1 && m.made?.first?.source.contains("[[todo:") == true, m.notes ?? [])

        // Files that didn't get made: the message says so.
        m = await say("make a pdf of the whole book", ReplyResult(text: "Here's your PDF!\n[[file: book.pdf]]\n# Chapter 1\nIt was a dark"))
        check("cut off: no file, no claim, no raw text", m.made == nil && m.text.contains("couldn't make book.pdf") && !m.text.contains("Here's your") && !m.text.contains("Chapter"), m.text)
        m = await say("ทำสรุปเป็นไฟล์ pdf", ReplyResult(text: "ได้แล้ว\n[[file: สรุป.pdf]]\n# บทที่ 1"))
        check("the same in Thai", m.made == nil && m.text.hasPrefix("ทำไฟล์ สรุป.pdf ไม่สำเร็จ"), m.text)
        m = await say("make a pdf note", ReplyResult(text: "Here.\n[[file: note.pdf]]\nAll of it.", saidStop: true))
        check("only the end marker was forgotten: the file is whole", m.made?.count == 1, m.text)
        m = await say("as a picture please", ReplyResult(text: "Here's the file.\n[[file: cv.png]]\nCV\n[[/file]]"))
        check("a type it can't make", m.made == nil && m.text.contains(".png"), m.text)
        m = await say("make a txt file", ReplyResult(text: "Done.\n[[file: a.txt]]\n\n[[/file]]"))
        check("an empty one", m.made == nil && m.text.contains("empty"), m.text)
        m = await say("make me a pdf of that", ReplyResult(text: "Here's your PDF!"))
        check("says it made one, but there's none", m.made == nil && m.text.contains("no file actually came through"), m.text)
        m = await say("how are you", ReplyResult(text: "Good. Saw a nice pdf today."))
        check("plain chat is left alone", m.text == "Good. Saw a nice pdf today.", m.text)
        m = await say("make a pdf", ReplyResult(text: "Sure.\n[[file: x.pdf]]\nhalf", cancelled: true))
        check("Stop halfway: not made, and it says so", m.made == nil && m.text.contains("stopped me"), m.text)
        m = await say("make a pdf", ReplyResult(text: "Sure.\n[[file: x.pdf]]\nhalf", error: APIError(status: 500, message: "no", code: nil)))
        check("the reply failed: not made, with its error", m.made == nil && m.error != nil && !m.text.contains("half"), m.text)
        m = await say("make a pdf", ReplyResult(text: "[[file: x.pdf]]\nWords\n[[/file]]"))
        check("only a file: it still says something", m.made?.count == 1 && m.text == "Here's x.pdf.", m.text)

        // Two at once, and one with no end before the next.
        m = await say("both files", ReplyResult(text: "Both.\n[[file: a.md]]\none\n[[file: b.json]]\n{\"two\": 2}\n[[/file]]\nEnjoy."))
        check("two files", m.made?.map(\.name) == ["a.md", "b.json"] && m.made?.map(\.source) == ["one", "{\"two\": 2}"], m.made ?? [])
        check("words on both sides are kept", m.text.contains("Both.") && m.text.contains("Enjoy."), m.text)

        // A reply the server carried on after a break.
        let long = "# Plan\nThis is how the file begins, with enough words to compare."
        check("carried on by starting over", FileBlocks.split("Ok\n[[file: a.md]]\n\(long)\nhal[[file: a.md]]\n\(long)\nhalf and the rest\n[[/file]]").blocks
              == [.init(name: "a.md", content: long + "\nhalf and the rest", closed: true)])

        // While it's written, none of the file shows, wherever it breaks off.
        let whole = "On it.\n[[file: plan.pdf]]\nSECRET words | in a [table]]\n[[/file]]\n[[todo: x]]"
        let leaks = whole.indices.map { ActionParser.visible(String(whole[..<$0])) }.filter { $0.contains("[[") || $0.contains("SEC") }
        check("half a file never shows as text", leaks.isEmpty, leaks)
        check("it says which file it's writing", FileBlocks.writing("Ok [[file: plan.pdf]]\n# a") == "plan.pdf" && FileBlocks.writing(whole) == nil && FileBlocks.writing("Ok [[fil") == nil)

        // Names come from the model.
        let names = ["../../Library/secret.pdf": "secret.pdf", "/etc/passwd": "passwd.txt", ".hidden": "hidden.txt", "a\u{202E}fdp.txt": "afdp.txt",
                     "": "file.txt", "report": "report.txt", "C:\\x\\y.csv": "Cxy.csv"]
        for (raw, want) in names { check("name \(raw.debugDescription)", MadeFile.clean(raw) == want, MadeFile.clean(raw)) }
        check("nothing iOS would install or run", (try? MadeFile.make(name: "wifi.mobileconfig", content: "<plist/>"))?.name == "wifi.mobileconfig.txt")
        for html in [PDFMaker.html("Hi <img src=\"https://example.com/x.png\"> <script>1</script>"), DocsJS.html(kind: "docx", source: "Hi <img src=\"https://example.com/x.png\"> <script>1</script>", name: "a.docx") ?? "<script"] {
            check("a document loads nothing from outside", !html.contains("<img") && !html.contains("<script"), html)
        }

        // A web page runs, but can't reach anything.
        let guardian = ClosedWebPage.Coordinator()
        let page = ClosedWebPage.view(DemoMode.pageHTML, delegate: guardian)
        var shown = ""
        for _ in 0..<100 where !(shown.contains("ถูกต้อง") && (shown.contains("closed in") || shown.contains("online"))) {
            try? await Task.sleep(for: .milliseconds(200))
            shown = (try? await page.evaluateJavaScript("document.body ? document.body.innerText : ''")) as? String ?? ""
        }
        check("a web page opens and its button works", shown.contains("capital of Japan") && shown.contains("ถูกต้อง"), shown)
        check("a web page can't go online", shown.contains("closed in") && !shown.contains("online"), shown)

        // The spreadsheet's table.
        check("quoted cells", CSVTable.rows("a,\"b, \"\"c\"\"\"\r\n1,\n\n") == [["a", "b, \"c\""], ["1", ""]], CSVTable.rows("a,\"b, \"\"c\"\"\"\r\n1,\n\n"))

        // Saved and read back, after iOS cleared the copy it had drawn.
        let all = chat.messages(me)
        let copy = (try? JSONEncoder().encode(all)).flatMap { try? JSONDecoder().decode([BotMessage].self, from: $0) } ?? []
        check("files survive saving", copy == all)
        MadeFile.forget(all.flatMap { $0.made ?? [] })
        let again = await pdfText(copy.first { $0.id == first.id }?.made?.first)
        check("and open again after a restart", again.contains("Senso-ji"))

        // What goes back to the model stays small.
        var big = BotMessage(role: .assistant, text: "Here.", raw: "Here.")
        big.made = [try? MadeFile.make(name: "big.txt", content: String(repeating: "long ", count: 6000))].compactMap { $0 }
        check("a very long file is only named", FileBlocks.shown(in: [big]).isEmpty && big.forModel(showing: []).contains("big.txt") && big.forModel.count < 200)

        // Asking for one.
        for t in ["make me a pdf of this", "can you put that in a spreadsheet", "save it as a file", "make slides about bees", "ทำสไลด์เรื่องผึ้งให้หน่อย", "ขอไฟล์ PDF หน่อย", "ทำเป็น csv ให้ที", "เขียนสรุปเป็นไฟล์"] {
            check("asks for a file: \(t)", FileBlocks.wanted(t))
        }
        for t in ["how was your day", "remind me to call mum", "วันนี้เหนื่อยมาก", "เตือนให้โทรหาแม่"] { check("doesn't: \(t)", !FileBlocks.wanted(t)) }
        check("there's room for a whole file", ChatStore.maxTokens(for: [BotMessage(role: .user, text: "", raw: "make a pdf")]) == 8192
              && ChatStore.maxTokens(for: [BotMessage(role: .user, text: "", raw: "hi")]) == 4096)
        check("making one isn't looking in your apps", !ChatStore.needsConnectors("ขอไฟล์ตารางเรียน") && ChatStore.needsConnectors("หาไฟล์ให้ที") && ChatStore.needsConnectors("make a file from my gmail"))

        // On a call, and in a group.
        m = await say("make me a pdf", ReplyResult(text: "It's in the chat.\n[[file: call.pdf]]\nWords\n[[/file]]"), voice: true)
        check("on a call the file is in the chat, and isn't read out", m.made?.count == 1 && m.text == "It's in the chat.", m.text)
        if let group = s.companions.groups.first {
            let crew = s.companions.members(of: group)
            chat.demoSet([], in: group.id)
            sent = []
            script = [ReplyResult(text: "Here, eat well.\n[[file: menu.pdf]]\n# Menu\n[[/file]]")] + crew.dropFirst().map { _ in ReplyResult(text: "Looks tasty.") }
            chat.sendGroup("make a menu pdf", group: group, members: crew, settings: s.settings, auth: s.auth, account: s.account)
            await quiet()
            let rows = chat.messages(group.id)
            check("in a group one of them makes it", rows.compactMap(\.made).count == 1 && rows.dropFirst().first?.made?.first?.name == "menu.pdf", rows.map(\.text))
            check("the others know, and are told not to", sent.count == crew.count && sent.dropFirst().allSatisfy {
                ($0.first?["content"] as? String)?.contains("You can't make one this time") == true && ($0.last?["content"] as? String)?.contains("menu.pdf") == true
            }, sent.count)
        }

        // Clearing the chat takes the drawn copies along.
        let link = await copy.first { $0.id == first.id }?.made?.first?.url()
        chat.clear(me)
        check("a cleared chat leaves no files", link.map { !FileManager.default.fileExists(atPath: $0.path) } == true)

        print(bad == 0 ? "SELFTEST PASS" : "SELFTEST FAIL")
        exit(bad == 0 ? 0 : 1)
    }
}
#endif
