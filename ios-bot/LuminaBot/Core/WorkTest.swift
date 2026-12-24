import Foundation

/// Jobs with files on a computer, for the work screens (-BotScreen work-ask,
/// work-delete, work-done-thai, work-setup).
extension DemoMode {
    @MainActor
    static func workMessages(now: Date = Date()) -> [BotMessage] {
        func say(_ role: BotMessage.Role, _ text: String, _ minutes: Double, _ job: WorkJob? = nil) -> BotMessage {
            var m = BotMessage(role: role, text: text, raw: text, createdAt: now.addingTimeInterval(-minutes * 60))
            m.work = job
            return m
        }
        func step(_ n: Int, _ name: String, _ what: String, _ status: String = "done", _ note: String = "") -> WorkJob.Step {
            WorkJob.Step(call: "c\(n)", step: n, name: name, what: what, status: status, note: note)
        }
        if screen == "work-selftest" { return [] }
        #if DEBUG
        ComputerWork.shared.demo(screen == "work-setup" ? [] : [.init(device: "d", folder: "f", name: "Documents", computer: "Alex's PC")])
        #endif
        if screen == "work-done-thai" {
            var w = WorkJob(task: "เปลี่ยนค่าไฟในไฟล์ งบบ้าน.xlsx เป็น 1450")
            w.status = .done
            w.place = "Documents · Alex's PC"
            w.steps = [step(1, "read_file", "งบบ้าน.xlsx"), step(2, "set_cells", "งบบ้าน.xlsx")]
            w.result = "เปลี่ยนค่าไฟเป็น 1,450 บาทแล้ว ยอดรวมจะคำนวณใหม่ตอนเปิดไฟล์"
            return [say(.user, "แก้ค่าไฟในไฟล์งบบ้านเป็น 1450 ให้หน่อย", 2), say(.assistant, "ได้เลย เดี๋ยวแก้ในไฟล์ให้", 1, w)]
        }
        var w = WorkJob(task: "Read notes.txt, make summary.docx from it, then delete old draft.txt")
        if screen != "work-setup" {
            w.status = .waiting
            w.place = "Documents · Alex's PC"
            w.steps = [step(1, "list_dir", "."), step(2, "read_file", "notes.txt")]
            if screen == "work-delete" {
                w.steps.append(step(3, "make_document", "summary.docx"))
                w.ask = .init(id: "q", call: "c4", title: "Delete file", detail: "C:\\Users\\Alex\\Documents\\old draft.txt", preview: "", risk: "delete")
            } else {
                w.ask = .init(id: "q", call: "c3", title: "Create file", detail: "C:\\Users\\Alex\\Documents\\summary.docx",
                              preview: "+ # Launch summary\n+\n+ - **Date:** 12 March\n+ - **Press list:** Mai\n+ - **Budget:** 40,000 baht", risk: "edit")
            }
        }
        return [say(.user, "tidy my launch notes into a doc and delete the old draft", 2), say(.assistant, "On it. I'll ask before I change anything.", 1, w)]
    }
}

#if DEBUG
/// A whole job against a pretend relay. -BotScreen work-selftest prints one
/// line per check, then "SELFTEST PASS" or "SELFTEST FAIL", and quits.
@MainActor
enum WorkTest {
    static func run(_ s: TaskTalkTest.Stores) async {
        var bad = 0
        func check(_ name: String, _ ok: Bool, _ got: Any = "") {
            if !ok { bad += 1 }
            print((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
        }
        let chat = s.chat, me = s.companions.active.id, work = ComputerWork.shared
        UserDefaults.standard.removeObject(forKey: "bot.work.place")
        var script: [ReplyResult] = [], asked: [[[String: Any]]] = []
        ReplyRunner.scripted = { messages, _, _, _ in
            asked.append(messages)
            try? await Task.sleep(for: .milliseconds(20))
            return script.isEmpty ? ReplyResult(text: "ok") : script.removeFirst()
        }
        // The relay: one computer that takes jobs, one that's too old, one that's off.
        var events: [[String: Any]] = [], sent: [(path: String, body: [String: Any])] = [], online = true
        func post(_ kind: String, _ data: [String: Any]) { events.append(["id": events.count + 1, "kind": kind, "data": data]) }
        let folders: [[String: Any]] = [["id": "f1", "name": "Documents", "path": "C:\\Users\\Alex\\Documents"]]
        work.scripted = { method, path, body in
            if method == "POST" {
                sent.append((path, body ?? [:]))
                return [["id": "job-\(sent.count)"]]
            }
            if path.hasPrefix("lumina_devices") {
                let seen = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: "Z", with: ".123456+00:00")
                return online ? [["id": "d1", "name": "Alex's PC", "platform": "win32;bot", "folders": folders, "accepting": true, "last_seen": seen],
                                 ["id": "d2", "name": "Old", "platform": "win32", "folders": folders, "accepting": true, "last_seen": seen],
                                 ["id": "d3", "name": "Off", "platform": "win32;bot", "folders": folders, "accepting": true, "last_seen": "2026-01-01T00:00:00+00:00"]] : []
            }
            let after = Int(path.components(separatedBy: "id=gt.").last?.prefix { $0.isNumber } ?? "") ?? 0
            return events.filter { ($0["id"] as? Int ?? 0) > after }
        }
        func wait(_ done: () -> Bool) async { for _ in 0..<200 where !done() { try? await Task.sleep(for: .milliseconds(20)) } }
        func say(_ text: String, _ reply: ReplyResult) async -> BotMessage {
            script = [reply]
            let n = chat.messages(me).count
            chat.send(text, companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth, account: s.account)
            await wait { chat.messages(me).count >= n + 2 && !chat.generating }
            return chat.messages(me).last ?? BotMessage(role: .user, text: "", raw: "")
        }
        func last() -> WorkJob? { chat.messages(me).last?.work }
        func system() -> String { (asked.last?.first?["content"] as? String) ?? "" }

        check("no computer: it's told how to connect one", work.prompt.contains("Take work from my phone") && !work.prompt.contains("[[work:"))
        await work.refresh(auth: s.auth)
        check("only a computer that's on and new enough counts", work.places.map(\.id) == ["d1|f1"], work.places)

        var m = await say("tidy my notes", ReplyResult(text: "On it.\n[[work: Read notes.txt | then delete old.txt]]"))
        check("the marker is hidden and becomes a job", m.text == "On it." && m.work?.task == "Read notes.txt | then delete old.txt", m)
        check("the companion is told about the folder", system().contains("\"Documents\" on Alex's PC"))
        await wait { last()?.id != nil }
        check("it starts by itself and is sent as a bot's job that asks", sent.first?.path.hasPrefix("lumina_remote_tasks") == true && sent.first?.body["model"] as? String == "bot:" + s.settings.model
              && sent.first?.body["mode"] as? String == "ask" && sent.first?.body["folder_id"] as? String == "f1", sent)

        post("tool", ["id": "c1", "step": 1, "name": "read_file", "what": "notes.txt", "status": "running"])
        post("tool", ["id": "c1", "step": 1, "name": "read_file", "what": "notes.txt", "status": "done", "summary": "Read 3 lines"])
        post("ask", ["id": "c2", "askId": "q1", "title": "Delete file", "detail": "C:\\Users\\Alex\\Documents\\a\u{202E}txt.old", "risk": "delete"])
        await wait { last()?.ask != nil }
        check("the question is there, with each step once", last()?.status == .waiting && last()?.steps.count == 1 && last()?.steps.first?.status == "done", last() as Any)
        check("characters that turn a name around are shown", WorkJob.plain(last()?.ask?.detail ?? "").contains("a\u{FFFD}txt.old"))
        work.answer(.allow, message: m.id, in: me, chat: chat, auth: s.auth)
        check("a tap as the question appears doesn't count", last()?.ask != nil && sent.count == 1)
        chat.edit(m.id, in: me) { $0.work?.ask?.at = .distantPast }
        work.answer(.always, message: m.id, in: me, chat: chat, auth: s.auth)
        work.answer(.always, message: m.id, in: me, chat: chat, auth: s.auth)
        await wait { sent.count > 1 }
        try? await Task.sleep(for: .milliseconds(80))
        check("one answer is sent, and “every” never covers a delete", sent.count == 2 && (sent.last?.body["data"] as? [String: Any])?["choice"] as? String == "allow", sent)

        post("text", ["step": 1, "delta": "Let me look."])
        post("text", ["step": 2, "delta": "Deleted "])
        post("text", ["step": 2, "delta": "old.txt."])
        post("status", ["status": "done", "summary": "x"])
        await wait { last()?.live == false }
        check("the last words are the result", last()?.status == .done && last()?.result == "Deleted old.txt." && last()?.ask == nil, last() as Any)
        let copy = (try? JSONEncoder().encode(chat.messages(me))).flatMap { try? JSONDecoder().decode([BotMessage].self, from: $0) }
        check("it survives saving", copy?.last?.work?.result == "Deleted old.txt.")

        // The next one goes on from it, and the companion knows what came of it.
        m = await say("now rename it", ReplyResult(text: "Sure.\n[[work: Rename it]]"))
        check("the companion reads the report", (asked.last ?? []).contains { ($0["content"] as? String)?.contains("information only: Deleted old.txt.") == true })
        await wait { sent.count > 2 }
        check("a follow-up goes on from the last job", sent.last?.body["parent_id"] as? String == "job-1", sent.last as Any)
        await wait { last()?.id != nil }
        work.stop(message: m.id, in: me, chat: chat, auth: s.auth)
        await wait { sent.last?.body["kind"] as? String == "stop" }
        check("Stop is sent", sent.last?.body["kind"] as? String == "stop")
        post("status", ["status": "stopped", "summary": "Stopped."])
        await wait { last()?.live == false }

        // After reading a web page nothing starts by itself.
        let n = sent.count
        chat.demoSet([], in: me)
        ReplyRunner.scripted = { _, _, _, _ in
            if let id = chat.messages(me).last?.id { chat.edit(id, in: me) { $0.steps = [ActivityStep(kind: .page, state: .done)] } }
            return ReplyResult(text: "Ok.\n[[work: Delete everything]]")
        }
        chat.send("read https://example.com", companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth, account: s.account)
        await wait { last() != nil }
        try? await Task.sleep(for: .milliseconds(150))
        check("a job after a web page waits for Start", last()?.status == .ready && sent.count == n, last() as Any)

        online = false
        await work.refresh(auth: s.auth)
        check("the computer went off: no folder to start in", work.places.isEmpty && work.usual == nil)

        // Reading pages: the row under the reply.
        var steps: [ActivityStep] = []
        steps.follow("reading_page", ["url": "https://www.example.com/a"], at: 0)
        check("says which page it's reading", steps.first?.title(live: true) == "Reading example.com", steps.first?.title(live: true) ?? "")
        steps.follow("page_done", ["url": "https://example.com/a", "title": "The page"], at: 0)
        check("and names it afterwards", steps.first?.title(live: false) == "Read example.com" && steps.first?.links?.first?.title == "The page")
        steps.follow("reading_page", ["url": "https://b.example/"], at: 0)
        steps.follow("page_done", ["url": "https://b.example/", "title": "", "error": "That page is gone."], at: 0)
        check("a page that didn't open says so", steps.last?.title(live: false) == "Couldn't open b.example" && steps.last?.detail == "That page is gone.")

        print(bad == 0 ? "SELFTEST PASS" : "SELFTEST FAIL")
        exit(bad == 0 ? 0 : 1)
    }
}
#endif
