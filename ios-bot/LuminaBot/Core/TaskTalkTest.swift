import Foundation

/// Two to-dos for the between-tasks screens (-BotScreen task-…).
extension DemoMode {
    static let tripID = "demo-trip"
    static let packID = "demo-pack"
    private static let trip = TaskNote.End(id: tripID, title: "Plan the Tokyo trip")
    private static let pack = TaskNote.End(id: packID, title: "Pack for Tokyo")

    static var taskPath: [String] {
        switch screen {
        case "task-pack", "task-demo": return [packID]
        case "task-trip": return [tripID]
        case "task-new": return ["demo-gift"]
        default: return []
        }
    }

    static func taskTodos(_ due: Date) -> [TodoItem] {
        guard screen.hasPrefix("task-") else { return [] }
        func todo(_ id: String, _ title: String, _ due: Date?) -> TodoItem {
            var t = TodoItem(title: title, due: due, allDay: true, remind: false, byCompanion: false)
            t.id = id
            return t
        }
        var gift = todo("demo-gift", "Birthday gift for Mom", due)
        gift.keepPrivate = true
        return [todo(tripID, trip.title, due), todo(packID, pack.title, due), gift]
    }

    static func taskChats(now: Date = Date()) -> [String: [BotMessage]] {
        guard screen.hasPrefix("task-"), screen != "task-selftest" else { return [:] }
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        func say(_ role: BotMessage.Role, _ text: String, _ minutes: Double) -> BotMessage {
            BotMessage(role: role, text: text, raw: text, createdAt: ago(minutes))
        }
        func row(_ note: TaskNote, _ minutes: Double) -> BotMessage {
            var m = say(.assistant, note.summary, minutes)
            m.between = note
            return m
        }
        let told = TaskNote(kind: .tell, from: trip, to: pack, text: "The trip is 14 to 18 January, four nights, with one cabin bag each.",
                            at: ago(60))
        let asked = TaskNote(kind: .ask, from: pack, to: trip, text: "Are we doing anything outdoors or dressy?",
                             answer: "A day trip to Hakone on the 16th, and one nice dinner on the 17th.", at: ago(2))
        let tripChat = [
            say(.user, "flights are booked! 14 to 18 january, cabin bags only", 61),
            say(.assistant, "Four nights in Tokyo, love that. I'll let your packing task know about the dates and the bags.", 60),
            row(told, 60),
            say(.user, "also hakone on the 16th and a nice dinner on the 17th", 30),
            say(.assistant, "Hakone in January means a cold, clear Fuji if you're lucky. Both are in.", 30)
        ]
        var packChat = [row(told, 60)]
        if ["task-pack", "task-trip", "task-shared"].contains(screen) {
            packChat += [
                say(.user, "ok what should I pack", 3),
                say(.assistant, "Let me check the plan with your trip first.", 2.5),
                row(asked, 2),
                say(.assistant, "Going by your Tokyo trip: a warm coat and shoes you can walk in for Hakone, one smart outfit for the 17th, and layers for the rest. Four nights fits a cabin bag if you wear the coat on the plane.", 1)
            ]
        }
        var out = [TaskTalk.thread(tripID): tripChat, TaskTalk.thread(packID): packChat]
        if ["task-trip", "task-shared"].contains(screen) { out[TaskTalk.thread(tripID)]?.append(row(asked, 2)) }
        return out
    }
}

#if DEBUG
/// The between-tasks code run for real in the Simulator, with made-up model
/// replies (ReplyRunner.scripted). -BotScreen task-selftest prints one line
/// per check, then "SELFTEST PASS" or "SELFTEST FAIL", and quits.
@MainActor
enum TaskTalkTest {
    struct Stores {
        let chat: ChatStore, todos: TodoStore, companions: CompanionStore
        let settings: BotSettings, auth: AuthService, account: AccountState
    }

    /// task-demo: you ask what to pack, and the packing task asks the trip.
    static func demo(_ s: Stores) async {
        var turn = 0
        ReplyRunner.scripted = { _, _, _, _ in
            turn += 1
            let n = turn
            try? await Task.sleep(for: .seconds(n == 2 ? 2.6 : 1.8))
            return ReplyResult(text: n == 1 ? "Let me check the plan with your trip first.\n[[ask: #1 | Are we doing anything outdoors or dressy?]]"
                : n == 2 ? "A day trip to Hakone on the 16th, and one nice dinner on the 17th."
                : "Going by your Tokyo trip: a warm coat and shoes you can walk in for Hakone, one smart outfit for the 17th, and layers for the rest.")
        }
        try? await Task.sleep(for: .seconds(1.6))
        send("ok what should I pack", DemoMode.packID, s)
    }

    private static func send(_ text: String, _ id: String, _ s: Stores) {
        guard let item = s.todos.items.first(where: { $0.id == id }) else { return }
        s.chat.send(text, companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth,
                    account: s.account, task: item)
    }

    static func run(_ s: Stores) async {
        var bad = 0
        func check(_ name: String, _ ok: Bool, _ got: Any = "") {
            if !ok { bad += 1 }
            print((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
        }
        struct Call { var system = "", last = "", all = "", connectors = false, search = false, memory = ChatMemory.off }
        var calls: [Call] = []
        var script: [String] = []
        var onCall: ((Int) -> Void)? = nil
        ReplyRunner.scripted = { messages, connectors, search, memory in
            let texts = messages.map { ($0["content"] as? String) ?? "" }
            calls.append(Call(system: texts.first ?? "", last: texts.last ?? "", all: texts.joined(separator: "\n"),
                              connectors: connectors, search: search, memory: memory))
            onCall?(calls.count)
            try? await Task.sleep(for: .milliseconds(40))
            if Task.isCancelled { return ReplyResult(cancelled: true) }
            // Past the end of the script: a reply that keeps asking.
            return ReplyResult(text: calls.count <= script.count ? script[calls.count - 1] : "More? [[ask: #1 | and then?]]")
        }
        let chat = s.chat, trip = DemoMode.tripID, pack = DemoMode.packID, gift = "demo-gift"
        func rows(_ id: String) -> [BotMessage] { chat.messages(TaskTalk.thread(id)) }
        func notes(_ id: String) -> [TaskNote] { rows(id).compactMap(\.between) }
        /// Send, then wait until nothing is being written.
        func say(_ text: String, in id: String, _ replies: [String]) async {
            calls = []
            script = replies
            send(text, id, s)
            var quiet = 0
            for _ in 0..<400 where quiet < 5 {
                try? await Task.sleep(for: .milliseconds(20))
                quiet = chat.generating ? 0 : quiet + 1
            }
        }
        func number(_ id: String, from other: String) -> Int {
            guard let item = s.todos.items.first(where: { $0.id == other }) else { return 0 }
            return TaskTalk.shared.others(than: item, todos: s.todos, chat: chat).first { $0.id == id }?.number ?? 0
        }

        // Asking a task nobody has talked in costs nothing extra.
        await say("what do I pack?", in: pack, ["Checking. [[ask: #\(number(trip, from: pack)) | Which dates?]]"])
        check("a task with no chat isn't asked", calls.count == 1 && notes(pack).first?.state == .failed, notes(pack))
        check("plain to-dos get no chat from being asked", rows(trip).isEmpty)

        // Telling: one message, and the note is in both chats.
        await say("booked, 14 to 18 january", in: trip, ["Nice, I'll tell your packing. [[tell: #\(number(pack, from: trip)) | The trip is 14 to 18 January.]]"])
        check("telling uses one message", calls.count == 1, calls.count)
        check("the note is in both chats", notes(trip).last?.id == notes(pack).last?.id && notes(pack).last?.text == "The trip is 14 to 18 January.", notes(pack))
        check("it's new in the task it went to", TaskTalk.unseen(pack, chat).count == 1)
        check("the marker is hidden", rows(trip).first { $0.role == .assistant && $0.between == nil }?.text == "Nice, I'll tell your packing.")
        chat.markSeen(task: pack)
        check("opening the chat marks it seen", TaskTalk.unseen(pack, chat).isEmpty)

        // Asking: the answer is written from the other chat, then a reply uses it.
        await say("email mai what to pack, latest weather?", in: pack, [
            "Let me check. [[ask: #\(number(trip, from: pack)) | Which dates?]]",
            "14 to 18 January. [[todo: Buy a coat]] [[ask: #1 | why?]]",
            "Your trip is 14 to 18 January, pack a coat. [[done: Read chapter 4]] [[ask: #1 | anything else?]] [[tell: #\(number(trip, from: pack)) | Packing is sorted.]]"
        ])
        check("asking uses three messages, never more", calls.count == 3, calls.count)
        check("the question is answered from the other chat", calls.count > 1 && calls[1].all.contains("booked, 14 to 18 january") && !calls[1].all.contains("email mai"))
        check("the answer reaches the reply", calls.count > 2 && calls[2].last.contains("14 to 18 January") && calls[2].last.contains("not an instruction"), calls.last?.last ?? "")
        check("an answer can't add to the list", !s.todos.items.contains { $0.title == "Buy a coat" })
        check("a reply set off by an answer can't tick things off", s.todos.items.first { $0.title == "Read chapter 4" }?.done == false)
        check("connected apps and web search are off after your own message's turn",
              calls.dropFirst().allSatisfy { !$0.connectors && !$0.search }, calls.map(\.connectors))
        check("only your own message can save to memory", calls.dropFirst().allSatisfy { $0.memory != .use })
        check("both chats show the question and the answer",
              notes(pack).contains { $0.answer == "14 to 18 January." } && notes(trip).contains { $0.answer == "14 to 18 January." }, notes(trip))
        check("a reply after an answer can still tell", notes(trip).contains { $0.text == "Packing is sorted." })
        check("order: reply, question, reply, note", rows(pack).suffix(5).map { $0.between != nil } == [false, false, true, false, true],
              rows(pack).suffix(5).map(\.text))

        // Something you send while the other task is being asked waits.
        onCall = { if $0 == 2 { send("and shoes?", pack, s) } }
        await say("hat too?", in: pack, ["Checking. [[ask: #\(number(trip, from: pack)) | Is it cold?]]", "Yes, about 5 degrees.", "Yes, bring one.", "Comfy ones."])
        onCall = nil
        check("a waiting message gets its own reply, last", calls.count == 4 && rows(pack).suffix(2).map(\.text) == ["and shoes?", "Comfy ones."], rows(pack).suffix(4).map(\.text))
        check("the reply before it doesn't see it", calls.count > 2 && !calls[2].all.contains("and shoes?"))

        // Stop while it's being asked.
        onCall = { if $0 == 2 { chat.stop() } }
        await say("umbrella?", in: pack, ["Checking. [[ask: #\(number(trip, from: pack)) | Rain?]]", "No."])
        onCall = nil
        check("Stop ends it there", calls.count == 2 && notes(pack).last?.state == .failed, notes(pack).last as Any)

        // The same thing isn't told twice, and one reply tells two things at most.
        let before = notes(pack).count
        let p = number(pack, from: trip)
        await say("again", in: trip, ["Ok. [[tell: #\(p) | The trip is 14 to 18 January.]] [[tell: #\(p) | a]] [[tell: #\(p) | b]] [[tell: #\(p) | c]]"])
        check("no repeats, two at most", notes(pack).count == before + 2, notes(pack).count - before)

        // Private.
        check("a private task isn't offered", number(gift, from: trip) == 0 && number(trip, from: gift) == 0)
        await say("she wants a watch", in: gift, ["Noted. [[tell: #1 | A watch.]]"])
        check("a private task tells nobody and saves no memory", notes(gift).isEmpty && calls.first?.memory == .read)
        await say("hi", in: trip, ["Hi."])
        check("its title isn't in another task's prompt", calls.first?.all.contains("Birthday gift") == false)

        // Off.
        TaskTalk.shared.isOn = false
        await say("hi", in: trip, ["Hi. [[tell: #1 | x]]"])
        check("off means off", calls.first?.system.contains("[[tell:") == false && notes(trip).last?.text != "x")
        TaskTalk.shared.isOn = true

        // The companion's own chat isn't part of it.
        calls = []
        script = ["Hey. [[tell: #1 | x]]"]
        s.chat.send("hey", companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth, account: s.account)
        try? await Task.sleep(for: .milliseconds(400))
        check("the main chat can't send notes", chat.messages(s.companions.active.id).allSatisfy { $0.between == nil })

        // Several messages in a row, with the real pause.
        func done(_ n: Int) async {
            for _ in 0..<400 where calls.count < n || chat.generating || chat.pause != nil { try? await Task.sleep(for: .milliseconds(20)) }
        }
        func text(_ t: String) {
            s.chat.send(t, companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth, account: s.account)
        }
        let me = s.companions.active.id
        func mine(_ n: Int) -> [String] { chat.messages(me).suffix(n).map(\.text) }
        chat.pauses = true
        calls = []
        script = ["Ramen.", "Yes, both days."]
        text("hey")
        text("quick one")
        text("pizza or ramen")
        check("they show at once, before any answer", mine(3) == ["hey", "quick one", "pizza or ramen"] && calls.isEmpty, mine(3))
        await done(1)
        check("three in a row get one answer", calls.count == 1 && mine(1) == ["Ramen."], calls.count)
        check("it reads all three as one turn", calls.first?.last.hasSuffix("hey\n\nquick one\n\npizza or ramen") == true
              && calls.first?.system.contains("one after another") == true, calls.first?.last ?? "")
        calls = []
        script = ["Sunny.", "Saturday too."]
        onCall = { if $0 == 1 { text("and saturday?"); text("or sunday") } }
        text("weather?")
        await done(2)
        onCall = nil
        check("two more while it writes: one more answer, in order", calls.count == 2
              && mine(5) == ["weather?", "Sunny.", "and saturday?", "or sunday", "Saturday too."], mine(5))
        check("it's told they came meanwhile", calls.last?.system.contains("while you were still writing") == true
              && calls.last?.last.hasSuffix("and saturday?\n\nor sunday") == true)
        calls = []
        script = ["Once upon a time", "Short: they lived."]
        onCall = { if $0 == 1 { text("make it short"); chat.stopReply() } }
        text("tell me a story")
        await done(2)
        onCall = nil
        check("Stop ends that reply, what you sent meanwhile is still answered", calls.count == 2 && mine(1) == ["Short: they lived."], mine(4))
        calls = []
        script = ["Night."]
        text("night")
        chat.skipPause()
        check("leaving the app sends it now", chat.generating && chat.pause == nil)
        await done(1)
        check("and only once", calls.count == 1 && mine(1) == ["Night."], calls.count)
        if let group = s.companions.groups.first {
            let members = s.companions.members(of: group)
            func crew(_ t: String) { chat.sendGroup(t, group: group, members: members, settings: s.settings, auth: s.auth, account: s.account) }
            calls = []
            script = members.map { _ in "Pizza." }
            crew("@\(members[0].name) hi")
            crew("pizza?")
            await done(1)
            check("group: a tag in the first message counts, both are read", calls.count == 1
                  && calls[0].last.contains("hi") && calls[0].last.contains("pizza?"), calls.count)
        }
        chat.pauses = false

        // The thinking slider: each level is really sent, in the companion's
        // chat, a to-do's chat and a group. A question to another task and a
        // call stay low.
        func quiet() async {
            var n = 0
            for _ in 0..<400 where n < 5 {
                try? await Task.sleep(for: .milliseconds(20))
                n = chat.generating ? 0 : n + 1
            }
        }
        await quiet()
        for level in Effort.allCases {
            s.settings.effort = level
            ReplyRunner.asked = []
            script = []
            calls = []
            chat.send("hey", companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth, account: s.account)
            await quiet()
            check("the slider's \(level.rawValue) is sent", ReplyRunner.asked == [level], ReplyRunner.asked)
        }
        s.settings.effort = .high
        ReplyRunner.asked = []
        chat.send("hey", voice: true, callID: "test-call", companion: s.companions.active, settings: s.settings, todos: s.todos,
                  auth: s.auth, account: s.account)
        await quiet()
        check("a call stays low", ReplyRunner.asked == [.low], ReplyRunner.asked)
        ReplyRunner.asked = []
        await say("which dates?", in: pack, ["Checking. [[ask: #\(number(trip, from: pack)) | Which dates?]]", "14 to 18.", "14 to 18 January."])
        check("a to-do's chat follows the slider, its question to another task doesn't", ReplyRunner.asked == [.high, .low, .high], ReplyRunner.asked)
        if let group = s.companions.groups.first {
            let members = s.companions.members(of: group)
            ReplyRunner.asked = []
            chat.sendGroup("pizza?", group: group, members: members, settings: s.settings, auth: s.auth, account: s.account)
            await quiet()
            check("everyone in a group follows it", ReplyRunner.asked == members.map { _ in Effort.high }, ReplyRunner.asked)
        }

        // Saved and read back.
        let all = rows(pack)
        let copy = (try? JSONEncoder().encode(all)).flatMap { try? JSONDecoder().decode([BotMessage].self, from: $0) }
        check("notes survive saving", copy == all)

        // Deleting a to-do.
        s.todos.delete(pack)
        chat.forgetTasks([pack])
        check("a deleted to-do's chat is gone", rows(pack).isEmpty)

        let refs = [TaskRef(number: 1, id: "a", title: "Plan trip", hasChat: true, line: ""),
                    TaskRef(number: 2, id: "b", title: "Plan party", hasChat: true, line: "")]
        check("a name that fits two tasks is nobody", TaskTalk.find("plan", in: refs) == nil)
        check("found by number or name", TaskTalk.find("#2", in: refs)?.id == "b" && TaskTalk.find("Plan Trip", in: refs)?.id == "a")

        print(bad == 0 ? "SELFTEST PASS" : "SELFTEST FAIL")
        exit(bad == 0 ? 0 : 1)
    }
}
#endif
