import Foundation

/// Screenshot mode, for .github/workflows/ios-bot-screenshots.yml.
/// Debug builds only.
///
/// Launched with `-LuminaDemo YES`, the app skips sign-in with a stand-in
/// session, fills the stores with sample data held in memory (nothing is
/// written to disk, no notification is scheduled, nothing is sent), and
/// opens the screen named by `-BotScreen`: home, chat, tasks, companions,
/// settings, settings-bottom, settings-device, settings-memory, chat-memory, chat-waiting, device, message-actions, reply,
/// report, group, group-edit, attach, attach-ultra (Ultra Brain), group-thinking, chat-typing, call-menu, anim-focus, anim-plus and anim-companions (recordings), plugins,
/// skills, models, context, context-ring, context-mark, context-summary, context-working and context-run (the context window and /compact), call, call-quiet or call-loud (the loudness line), todo-edit, companion-edit, companion-shape, companion-look, companion-colour, looks-shapes, looks-faces, looks-small, settings-siri, live-activity, call-island
/// (a call left running behind the Settings app, to photograph the real compact island),
/// swipe-reply, group-callrow, group-transcript, group-history, group-mention, settings-sound, composer-mic, group-attach,
/// screen-task (Lumi working on the VM's screen), vm-screen (the live screen sheet), launch (Lumi waking up after the
/// launch screen, ios/scripts/launch.sh; that splash is off on every other
/// screen), checkin (the companion's daily check-in, texting first), settings-checkin, meet-lumi (the one-time hello from Lumi), search and search-jump (a result opened in its chat),
/// task-list, task-edit, task-shared, task-new, task-pack and task-trip (two to-dos whose chats told and asked each
/// other), task-demo (the same happening live, with made-up replies), task-selftest (Core/TaskTalkTest.swift, prints and quits),
/// files and files-thai (files the companion made), file-open, file-open-thai, file-open-csv-thai and file-open-html (one of
/// them opened), files-office, file-open-docx-thai, file-open-xlsx and file-open-pptx (the same for Word, Excel and PowerPoint),
/// file-writing, file-selftest (Core/FileTest.swift, prints and quits), work-ask, work-delete, work-done-thai and work-setup
/// (a job on a computer), work-selftest (Core/WorkTest.swift, prints and quits),
/// phone-ask, phone-contact, phone-text, phone-text-choose and phone-directions (contacts, texts and Maps, each also with
/// -thai), phone-live-contact, phone-live-card, phone-live-text and phone-live-directions (the same with iOS's own prompt,
/// contact card, Messages sheet and Maps), phone-selftest (Core/PhoneTest.swift, prints and quits),
/// jobs-ask, jobs-steps and jobs-left (questions before a job and the checklist, each also with -thai), jobs-selftest
/// (Core/JobsTest.swift, prints and quits),
/// message-actions-mine, edit-message, edit-demo, lock (the Face ID lock's cover), lock-live (the same with iOS's real
/// prompt), settings-lock, icon-live (changes the app icon for real), selftest (Core/SelfTest.swift, prints and quits) or signin. `-set.theme light` picks the theme.
enum DemoMode {
    static let isOn: Bool = {
        #if DEBUG
        return UserDefaults.standard.bool(forKey: "LuminaDemo")
        #else
        return false
        #endif
    }()

    static var screen: String { isOn ? (UserDefaults.standard.string(forKey: "BotScreen") ?? "home") : "" }

    /// Not a real token: every network call with it fails quietly.
    /// nil on the sign-in screen, so that screen shows.
    static var session: AuthSession? {
        if screen.hasPrefix("signin") { return nil }
        return AuthSession(accessToken: "demo", refreshToken: "demo", expiresAt: .distantFuture,
                           email: "alex@example.com", name: "Alex")
    }

    static func todos(now: Date = Date()) -> [TodoItem] {
        let cal = Calendar.current
        let today = cal.startOfDay(for: now)
        func at(_ dayOffset: Int, _ hour: Int, _ minute: Int = 0) -> Date {
            let d = cal.date(byAdding: .day, value: dayOffset, to: today) ?? today
            return cal.date(bySettingHour: hour, minute: minute, second: 0, of: d) ?? d
        }
        let list: [TodoItem] = [
            TodoItem(title: "Send the invoice to Mai", due: at(-1, 17), allDay: false, remind: true, byCompanion: false),
            TodoItem(title: "Call the dentist", due: at(0, 18), allDay: false, remind: true, byCompanion: true),
            TodoItem(title: "Gym, leg day", due: at(0, 0), allDay: true, remind: false, byCompanion: false),
            TodoItem(title: "Script for Friday's football video", due: at(2, 0), allDay: true, remind: false, byCompanion: true),
            TodoItem(title: "Renew the Vercel domain", due: at(5, 10), allDay: false, remind: true, byCompanion: false),
            TodoItem(title: "Read chapter 4", due: nil, allDay: false, remind: false, byCompanion: false),
            {
                var t = TodoItem(title: "Reply to the landlord", due: at(0, 9), allDay: false, remind: false, byCompanion: false)
                t.done = true
                t.doneAt = at(0, 9, 40)
                return t
            }()
        ]
        return list + taskTodos(at(1, 0))
    }

    /// A file waiting in the tray on the attach screen.
    static func attachments() -> [Attachment] {
        var a = Attachment(id: "demo-lease", kind: .pdf, name: "Lease renewal.pdf", thumb: "")
        a.pages = 3
        return [a]
    }

    /// The daily check-in the companion wrote, in screenshot mode.
    static let checkInText = "Did the football script get done? You wanted it out before Friday. Mai's invoice is still open from yesterday too."

    /// The replies in edit-demo: after changing a message, then after Try again.
    static let editedReplyText = "Dad it is. It's on Friday at noon, so Saturday's your backup. Does he need anything, or is this a surprise?"
    static let redoneText = "Got it, gift for dad on Friday at noon. A decent coffee grinder is a safe start if you need one."

    /// A few days of chat to search, on the search and search-jump screens.
    static func searchMessages(now: Date = Date()) -> [BotMessage] {
        func ago(_ hours: Double) -> Date { now.addingTimeInterval(-hours * 3600) }
        func me(_ t: String, _ h: Double) -> BotMessage { BotMessage(role: .user, text: t, raw: t, createdAt: ago(h)) }
        func lumi(_ t: String, _ h: Double) -> BotMessage { BotMessage(role: .assistant, text: t, raw: t, createdAt: ago(h)) }
        return [
            me("need to finish the football script before friday, it's about the 2005 Istanbul final", 74),
            lumi("Good pick, that comeback still sounds made up. Want me to hold you to it?", 74),
            me("yes pls", 73.9),
            lumi("Deal. Sleep on the hook and we'll sort it tomorrow.", 73.9),
            me("what should I eat, I have eggs and rice", 50),
            lumi("Fried rice. Day-old rice if you've got it, egg in first, soy at the end. Ten minutes.", 50),
            me("ok the script is half done", 28),
            lumi("Half a script beats a perfect idea. What's the last line so far?", 28),
            me("\"and nobody in the stadium sat down again\"", 27.9),
            lumi("Oh that's good. Don't touch it, end there.", 27.9),
            me("can you remind me to renew the domain", 20),
            lumi("It's on your list for Friday morning.", 20)
        ] + messages()
    }

    /// Yesterday's chat, then Lumi texting first this morning.
    static func checkInMessages(now: Date = Date()) -> [BotMessage] {
        let cal = Calendar.current
        let today = cal.startOfDay(for: now)
        func at(_ day: Int, _ h: Int, _ m: Int) -> Date {
            cal.date(bySettingHour: h, minute: m, second: 0, of: cal.date(byAdding: .day, value: day, to: today) ?? today) ?? today
        }
        let nine = at(0, 9, 0) < now ? at(0, 9, 0) : now.addingTimeInterval(-120)
        return [
            BotMessage(role: .user, text: "need to finish the football script before friday, it's about the 2005 Istanbul final",
                       raw: "", createdAt: at(-1, 21, 12)),
            BotMessage(role: .assistant, text: "Good pick, that comeback still sounds made up. Want me to hold you to it?",
                       raw: "", createdAt: at(-1, 21, 13)),
            BotMessage(role: .user, text: "yes pls", raw: "", createdAt: at(-1, 21, 14)),
            BotMessage(role: .assistant, text: "Deal. Sleep on the hook and we'll sort it tomorrow.",
                       raw: "", createdAt: at(-1, 21, 14)),
            BotMessage(role: .assistant, text: checkInText, raw: checkInText, createdAt: nine)
        ]
    }

    static func messages() -> [BotMessage] {
        let now = Date()
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        // chat-waiting: a message written without a connection.
        if screen == "chat-waiting" {
            var waiting = BotMessage(role: .user, text: "remind me to pack the charger tonight", raw: "", createdAt: ago(1), queued: true)
            waiting.replyId = "demo-waiting"
            return [
                BotMessage(role: .user, text: "flight's at 7 tomorrow", raw: "", createdAt: ago(12)),
                BotMessage(role: .assistant, text: "Early one. Bag by the door tonight and you'll thank yourself at 5.", raw: "", createdAt: ago(11)),
                waiting
            ]
        }
        // The context window: a long chat, and the same after /compact.
        if screen.hasPrefix("context") {
            var list: [BotMessage] = []
            for i in 0..<40 {
                let ask = "What should I do on day \(i + 1) in Chiang Mai? Coffee first, one easy hike, nothing before nine."
                let plan = String(repeating: "Start at the old town, walk slowly, stop for khao soi, then rest. ", count: 24)
                list.append(BotMessage(role: .user, text: ask, raw: ask, createdAt: ago(Double(200 - i * 4))))
                let last = i == 39 ? "Coffee at nine, Doi Suthep before noon, then a slow afternoon." : plan
                list.append(BotMessage(role: .assistant, text: last, raw: last, createdAt: ago(Double(199 - i * 4))))
            }
            guard ["context-mark", "context-summary"].contains(screen) else { return list }
            let summary = "**The trip:** Chiang Mai, coffee first, one easy hike a day, nothing before nine.\n\n- Day 40: Doi Suthep before noon.\n\n**Still open:** where to stay."
            var mark = BotMessage(role: .assistant, text: summary, raw: summary, createdAt: ago(1))
            mark.compact = true
            mark.was = 17_600
            mark.now = 45
            return list + [mark]
        }
        // chat-memory: something you said was saved to memory.
        if screen == "chat-memory" {
            return [
                BotMessage(role: .user, text: "Morning check-in", raw: "", createdAt: ago(42), checkIn: "morning"),
                BotMessage(role: .assistant,
                           text: "Morning Alex. Light one today, just the dentist call at 6. Fit in your 10 minutes of Japanese before lunch?",
                           raw: "", createdAt: ago(41)),
                BotMessage(role: .user, text: "yes! btw my N4 exam got moved to the 5th of July", raw: "", createdAt: ago(3)),
                BotMessage(role: .assistant,
                           text: "A bit earlier then, noted. That's about 28 weeks, plenty if the 10 minutes stay daily.",
                           raw: "", createdAt: ago(2), notes: [ChatStore.memoryNote])
            ]
        }
        return [
            BotMessage(role: .user, text: "Morning check-in", raw: "", createdAt: ago(42), checkIn: "morning"),
            BotMessage(role: .assistant,
                       text: "Morning. Light one today, just the dentist call at 6 and leg day. Mai's invoice slipped from yesterday though, I'd do that first.",
                       raw: "", createdAt: ago(41)),
            {
                var m = BotMessage(role: .user, text: "ugh ok. also remind me to buy a gift for mom before the weekend", raw: "", createdAt: ago(3))
                m.botReaction = "👍"
                m.botReactor = "lumi"
                return m
            }(),
            BotMessage(role: .assistant,
                       text: "Put it on Friday at noon, so Saturday's your backup. Want a few gift ideas?",
                       raw: "", createdAt: ago(2), notes: ["Added: Gift for mom · Fri 12:00"], reaction: "❤️")
        ] + (screen == "reply" ? [
            BotMessage(role: .user, text: "yes, she loves gardening", raw: "yes, she loves gardening", createdAt: ago(1),
                       replyTo: BotMessage.Quote(id: "demo", role: .assistant,
                                                 text: "Want a few gift ideas?")),
            BotMessage(role: .assistant,
                       text: "Good pruning shears or a herb starter kit then. Both are easy to grab before Friday.",
                       raw: "", createdAt: ago(0.5))
        ] : [])
    }

    /// A sample week for the Calendar, Reminders and alarm screens.
    static func device(now: Date = Date()) -> (events: [DeviceStore.Event], reminders: [DeviceStore.Reminder],
                                               alarms: [DeviceStore.AlarmEntry]) {
        let cal = Calendar.current
        let today = cal.startOfDay(for: now)
        func at(_ dayOffset: Int, _ hour: Int, _ minute: Int = 0) -> Date {
            let d = cal.date(byAdding: .day, value: dayOffset, to: today) ?? today
            return cal.date(bySettingHour: hour, minute: minute, second: 0, of: d) ?? d
        }
        let events = [
            DeviceStore.Event(title: "Team standup", start: at(1, 10), end: at(1, 10, 30), allDay: false, calendar: "Work"),
            DeviceStore.Event(title: "Lunch with Mai", start: at(1, 12, 30), end: at(1, 13, 30), allDay: false, calendar: "Home"),
            DeviceStore.Event(title: "Football, 5-a-side", start: at(2, 19), end: at(2, 20, 30), allDay: false, calendar: "Home")
        ]
        let reminders = [
            DeviceStore.Reminder(title: "Pick up dry cleaning", due: at(1, 18), allDay: false, list: "Reminders"),
            DeviceStore.Reminder(title: "Pay the electricity bill", due: at(3, 0), allDay: true, list: "Reminders")
        ]
        let alarms = [
            DeviceStore.AlarmEntry(id: "demo-alarm", label: "Gym", at: at(1, 6, 30), timer: false)
        ]
        return (events, reminders, alarms)
    }

    /// The chat on the `device` screen: the companion proposes an event, a
    /// reminder and an alarm, each waiting for Add.
    static func deviceMessages(now: Date = Date()) -> [BotMessage] {
        let cal = Calendar.current
        let today = cal.startOfDay(for: now)
        func at(_ dayOffset: Int, _ hour: Int, _ minute: Int = 0) -> Date {
            let d = cal.date(byAdding: .day, value: dayOffset, to: today) ?? today
            return cal.date(bySettingHour: hour, minute: minute, second: 0, of: d) ?? d
        }
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        var done = DeviceProposal(kind: .timer, title: "Pasta", seconds: 600)
        done.status = .added
        return [
            BotMessage(role: .user, text: "set a 10 min timer for the pasta", raw: "", createdAt: ago(30)),
            BotMessage(role: .assistant, text: "Here's your pasta timer.", raw: "", createdAt: ago(30), proposals: [done]),
            BotMessage(role: .user,
                       text: "book the dentist tomorrow at 4, remind me to bring my insurance card, and wake me at 6:30",
                       raw: "", createdAt: ago(2)),
            BotMessage(role: .assistant,
                       text: "Tomorrow at 4 is free, right after lunch with Mai. Tap Add on each one you want.",
                       raw: "", createdAt: ago(1), proposals: [
                        DeviceProposal(kind: .event, title: "Dentist", start: at(1, 16), end: at(1, 17)),
                        DeviceProposal(kind: .reminder, title: "Bring insurance card to the dentist", start: at(1, 15)),
                        DeviceProposal(kind: .alarm, title: "Wake up", start: at(1, 6, 30))
                       ])
        ]
    }

    /// The chat on the `activity` screen: a search, a command that ran and
    /// one that's running.
    static func activityMessages(now: Date = Date()) -> [BotMessage] {
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        var looked = ActivityStep(kind: .search, state: .done, subject: "vercel status today")
        looked.ms = 3000
        looked.links = [.init(title: "Vercel Status", url: "https://www.vercel-status.com")]
        var ping = DeviceProposal(kind: .vm, title: "curl -sI https://lumina-ai-sooty-nine.vercel.app | head -1")
        ping.status = .added
        ping.output = "HTTP/2 200"
        ping.ms = 46_000
        var speed = DeviceProposal(kind: .vm, title: "curl -so /dev/null -w '%{time_total}s' https://lumina-ai-sooty-nine.vercel.app")
        speed.status = .working
        speed.startedAt = now.addingTimeInterval(-12)
        var first = BotMessage(role: .assistant, text: "No incidents on Vercel's side. Tap Run and I'll check your site.",
                               raw: "", createdAt: ago(3), proposals: [ping])
        first.steps = [looked]
        return [
            BotMessage(role: .user, text: "is my website up? is vercel having problems", raw: "", createdAt: ago(4)),
            first,
            BotMessage(role: .user, text: "nice, how fast is it", raw: "", createdAt: ago(1)),
            BotMessage(role: .assistant, text: "Let me time it.", raw: "", createdAt: ago(0.5), proposals: [speed])
        ]
    }

    /// The chat on the `runs` screen: a shortcut that finished, and a VM
    /// command waiting for Run.
    static func runMessages(now: Date = Date()) -> [BotMessage] {
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        var playlist = DeviceProposal(kind: .shortcut, title: "Focus Playlist", input: "lo-fi")
        playlist.status = .added
        playlist.output = "Playing: Lo-fi Beats to Study To"
        var flights = DeviceProposal(kind: .screen, title: "Find the cheapest flight from Bangkok to Tokyo next Friday")
        flights.status = .working
        flights.output = "● screen: screenshot\n● screen: click 640,88\n● screen: type “google flights bangkok tokyo”\n● screen: key enter\n● screen: click 742,496"
        let screenTask: [BotMessage] = ["screen-task", "vm-screen"].contains(screen) ? [
            BotMessage(role: .user, text: "can you find me the cheapest flight bkk to tokyo next friday", raw: "", createdAt: ago(1)),
            BotMessage(role: .assistant, text: "Ooh, Tokyo! I'll look for flights, tap Start and you can watch me.",
                       raw: "", createdAt: ago(1), proposals: [flights])
        ] : []
        return [
            BotMessage(role: .user, text: "start my focus playlist, lo-fi", raw: "", createdAt: ago(20)),
            BotMessage(role: .assistant, text: "On it, tap Run and it'll start in Music.", raw: "", createdAt: ago(20),
                       proposals: [playlist]),
            BotMessage(role: .user, text: "is my website up? lumina-ai-sooty-nine.vercel.app", raw: "", createdAt: ago(2)),
            BotMessage(role: .assistant, text: "I'll check it. Tap Run and I'll tell you what it says.",
                       raw: "", createdAt: ago(1), proposals: [
                        DeviceProposal(kind: .vm, title: "curl -sI https://lumina-ai-sooty-nine.vercel.app | head -1")
                       ])
        ] + screenTask
    }

    /// The group chat on the `group` screens: Lumi, Nova and Volt answer
    /// one message in a single round.
    /// Screens that show a finished call in the group chat.
    /// Screenshot mode, theme-demo: the theme has already been switched once.
    static var themeDemoDone = false

    /// The chat after a call where Lumi added a to-do and proposed a reminder.
    static func callActionMessages(now: Date = Date()) -> [BotMessage] {
        let cal = Calendar.current
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        let six = cal.date(bySettingHour: 18, minute: 0, second: 0, of: now) ?? now
        let id = "demo-lumi-call"
        return [
            BotMessage(role: .user, text: "hey, can you add buy milk to my list and remind me to call mum at six",
                       raw: "", createdAt: ago(3), call: id),
            BotMessage(role: .assistant, text: "Done, milk's on your list. The reminder for mum is in the chat, tap Add after the call.",
                       raw: "", createdAt: ago(2.9), call: id),
            BotMessage(role: .assistant,
                       text: "From our call, when you said “hey, can you add buy milk to my list and remind me to call mum at six”. Tap Add and it goes on your phone:",
                       raw: "", createdAt: ago(2.9), notes: ["Added: Buy milk"],
                       proposals: [DeviceProposal(kind: .reminder, title: "Call mum", start: six)]),
        ]
    }

    /// Talking in the chat: what was said has the voice icon, under a
    /// message that was typed.
    static func talkMessages(now: Date = Date()) -> [BotMessage] {
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        func said(_ role: BotMessage.Role, _ text: String, _ minutes: Double, notes: [String]? = nil) -> BotMessage {
            var m = BotMessage(role: role, text: text, raw: text, createdAt: ago(minutes), notes: notes)
            m.voice = true
            return m
        }
        let lines: [BotMessage]
        switch screen {
        case "call-thai":
            lines = [said(.user, "วันนี้ควรทำอะไรก่อนดี", 1),
                     said(.assistant, "เริ่มจากใบแจ้งหนี้ของใหม่ก่อนเลย ค้างมาจากเมื่อวาน ใช้แค่สิบนาที", 0.9)]
        case "call-auto":
            lines = [said(.user, "พรุ่งนี้มี meeting กับ client กี่โมงนะ", 1),
                     said(.assistant, "สิบโมงเช้า เป็น video call กับ Mai นะ อย่าลืมเตรียม slides ไว้ด้วย", 0.9)]
        case "call-added":
            lines = [said(.user, "add buy milk to my list", 1),
                     said(.assistant, "Done, milk's on your list.", 0.9, notes: ["Added: Buy milk"])]
        default:
            lines = [said(.user, "What should I do first today?", 1),
                     said(.assistant, "Start with Mai's invoice. It slipped from yesterday and it's a ten minute job.", 0.9)]
        }
        let typed = BotMessage(role: .assistant, text: "Morning. Light one today, just the dentist call at 6.", raw: "",
                               createdAt: ago(30))
        return [typed] + lines
    }

    static var showsCall: Bool { ["group-callrow", "group-transcript", "group-history"].contains(screen) }

    /// The group call in the call screenshots: Thai first, then English
    /// once you ask for it, every line joined into sentences.
    static func callMessages(now: Date = Date()) -> [BotMessage] {
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        let id = "demo-call"
        return [
            BotMessage(role: .user, text: "ฮัลโหล", raw: "ฮัลโหล", createdAt: ago(14), call: id),
            BotMessage(role: .assistant, text: "สวัสดีจ้ะ วันนี้เป็นยังไงบ้าง", raw: "", createdAt: ago(13.9), speaker: "lumi", call: id),
            BotMessage(role: .assistant, text: "สวัสดี พร้อมลุยต่อไหม", raw: "", createdAt: ago(13.8), speaker: "volt", call: id),
            BotMessage(role: .user, text: "Speak English please", raw: "Speak English please", createdAt: ago(13), call: id),
            BotMessage(role: .assistant, text: "Sure, English from here on. How was your day?", raw: "", createdAt: ago(12.9), speaker: "lumi", call: id),
            BotMessage(role: .assistant, text: "Let's go. Ready to crush the rest of the evening?", raw: "", createdAt: ago(12.8), speaker: "volt", call: id),
            BotMessage(role: .user, text: "Tired. Talk tomorrow", raw: "Tired. Talk tomorrow", createdAt: ago(12), call: id),
            BotMessage(role: .assistant, text: "Fair enough. Sleep well, we'll pick it up tomorrow.", raw: "", createdAt: ago(11.9), speaker: "lumi", call: id),
        ]
    }

    static func calls(now: Date = Date()) -> [CallRecord] {
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        guard showsCall else { return [] }
        return [
            CallRecord(id: "demo-old-call", thread: "demo-group", title: "The crew",
                       startedAt: ago(60 * 26), endedAt: ago(60 * 26 - 5.5)),
            CallRecord(id: "demo-call", thread: "demo-group", title: "The crew",
                       startedAt: ago(14.2), endedAt: ago(11.7)),
        ]
    }

    static func groupMessages(now: Date = Date()) -> [BotMessage] {
        func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
        return (showsCall ? callMessages(now: now) : []) + [
            BotMessage(role: .user, text: "should I go to the gym tonight or rest? legs are dead from yesterday",
                       raw: "should I go to the gym tonight or rest? legs are dead from yesterday", createdAt: ago(4)),
            BotMessage(role: .assistant,
                       text: "If your legs are that sore, take tonight off and go for an easy walk instead. You'll train better tomorrow.",
                       raw: "", createdAt: ago(3.8), speaker: "lumi"),
            BotMessage(role: .assistant,
                       text: "Agree with Lumi. Or do upper body tonight so the habit doesn't break, legs get their rest anyway.",
                       raw: "", createdAt: ago(3.6), reaction: "👍", speaker: "nova"),
            BotMessage(role: .assistant,
                       text: "Upper body it is! 30 minutes, in and out, then pizza. I'm kidding about the pizza. Mostly.",
                       raw: "", createdAt: ago(3.4), speaker: "volt")
        ]
    }
}
