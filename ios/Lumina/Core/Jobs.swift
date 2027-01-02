import Foundation

// Interviews and checklists: the part without a screen. Before a job that
// depends on things only you know, Lumina asks a few questions you tap; a long
// job shows what is done and what is left. Both are blocks in the reply, which
// server/jobs.js writes:
//
//   ```ask                              ```steps
//   Q: Who is coming?                   - Choose the area to stay
//   - Just me                           - Plan day 1
//   - Friends: slower mornings          ```
//   ```                                 [[step 1]] … the work of step 1 …
//
// A step is ticked by what was written, never by the model saying so: its work
// has to be there, and either the next step has begun or the reply ended by
// itself. Stopped, cut off or failed: the step it was on stays open.
//
// The same rules as js/jobs.js; test/jobs.json holds the examples both are
// checked with. This file is the same in both apps: ios/Lumina/Core/Jobs.swift
// and ios-bot/LuminaBot/Shared/Jobs.swift (test/ios-shared.test.js checks).

struct JobStep: Codable, Equatable {
    enum State: String, Codable { case done, now, todo }
    var title: String
    var state: State
}

struct JobQuestion: Codable, Equatable {
    struct Option: Codable, Equatable {
        var text: String
        var note: String = ""
    }
    var q: String
    /// More than one answer is fine.
    var many: Bool = false
    var options: [Option] = []
}

/// "Keep going": all the steps, and the numbers of those still to do. Saved
/// with your message (js/chat.js `jobs`), so a retry asks for the same.
struct JobsLeft: Codable, Equatable {
    var steps: [String]
    var left: [Int]
    var body: [String: Any] { ["steps": steps, "left": left] }

    init?(_ steps: [JobStep]) {
        let open = steps.indices.filter { steps[$0].state != .done }.map { $0 + 1 }
        guard steps.count > 1, !open.isEmpty else { return nil }
        self.steps = steps.map(\.title)
        left = open
    }

    /// What your message says.
    var words: String {
        let parts = left.compactMap { steps.indices.contains($0 - 1) ? steps[$0 - 1] : nil }.joined(separator: ", ")
        return String(localized: "Keep going: \(parts)")
    }
}

enum Jobs {
    static let maxSteps = 12, maxQuestions = 6, maxOptions = 6

    struct Reply: Equatable {
        /// Without the blocks and the markers.
        var text: String
        var ask: [JobQuestion]? = nil
        /// The questions are still arriving.
        var asking = false
        var steps: [JobStep]? = nil
    }

    private static func re(_ p: String) -> NSRegularExpression {
        try! NSRegularExpression(pattern: p, options: [.caseInsensitive])
    }
    private static let mark = re(#"[ \t]*(?:\*\*|#{1,6}[ \t]+)?\[\[\s*(?:step|ขั้น(?:ตอน)?(?:ที่)?)\s*[:#]?\s*([0-9]{1,2})\s*\]\](?:\*\*)?[ \t]*:?"#)
    /// "[[ste": a marker still arriving.
    private static let tail = re(#"\n?[ \t]*(?:\*\*|#{1,6}[ \t]+)?\[(?:\[[^\]\n]{0,24}\]?)?\z"#)
    /// "```ste": a block still arriving.
    private static let fence = re(#"(?:\A|\n)[ \t]*`{1,3}(?:as?k?|st?e?p?s?)?\z"#)
    /// Some models end a block with these.
    private static let leftover = re(#"</?(?:function|tool_call|tool_response|parameter)[^>\n]*>"#)
    private static let isQuestion = re(#"\A\s*(?:[-*]\s+)?(?:[0-9]+[.)]\s*)?\**\s*(?:Q|Question|คำถาม)\s*[0-9]*\s*\**\s*[:：.]\s*\**\s*(.+)\z"#)
    private static let many = re(#"\s*[(\[（]\s*(?:pick|choose|select|tick)\s+(?:any|all|one or more|multiple|as many|several|up to)[^)\]）]*[)\]）]|\s*[(\[（]\s*(?:multiple choice|เลือกได้(?:หลาย|มากกว่า)[^)\]）]*)[)\]）]"#)
    private static let optionLine = re(#"\A\s*(?:[-*•]|[0-9]+[.)]|[A-H][.)])\s+(?:\[[ x]?\]\s*)?(.+)\z"#)
    private static let other = re(#"\A(?:others?|something else|อื่น ?ๆ)(?![\p{L}\p{M}]).{0,40}\z"#)
    private static let noted = re(#"\A(.{1,60}?)\s*(?:[:：]|\s[–—-])\s+(.+)\z"#)
    private static let stepLine = re(#"\A\s*(?:[-*•]|[0-9]+[.)])\s+(?:\[[ x]?\]\s*)?(.+)\z"#)
    private static let blockEnd = re(#"\n[ \t]*```[ \t]*(?=\n|\z)"#)
    private static let askStart = re(#"(?:\A|\n)[ \t]*```[ \t]*ask[ \t]*(?=\n|\z)"#)
    private static let stepsStart = re(#"(?:\A|\n)[ \t]*```[ \t]*steps[ \t]*(?=\n|\z)"#)
    private static let bold = re(#"\*\*|__"#)
    private static let spaces = re(#"\s+"#)
    private static let notWords = re(#"[^\p{L}\p{N}\p{M}]+"#)
    private static let letters = re(#"[\p{L}\p{N}]"#)
    private static let onlyHeading = re(#"\A\s*(?:#{1,6}\s.*|\*\*[^*]+\*\*:?|[-*_]{3,})\s*\z"#)
    private static let handedOver = re(#"\[\[\s*(?:file|work)\s*:"#)
    private static let gaps = re(#"\n{3,}"#)
    private static let partStart = re(#"\n(?=\s*(?:#{1,6}\s|\*\*[^*\n]+\*\*:?[^\S\n]*(?:\n|\z)))"#)

    private static func swap(_ r: NSRegularExpression, in s: String, with t: String = "") -> String {
        r.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: s.utf16.count), withTemplate: t)
    }
    private static func first(_ r: NSRegularExpression, in s: String) -> NSTextCheckingResult? {
        r.firstMatch(in: s, range: NSRange(location: 0, length: s.utf16.count))
    }
    private static func group(_ r: NSRegularExpression, in s: String, _ n: Int = 1) -> String? {
        guard let m = first(r, in: s), m.range(at: n).location != NSNotFound else { return nil }
        return (s as NSString).substring(with: m.range(at: n))
    }
    private static func trim(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
    private static func clean(_ s: String) -> String { trim(swap(spaces, in: swap(bold, in: s), with: " ")) }
    static func key(_ s: String) -> String { trim(swap(notWords, in: clean(s).lowercased(), with: " ")) }

    private struct Block { var before: String, body: String, after: String, closed: Bool }

    private static func block(_ raw: String, _ start: NSRegularExpression) -> Block? {
        guard let m = first(start, in: raw) else { return nil }
        let ns = raw as NSString
        let rest = ns.substring(from: m.range.location + m.range.length)
        let before = ns.substring(to: m.range.location)
        guard let end = first(blockEnd, in: rest) else { return Block(before: before, body: rest, after: "", closed: false) }
        let r = rest as NSString
        return Block(before: before, body: r.substring(to: end.range.location),
                     after: r.substring(from: end.range.location + end.range.length), closed: true)
    }

    // MARK: - Questions

    private static func option(_ line: String) -> JobQuestion.Option {
        let s = clean(line)
        if let a = group(noted, in: s, 1), let b = group(noted, in: s, 2) { return .init(text: trim(a), note: trim(b)) }
        return .init(text: s)
    }

    static func questions(_ body: String) -> [JobQuestion] {
        var out: [JobQuestion] = []
        for line in swap(leftover, in: body).components(separatedBy: "\n") {
            if let q = group(isQuestion, in: line) {
                out.append(JobQuestion(q: clean(swap(many, in: q)), many: first(many, in: q) != nil))
                continue
            }
            guard var cur = out.last else { continue }
            if let o = group(optionLine, in: line), !clean(o).isEmpty {
                let x = option(o)
                // The box for your own words is always there.
                if first(other, in: x.text) == nil, cur.options.count < maxOptions,
                   !cur.options.contains(where: { key($0.text) == key(x.text) }) { cur.options.append(x) }
            } else if cur.options.isEmpty, first(many, in: line) != nil {
                cur.many = true
            }
            out[out.count - 1] = cur
        }
        return Array(out.filter { !$0.q.isEmpty }.prefix(maxQuestions))
    }

    /// What goes back as your message: a line for each question.
    static func answers(_ list: [JobQuestion], _ picks: [[String]]) -> String {
        zip(list, picks).filter { !$1.isEmpty }.map { $0.q + " → " + $1.joined(separator: ", ") }.joined(separator: "\n")
    }

    /// The same questions as a block, for the model to read.
    static func write(_ intro: String, _ list: [JobQuestion]) -> String {
        let qs = list.map { x in
            "Q: " + x.q + (x.many ? " (pick any)" : "") + "\n" + options(x)
        }
        return (intro.isEmpty ? "" : intro + "\n\n") + "```ask\n" + qs.joined(separator: "\n\n") + "\n```"
    }
    private static func options(_ x: JobQuestion) -> String {
        x.options.map { "- " + $0.text + ($0.note.isEmpty ? "" : ": " + $0.note) }.joined(separator: "\n")
    }

    // MARK: - Steps

    static func titles(_ body: String) -> [String] {
        Array(swap(leftover, in: body).components(separatedBy: "\n").compactMap { line -> String? in
            guard let t = group(stepLine, in: line) else { return nil }
            let c = String(clean(swap(mark, in: t)).prefix(120))
            return c.isEmpty ? nil : c
        }.prefix(maxSteps))
    }

    /// The reply begins with a checklist.
    static func stepsIn(_ raw: String) -> [String]? {
        guard raw.contains("```"), let s = block(raw, stepsStart) else { return nil }
        let list = titles(s.body)
        return list.count > 1 ? list : nil
    }

    /// Is there work in it, not only a heading?
    private static func hasWork(_ text: String) -> Bool {
        if text.contains("```") || first(handedOver, in: text) != nil { return true }
        let body = text.components(separatedBy: "\n").filter { first(onlyHeading, in: $0) == nil }.joined(separator: " ")
        return letters.numberOfMatches(in: body, range: NSRange(location: 0, length: body.utf16.count)) >= 12
    }

    /// `raw`: the whole reply as it was written. `live`: still being written.
    /// `broken`: stopped, cut short or failed. `worked`: after how many
    /// characters a tool really did something (a file made, a command run).
    static func read(_ whole: String, live: Bool = false, broken: Bool = false, worked: [Int] = []) -> Reply {
        var raw = whole
        var out = Reply(text: raw)
        guard raw.contains("```") || raw.contains("[[") else {
            if live { out.text = swap(fence, in: raw) }
            return out
        }

        if let a = block(raw, askStart) {
            if live && !a.closed { return Reply(text: trim(a.before), asking: true) }
            let q = questions(a.body), after = trim(swap(leftover, in: a.after))
            if !q.isEmpty {
                // A reply stops here; only real content after it is still shown.
                let text = [trim(a.before), after.utf16.count > 200 ? after : ""].filter { !$0.isEmpty }.joined(separator: "\n\n")
                return Reply(text: text, ask: q)
            }
            raw = [trim(a.before), trim(a.body), after].filter { !$0.isEmpty }.joined(separator: "\n\n")
            out.text = raw
        }

        let s = block(raw, stepsStart)
        let list = s.map { titles($0.body) } ?? []
        if let s, !s.closed, live {
            out.text = trim(s.before)
            if list.count > 1 { out.steps = list.indices.map { JobStep(title: list[$0], state: $0 == 0 ? .now : .todo) } }
            return out
        }
        var work = raw
        if let s {
            let before = String(s.before.reversed().drop { $0.isWhitespace }.reversed())
            work = before + (before.isEmpty ? "" : "\n\n") + String(s.after.drop { $0.isWhitespace })
        }

        // Where each step begins, in the text without the markers.
        struct Mark { var n: Int, at: Int, from: Int }
        var marks: [Mark] = []
        var text = "", last = 0
        let ns = work as NSString
        for m in mark.matches(in: work, range: NSRange(location: 0, length: ns.length)) {
            text += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            last = m.range.location + m.range.length
            marks.append(Mark(n: Int(ns.substring(with: m.range(at: 1))) ?? 0, at: text.utf16.count, from: last))
        }
        text += ns.substring(from: last)
        if live { text = swap(fence, in: swap(tail, in: text)) }
        out.text = trim(!marks.isEmpty || s != nil ? swap(gaps, in: text, with: "\n\n") : text)
        guard list.count > 1 else {
            if s != nil, !list.isEmpty { out.text = trim(text) }
            return out
        }

        // The tools' places, counted in `work`: the block came before them.
        let gone = raw.utf16.count - ns.length
        let tools = worked.map { whole.prefix($0).utf16.count - gone }
        let ended = !live && !broken
        let t = text as NSString
        var done: Set<Int> = [], now = 0
        // The last markers stand together when what's left comes in one piece
        // (a page in one file): that piece is the work of all of them.
        var run = marks.count - 1
        while run > 0 {
            let a = min(marks[run - 1].at, t.length), b = min(marks[run].at, t.length)
            if !trim(t.substring(with: NSRange(location: a, length: b - a))).isEmpty { break }
            run -= 1
        }
        for (i, x) in marks.enumerated() where x.n >= 1 && x.n <= list.count {
            let next = i < run ? marks[i + 1] : nil
            let from = min(next == nil ? marks[marks.count - 1].at : x.at, t.length), to = min(next?.at ?? t.length, t.length)
            let ran = tools.contains { $0 >= x.from && $0 < (next?.from ?? Int.max) }
            if ran || hasWork(t.substring(with: NSRange(location: from, length: to - from))), next != nil || ended { done.insert(x.n) }
            if next == nil && live && now == 0 { now = x.n }
        }
        if marks.isEmpty {
            // No markers at all: a step counts when its own heading is there
            // with work under it.
            var parts: [String] = [], at = 0
            for m in partStart.matches(in: text, range: NSRange(location: 0, length: t.length)) {
                parts.append(t.substring(with: NSRange(location: at, length: m.range.location - at)))
                at = m.range.location + 1
            }
            parts.append(t.substring(from: at))
            for (i, title) in list.enumerated() {
                let k = key(title)
                guard let p = parts.firstIndex(where: { part in
                    let h = key(trim(part).components(separatedBy: "\n")[0])
                    return !h.isEmpty && (h.contains(k) || h.count > 5 && k.contains(h))
                }) else { continue }
                if hasWork(parts[p]), p < parts.count - 1 || ended { done.insert(i + 1) }
            }
            // Nothing to go by: no list is better than a wrong one.
            if !live && done.isEmpty { return out }
        }
        if live && now == 0 { now = (list.indices.first { !done.contains($0 + 1) } ?? -1) + 1 }
        out.steps = list.indices.map { i in
            JobStep(title: list[i], state: now == i + 1 ? .now : done.contains(i + 1) ? .done : .todo)
        }
        return out
    }

    /// "Keep going" starts a new reply with the same list: what earlier
    /// replies finished stays ticked. `before`: their lists, oldest first.
    static func withEarlier(_ steps: [JobStep], _ before: [[JobStep]]) -> [JobStep] {
        let mine = Set(steps.map { key($0.title) })
        var had: Set<String> = []
        for b in before {
            let same = b.filter { mine.contains(key($0.title)) }.count
            if same > 0, same * 2 >= steps.count { had.formUnion(b.filter { $0.state == .done }.map { key($0.title) }) }
        }
        // The one that looked current only because nothing came before it.
        var moved = false
        var out = steps
        for i in out.indices where out[i].state != .done && had.contains(key(out[i].title)) {
            if out[i].state == .now { moved = true }
            out[i].state = .done
        }
        if moved, let i = out.firstIndex(where: { $0.state == .todo }) { out[i].state = .now }
        return out
    }

    static func left(_ steps: [JobStep]?) -> [JobStep] { (steps ?? []).filter { $0.state != .done } }

    /// For copying, sharing, reading aloud and lock screens: no blocks, no markers.
    static func plain(_ raw: String) -> String {
        let r = read(raw)
        guard let ask = r.ask else { return r.text }
        let qs = ask.map { $0.q + ($0.options.isEmpty ? "" : "\n" + options($0)) }.joined(separator: "\n\n")
        return [r.text, qs].filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    /// Your message only answers the questions before it.
    static func asked(_ raw: String) -> Bool { raw.contains("```") && first(askStart, in: raw) != nil }
}

/// Lumina Code: steps ticked by what ran. The agent keeps its list with a tool
/// and says which steps it finished; each new tick needs something that really
/// ran and worked since the last one, or it stays open and the model is told.
struct JobList {
    private(set) var items: [JobStep]
    private var worked = 0, failed = false, claimed = ""

    init(_ saved: [JobStep] = []) {
        items = saved.map { JobStep(title: $0.title, state: $0.state == .done ? .done : .todo) }
    }

    /// A tool call ended; `ok`: it worked.
    mutating func ran(_ ok: Bool) {
        if ok { worked += 1 }
        failed = !ok
    }

    /// The model's new list. Returns what it reads back.
    mutating func set(_ steps: Any?) -> String {
        let was = items
        let want: [JobStep] = Array((steps as? [Any] ?? []).compactMap { x -> JobStep? in
            let o = x as? [String: Any] ?? ["title": x]
            let title = ["title", "step", "content", "text"].compactMap { o[$0] as? String }.first { !$0.isEmpty } ?? ""
            let words = title.replacingOccurrences(of: "**", with: "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
            guard !words.isEmpty else { return nil }
            let st = ((o["status"] ?? o["state"]) as? String ?? "").lowercased()
            let state: JobStep.State = ["done", "complete", "completed", "finished"].contains(st) ? .done
                : ["now", "in_progress", "in-progress", "in progress", "inprogress", "doing", "active", "current"].contains(st) ? .now : .todo
            return JobStep(title: String(words.prefix(120)), state: state)
        }.prefix(Jobs.maxSteps))
        guard want.count > 1 else { return "Error: give 2 to \(Jobs.maxSteps) steps, each with a title and a status (todo, now or done)." }
        var now = false
        var refused: [String] = []
        claimed = ""
        items = want.map { x in
            var x = x
            if was.contains(where: { $0.state == .done && Jobs.key($0.title) == Jobs.key(x.title) }) { x.state = .done; return x }
            if x.state == .done {
                if worked > 0 { worked -= 1; return x }
                refused.append(x.title)
                claimed = x.title
                x.state = .now
            }
            if x.state == .now {
                if now { x.state = .todo }
                now = true
            }
            return x
        }
        if !now, let i = items.firstIndex(where: { $0.state == .todo }) { items[i].state = .now }
        worked = 0
        let open = Jobs.left(items).count
        let no = refused.isEmpty ? "" : "Not ticked: " + refused.joined(separator: "; ") + ". Nothing has run for " + (refused.count > 1 ? "them" : "it")
            + " since the last update" + (failed ? " except a call that failed" : "") + ". Do the work with your tools first, then tick it. "
        return no + (open > 0 ? "The user sees the list: \(items.count - open) of \(items.count) done. Carry on with the next step."
                     : "The user sees that every step is done. Finish with a short summary.")
    }

    /// The turn is over. The last step can be the answer itself ("Explain what
    /// changed"); anything else open stays open.
    mutating func end(_ ok: Bool) {
        let open = items.indices.filter { items[$0].state != .done }
        if ok, open.count == 1, !failed,
           worked > 0 || (!claimed.isEmpty && Jobs.key(claimed) == Jobs.key(items[open[0]].title)) { items[open[0]].state = .done }
        for i in items.indices where items[i].state == .now { items[i].state = .todo }
    }
}

/// The two tools Lumina Code's agent has for this (js/agent.js).
enum JobTools {
    static let names = ["ask_user", "checklist"]

    static func schemas(ask: Bool) -> [[String: Any]] {
        func str(_ d: String) -> [String: Any] { ["type": "string", "description": d] }
        func object(_ props: [String: Any], _ need: [String]) -> [String: Any] { ["type": "object", "properties": props, "required": need] }
        func fn(_ name: String, _ desc: String, _ key: String, _ what: String, _ item: [String: Any]) -> [String: Any] {
            let list: [String: Any] = ["type": "array", "description": what, "items": item]
            let f: [String: Any] = ["name": name, "description": desc, "parameters": object([key: list], [key])]
            return ["type": "function", "function": f]
        }
        let options: [String: Any] = ["type": "array", "description": "2 to 4 short answers that lead to different results; never \"Other\"",
                                      "items": object(["label": str("The answer"), "note": str("A few words about it")], ["label"])]
        let any: [String: Any] = ["type": "boolean", "description": "Several answers are fine"]
        let status: [String: Any] = ["type": "string", "enum": ["todo", "now", "done"]]
        let asks = fn("ask_user", "Ask the user a few questions they answer with a tap, before work that could turn out very differently. Waits for the answers.",
                      "questions", "1 to 4 questions", object(["question": str("The question"), "pick_any": any, "options": options], ["question", "options"]))
        let list = fn("checklist", "Show the user the steps of a long job and which are done. Send the whole list each time.",
                      "steps", "Every step, in order", object(["title": str("2 to 6 words"), "status": status], ["title", "status"]))
        return ask ? [asks, list] : [list]
    }

    static func rules(ask: Bool) -> String {
        let asking = "When something they want made could turn out very differently depending on things only they know (what it's for, which look, which features), call ask_user before you start. Don't ask when the request is clear, when the answer is in the project, or when they said not to ask, and ask once."
        let list = "For a job with 3 or more steps, call checklist first with every step as todo or now. After each step, call it again with the whole list and that step as done, together with the tool calls of the next step. A step can only be ticked after a tool call for it worked. Don't write the list in your text."
        return ask ? asking + "\n" + list : list
    }

    /// The questions in an ask_user call.
    static func questions(_ args: [String: Any]) -> [JobQuestion] {
        let raw: [Any] = args["questions"] as? [Any] ?? (args["question"] == nil ? [] : [args])
        func word(_ o: [String: Any], _ keys: [String]) -> String {
            (keys.compactMap { o[$0] as? String }.first { !$0.isEmpty } ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return raw.prefix(4).compactMap { x -> JobQuestion? in
            let o = x as? [String: Any] ?? ["question": x]
            let q = word(o, ["question", "q"])
            guard !q.isEmpty else { return nil }
            let many = ["pick_any", "multiple", "multiSelect"].contains { o[$0] as? Bool == true }
            let options = (o["options"] as? [Any] ?? []).prefix(Jobs.maxOptions).compactMap { y -> JobQuestion.Option? in
                let p = y as? [String: Any] ?? ["label": y]
                let text = word(p, ["label", "text"])
                return text.isEmpty ? nil : .init(text: text, note: word(p, ["note", "description"]))
            }
            return JobQuestion(q: q, many: many, options: Array(options))
        }
    }
}
