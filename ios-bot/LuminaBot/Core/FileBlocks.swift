import Foundation

/// How a companion hands over a file: its message, then
///   [[file: tokyo-plan.pdf]]
///   …the whole file…
///   [[/file]]
/// The app takes that out of the reply, makes the file (MadeFile) and shows
/// it under the message. One that never reached its end isn't made, and the
/// message says so instead of claiming it. It's plain text in the reply, so
/// a reply the server finishes while the app is closed brings its file along.
enum FileBlocks {
    struct Block: Equatable {
        var name: String
        var content: String
        /// It got to its [[/file]], or the next file began.
        var closed: Bool
    }

    static let maxFiles = 4

    private static func re(_ p: String) -> NSRegularExpression { try! NSRegularExpression(pattern: p, options: [.caseInsensitive]) }
    private static let opening = re(#"\[\[\s*file\s*:\s*([^\[\]\n]{1,200}?)\s*\]\]"#)
    private static let closing = re(#"\[\[\s*(?:/\s*file|end\s?_?file)\s*\]\]"#)
    /// A code fence the model put around the block itself.
    private static let emptyFence = re(#"```[a-z]*\s*```"#)

    // MARK: - Reading a reply

    /// The reply without its files, and the files. Everything after an open
    /// [[file: …]] belongs to the file, so half of one never shows as text.
    static func split(_ raw: String) -> (rest: String, blocks: [Block]) {
        guard raw.range(of: "[[") != nil else { return (raw, []) }
        let ns = raw as NSString
        var rest = "", at = 0
        var blocks: [Block] = []
        while let head = opening.firstMatch(in: raw, range: NSRange(location: at, length: ns.length - at)) {
            rest += ns.substring(with: NSRange(location: at, length: head.range.location - at))
            let from = head.range.location + head.range.length
            let left = NSRange(location: from, length: ns.length - from)
            let end = closing.firstMatch(in: raw, range: left)?.range
            let next = opening.firstMatch(in: raw, range: left)?.range
            let name = ns.substring(with: head.range(at: 1)).components(separatedBy: "|")[0].trimmingCharacters(in: .whitespaces)
            var stop = ns.length, closed = false
            at = ns.length
            if let end, end.location < (next?.location ?? Int.max) {
                (stop, at, closed) = (end.location, end.location + end.length, true)
            } else if let next {
                (stop, at, closed) = (next.location, next.location, true)
            }
            let content = unfenced(ns.substring(with: NSRange(location: from, length: stop - from)))
            if let last = blocks.last, last.name == name, openEnded(raw: ns, before: head.range.location) {
                // The same file again without an end between them: a reply that
                // was carried on. Started over, or went on where it stopped.
                blocks.removeLast()
                let again = content.hasPrefix(String(last.content.prefix(40)))
                blocks.append(Block(name: name, content: again ? content : last.content + "\n" + content, closed: closed))
            } else {
                blocks.append(Block(name: name, content: content, closed: closed))
            }
        }
        rest += ns.substring(from: at)
        for r in [closing] + (blocks.isEmpty ? [] : [emptyFence]) {
            rest = r.stringByReplacingMatches(in: rest, range: NSRange(location: 0, length: (rest as NSString).length), withTemplate: "")
        }
        return (rest, blocks)
    }

    /// The last file before `at` never reached its [[/file]].
    private static func openEnded(raw: NSString, before at: Int) -> Bool {
        let whole = NSRange(location: 0, length: at)
        let head = opening.matches(in: raw as String, range: whole).last?.range.location ?? 0
        return (closing.matches(in: raw as String, range: whole).last?.range.location ?? -1) < head
    }

    /// Without the blank lines around it, or a code fence around all of it.
    private static func unfenced(_ s: String) -> String {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        var lines = t.components(separatedBy: "\n")
        guard lines.count > 2, lines[0].hasPrefix("```"), lines[lines.count - 1] == "```",
              !lines.dropFirst().dropLast().contains(where: { $0.hasPrefix("```") }) else { return t }
        lines.removeFirst()
        lines.removeLast()
        return lines.joined(separator: "\n")
    }

    /// The file being written right now, for "Writing tokyo-plan.pdf".
    static func writing(_ raw: String) -> String? {
        guard let head = raw.range(of: "[[file:", options: [.backwards, .caseInsensitive]),
              let close = raw.range(of: "]]", range: head.upperBound..<raw.endIndex),
              raw.range(of: "[[/file", options: .caseInsensitive, range: close.upperBound..<raw.endIndex) == nil else { return nil }
        return MadeFile.clean(String(raw[head.upperBound..<close.lowerBound].prefix(200)))
    }

    // MARK: - The end of a reply

    enum Ending { case finished, unsure, stopped, failed }

    struct Outcome {
        /// The reply without its files; other markers are still in it.
        var text: String
        var made: [MadeFile] = []
    }

    /// Makes the files of a finished reply. What the message says always
    /// matches what came of it: a file that couldn't be made is named, with
    /// why, and "here's your PDF" with no file in the reply is put right.
    /// `asked`: the person wanted a file made.
    @MainActor
    static func finish(_ raw: String, ending: Ending, thai: Bool, asked: Bool) -> Outcome {
        let (rest, blocks) = split(raw)
        let cut = rest.range(of: "[[")?.lowerBound ?? rest.endIndex
        var words = rest[..<cut].trimmingCharacters(in: .whitespacesAndNewlines)
        let markers = String(rest[cut...]).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !blocks.isEmpty else {
            guard asked, ending == .finished || ending == .unsure, claims(words) else { return Outcome(text: raw) }
            words += "\n" + (thai ? "เดี๋ยวนะ ไฟล์ยังไม่ได้ถูกสร้างจริง บอกอีกทีเดี๋ยวทำให้เลย"
                                  : "Hold on, no file actually came through. Ask me once more and I'll make it.")
            return Outcome(text: [words, markers].filter { !$0.isEmpty }.joined(separator: "\n"))
        }
        var made: [MadeFile] = [], missed: [String] = []
        for b in blocks.prefix(maxFiles) {
            do {
                if !b.closed, ending != .finished { throw ending == .stopped ? MadeFile.Problem.stopped : .cutOff }
                made.append(try MadeFile.make(name: b.name, content: b.content))
            } catch {
                let name = MadeFile.clean(b.name), why = ((error as? MadeFile.Problem) ?? .drawing).words(thai: thai)
                missed.append(thai ? "ทำไฟล์ \(name) ไม่สำเร็จ \(why)" : "I couldn't make \(name). \(why)")
            }
        }
        // The reply failed as a whole: its error says so, and Try again is there.
        if ending == .failed { missed = [] }
        if made.isEmpty, !missed.isEmpty { words = "" }
        if words.isEmpty, !made.isEmpty {
            let names = made.map(\.name).joined(separator: ", ")
            words = thai ? "ได้แล้ว \(names)" : "Here's \(names)."
        }
        return Outcome(text: ([words] + missed + [markers]).filter { !$0.isEmpty }.joined(separator: "\n"), made: made)
    }

    /// "Here's your PDF", "made you a file", "ทำไฟล์ให้แล้ว", or a file's name.
    static func claims(_ text: String) -> Bool {
        guard !text.hasSuffix("?") else { return false }   // offering one, not claiming it
        let kinds = "(?:files?|pdfs?|csv|spreadsheet)"
        return [#"\b(?:here['’]?s|here is|attached|i['’]?ve (?:made|created|saved)|(?:i|just) made)(?: you)?(?: (?:the|your|a|an))? (?:[^\s.!?]+ ){0,4}"# + kinds + #"\b"#,
                #"(?:ทำ|สร้าง|แนบ|เขียน|เซฟ)[^\n]{0,40}(?:ไฟล์|pdf|csv)[^\n]{0,20}แล้ว"#, #"(?:นี่|อันนี้)[^\n]{0,10}(?:ไฟล์|pdf|csv)"#,
                #"[\w\u0E00-\u0E7F-]+\.(?:pdf|csv|txt|md|html|json|docx|xlsx)\b"#]
            .contains { text.range(of: $0, options: [.regularExpression, .caseInsensitive]) != nil }
    }

    /// Does this ask for a file? It gets a longer answer, and "ไฟล์" alone
    /// doesn't send it through the connected apps.
    static func wanted(_ text: String) -> Bool {
        let kinds = "(?:files?|pdfs?|csv|txt|html|json|markdown|spreadsheet|excel|word doc|docx|xlsx|document)"
        return [#"\b(?:make|create|write|generate|export|save|give|send|turn|put|convert|build|draft|need|want|get)\b[\s\S]{0,80}\b"# + kinds + #"\b"#,
                #"\bas an? "# + kinds + #"\b"#,
                #"(?:ทำ|สร้าง|เขียน|ขอ|ส่ง|เซฟ|บันทึก|แปลง|เอา|อยากได้|เป็น)[\s\S]{0,80}(?:ไฟล์|เอกสาร|pdf|csv|html|excel|word)"#]
            .contains { text.range(of: $0, options: [.regularExpression, .caseInsensitive]) != nil }
    }

    static func isThai(_ s: String) -> Bool { s.unicodeScalars.contains { (0x0E01...0x0E5B).contains($0.value) } }

    // MARK: - Prompt and history

    static let prompt = """
        When they ask for a file (a PDF, a document, a spreadsheet, a list to print or send), make it. Write your message first, one short line in your usual voice, then the file, exactly like this:
        [[file: short-name.pdf]]
        the whole finished file
        [[/file]]
        The app turns that into a real file under your message, which they can open, save and share. Pick the type that fits: .pdf for something to read or print (write it in Markdown: # headings, lists, tables), .csv for a spreadsheet (it opens in Excel, Numbers and Google Sheets), or .txt, .md, .html, .json or a code file.
        The texting style is for your message only. The file itself is complete, properly written and laid out, in the language they want, up to about 1,200 words; if it needs more, make the most useful part and say so. Always end it with [[/file]]. Don't repeat in your message what's in it.
        You can't make Word, Excel, PowerPoint, picture or zip files: say so and offer a PDF or a CSV. Never say you made, sent or attached a file unless its block is in that same reply. To change a file you made, write the whole new version the same way. Only make a file when they ask for one.
        """

    /// How many characters of earlier files go back to the model in full, so
    /// "add a row for lunch" works. Older ones are only named.
    static let historyRoom = 20_000

    /// The newest files that fit, by id.
    static func shown<C: BidirectionalCollection>(in history: C) -> Set<String> where C.Element == BotMessage {
        var room = historyRoom
        var ids: Set<String> = []
        for f in history.reversed().flatMap({ ($0.made ?? []).reversed() }) {
            guard f.source.count <= room else { break }
            room -= f.source.count
            ids.insert(f.id)
        }
        return ids
    }

    /// A reply's files as the model reads them.
    static func history(_ files: [MadeFile], showing shown: Set<String>) -> String {
        files.map { f in
            shown.contains(f.id) ? "[[file: \(f.name)]]\n\(f.source)\n[[/file]]"
                : "(\(f.name) was made here; its text isn't shown.)"
        }.joined(separator: "\n")
    }
}
