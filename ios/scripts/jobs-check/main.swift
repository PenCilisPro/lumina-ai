// Reads test/jobs.json with the iPhone apps' Core/Jobs.swift: the same replies
// have to give the same questions, text and ticks as on the website
// (test/jobs.test.js). On any Mac:
//   swiftc ios/Lumina/Core/Jobs.swift ios/scripts/jobs-check/main.swift -o /tmp/jobs-check && /tmp/jobs-check test/jobs.json
import Foundation

var bad = 0
func check(_ name: String, _ ok: Bool, _ got: Any = "") {
    if !ok { bad += 1 }
    print((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
}

struct Examples: Decodable {
    struct Read: Decodable {
        var name: String, raw: String, text: String, plain: String
        var live: Bool?, broken: Bool?, asking: Bool
        var ask: [JobQuestion]?
        var steps: [[String]]?
    }
    struct Before: Decodable { var raw: String?, broken: Bool?, steps: [JobStep]? }
    struct Earlier: Decodable { var steps: [[String]], before: [Before], result: [[String]] }
    struct Answers: Decodable { var raw: String, picks: [[String]], result: String }
    var read: [Read], earlier: [Earlier], answers: [Answers]
}
func pairs(_ s: [JobStep]?) -> [[String]]? { s?.map { [$0.title, $0.state.rawValue] } }
func steps(_ p: [[String]]) -> [JobStep] { p.map { JobStep(title: $0[0], state: .init(rawValue: $0[1])!) } }

let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let all = try JSONDecoder().decode(Examples.self, from: data)
for x in all.read {
    let r = Jobs.read(x.raw, live: x.live ?? false, broken: x.broken ?? false)
    check("reads: " + x.name, r.text == x.text && r.ask == x.ask && r.asking == x.asking && pairs(r.steps) == x.steps && Jobs.plain(x.raw) == x.plain, r)
}
for x in all.earlier {
    let got = Jobs.withEarlier(steps(x.steps), x.before.compactMap { $0.steps ?? Jobs.read($0.raw ?? "", broken: $0.broken ?? false).steps })
    check("keep going keeps the ticks before it", pairs(got) == x.result, got)
}
for x in all.answers {
    let list = Jobs.read(x.raw).ask ?? []
    check("answers go back as a message", Jobs.answers(list, x.picks) == x.result, Jobs.answers(list, x.picks))
    check("the questions survive being written again", Jobs.read(Jobs.write("Hi.", list)).ask == list)
}

// Nothing of a block ever shows while it arrives.
for name in ["questions", "finished"] {
    let raw = all.read.first { $0.name == name }!.raw
    var ticks = 0, shown: [String] = []
    for n in 1...raw.count {
        let r = Jobs.read(String(raw.prefix(n)), live: true)
        if r.text.contains("`") || r.text.contains("[[") || r.text.contains("Q:") || r.text.contains("\n- ") { shown.append(String(raw.prefix(n).suffix(20))) }
        let now = (r.steps?.count ?? 0) - Jobs.left(r.steps).count
        if now < ticks { shown.append("a tick went away") }
        ticks = now
    }
    check("nothing of it shows while it arrives: " + name, shown.isEmpty, shown.prefix(3))
}

// A file the app made counts as the work of its step, without any words.
let made = "```steps\n- Write the plan\n- Make the PDF\n```\n\n[[step 1]]\nTwo easy days with one long walk each.\n\n[[step 2]]\n\n"
check("a made file is work", pairs(Jobs.read(made, worked: [made.count]).steps)?.map { $0[1] } == ["done", "done"])
check("no file, no tick", pairs(Jobs.read(made).steps)?.map { $0[1] } == ["done", "todo"])

// Lumina Code: a tick needs something that ran and worked.
func three(_ a: String, _ b: String, _ c: String) -> [[String: Any]] { zip(["Look", "Fix", "Test"], [a, b, c]).map { ["title": $0, "status": $1] } }
var l = JobList()
check("one step isn't a list", l.set([["title": "only one"]]).hasPrefix("Error"))
_ = l.set(three("now", "todo", "todo"))
check("nothing ran: not ticked", l.set(three("done", "now", "todo")).contains("Not ticked: Look"))
l.ran(true)
_ = l.set(three("done", "now", "todo"))
check("it ran: ticked", pairs(l.items) == [["Look", "done"], ["Fix", "now"], ["Test", "todo"]], l.items)
l.ran(true)
_ = l.set(three("todo", "done", "now"))
l.ran(false)
check("a failed call doesn't count", l.set(three("done", "done", "done")).contains("except a call that failed"))
l.end(true)
check("what failed stays open", pairs(l.items) == [["Look", "done"], ["Fix", "done"], ["Test", "todo"]], l.items)
check("keep going says what is left", JobsLeft(l.items)?.left == [3] && JobsLeft(l.items)?.words == "Keep going: Test")
let asked = JobTools.questions(["questions": [["question": "Which look?", "pick_any": true, "options": [["label": "Dark", "note": "black"], "Light"]] as [String: Any], "How many?"]])
check("an ask_user call is read", asked == [JobQuestion(q: "Which look?", many: true, options: [.init(text: "Dark", note: "black"), .init(text: "Light")]), JobQuestion(q: "How many?")], asked)

print(bad == 0 ? "JOBS PASS" : "JOBS FAIL")
exit(bad == 0 ? 0 : 1)
