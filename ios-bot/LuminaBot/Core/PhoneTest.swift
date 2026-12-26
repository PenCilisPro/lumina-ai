import Foundation

/// Contacts, texts and directions, for the phone-… screens (-BotScreen
/// phone-ask, phone-contact, phone-text, phone-text-choose, phone-directions,
/// each also with -thai, and the phone-live-… ones). The numbers are made up.
extension DemoMode {
    static let people: [PhoneBook.Person] = [
        .init(id: "p1", name: "Mai Suwan", phones: [.init(label: "mobile", value: "(212) 555-0134", mobile: true)]),
        .init(id: "p2", name: "Mai Tanaka", company: "Northwind", phones: [.init(label: "work", value: "(212) 555-0178")],
              emails: [.init(label: "work", value: "mai.tanaka@example.com")]),
        .init(id: "p3", name: "Sam Okafor", nickname: "Sammy",
              phones: [.init(label: "home", value: "(212) 555-0111"), .init(label: "mobile", value: "(212) 555-0112", mobile: true)]),
        .init(id: "p4", name: "Maisie Holt", phones: [.init(label: "mobile", value: "(212) 555-0190", mobile: true)]),
        .init(id: "p5", name: "José Álvarez", emails: [.init(label: "home", value: "jose@example.com")]),
        .init(id: "p6", name: "พี่ใหม่", phones: [.init(label: "มือถือ", value: "(212) 555-0155", mobile: true)]),
        .init(id: "p7", name: "แม่", phones: [.init(label: "มือถือ", value: "(212) 555-0101", mobile: true)]),
        .init(id: "p8", name: "ฟ้า บัญชี", phones: [.init(label: "มือถือ", value: "(212) 555-0162", mobile: true)])
    ]

    static func phoneMessages(now: Date = Date()) -> [BotMessage] {
        let thai = screen.hasSuffix("-thai")
        func say(_ role: BotMessage.Role, _ text: String, _ minutes: Double, _ p: DeviceProposal? = nil) -> BotMessage {
            BotMessage(role: role, text: text, raw: text, createdAt: now.addingTimeInterval(-minutes * 60), proposals: p.map { [$0] })
        }
        var p: DeviceProposal, ask: String, answer: String
        if screen.contains("text") {
            let live = screen.contains("live")
            let who = live ? "Kate Bell" : screen.contains("choose") ? (thai ? "ใหม่" : "Mai") : (thai ? "แม่" : "Sam")
            ask = thai ? "บอก\(who)ว่าจะถึงช้าสิบนาที" : "text \(who) I'm running 10 min late"
            answer = thai ? "เขียนไว้ให้แล้ว เปิดดูแล้วกดส่งได้เลย" : "Written. Have a look and press Send."
            p = DeviceProposal(kind: .text, title: who, input: thai ? "ใกล้ถึงแล้วนะ ช้าประมาณสิบนาที รถติดนิดหน่อย" : "Hey, running about 10 minutes late. Order without me if you're hungry!")
        } else if screen.contains("directions") {
            ask = thai ? "ไปสยามพารากอนยังไงดี ไม่อยากขับรถ" : "how do I get to Siam Paragon? not driving"
            answer = thai ? "รถไฟฟ้าลงสถานีสยาม ออกมาก็ถึงเลย เปิดแผนที่ดูเส้นทางได้" : "The BTS stops right outside, at Siam. Here's the way from where you are."
            p = DeviceProposal(kind: .directions, title: thai ? "สยามพารากอน กรุงเทพ" : "Siam Paragon, Bangkok", input: "transit")
        } else {
            let live = screen.contains("live")
            ask = thai ? "ขอเบอร์พี่ใหม่หน่อย" : live ? "what's Kate's number?" : "what's Mai's number?"
            answer = thai ? "กดค้นหาแล้วเบอร์จะขึ้นตรงนี้" : "Tap Find and it'll show up right here."
            p = DeviceProposal(kind: .contact, title: thai ? "พี่ใหม่" : live ? "Kate" : "Mai")
            if screen.hasPrefix("phone-contact") { p.status = .added }
        }
        return [say(.user, ask, 1), say(.assistant, answer, 0.9, p)]
    }
}

#if DEBUG
/// The three phone tools, with made-up replies and sample contacts.
/// -BotScreen phone-selftest prints one line per check, then "SELFTEST PASS"
/// or "SELFTEST FAIL", and quits. The last checks read the Simulator's own
/// Contacts, which ios-bot/scripts/screenshots.sh allows first.
@MainActor
enum PhoneTest {
    /// phone-live-…: a tap on the card's button, with the real thing behind it.
    static func live(_ s: TaskTalkTest.Stores) async {
        guard !DemoMode.screen.contains("text") else { return }   // TextStart does it
        let me = s.companions.active.id
        try? await Task.sleep(for: .seconds(1.5))
        guard let m = s.chat.messages(me).last, let p = m.proposals?.first else { return }
        s.chat.resolve(p.id, message: m.id, companion: me, accept: true)
    }

    static func run(_ s: TaskTalkTest.Stores) async {
        var bad = 0
        func check(_ name: String, _ ok: Bool, _ got: Any = "") {
            if !ok { bad += 1 }
            print((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
        }
        let chat = s.chat, me = s.companions.active.id
        var reply = "", sent = ""
        ReplyRunner.scripted = { messages, _, _, _ in
            if let d = try? JSONSerialization.data(withJSONObject: messages, options: [.withoutEscapingSlashes]) { sent = String(decoding: d, as: UTF8.self) }
            try? await Task.sleep(for: .milliseconds(20))
            return ReplyResult(text: reply)
        }
        func wait(_ done: () -> Bool) async { for _ in 0..<200 where !done() { try? await Task.sleep(for: .milliseconds(20)) } }
        func say(_ text: String, _ answer: String) async -> BotMessage {
            reply = answer
            let n = chat.messages(me).count
            chat.send(text, companion: s.companions.active, settings: s.settings, todos: s.todos, auth: s.auth, account: s.account)
            await wait { chat.messages(me).count >= n + 2 && !chat.generating }
            return chat.messages(me).last ?? BotMessage(role: .user, text: "", raw: "")
        }
        func answer(_ m: BotMessage, _ yes: Bool) async -> DeviceProposal? {
            guard let p = m.proposals?.first else { return nil }
            func now() -> DeviceProposal? { chat.messages(me).first { $0.id == m.id }?.proposals?.first }
            chat.resolve(p.id, message: m.id, companion: me, accept: yes)
            await wait { ![.pending, .working].contains(now()?.status ?? .pending) }
            return now()
        }
        /// Anything in the sample contacts the person didn't type themselves.
        /// More than "555", which an id or a date holds by chance now and then.
        func leaks(_ text: String) -> [String] { ["555-0", "2125550", "Suwan", "Tanaka", "Northwind", "Okafor", "Maisie", "mai.tanaka"].filter { text.contains($0) } }

        chat.demoSet([], in: me)
        var m = await say("what's Mai's number", "Tap Find.\n[[contact: Mai]]")
        check("the marker is hidden and becomes a card", m.text == "Tap Find." && m.proposals?.map(\.kind) == [.contact] && m.proposals?.first?.title == "Mai", m)
        check("nothing happens before the tap", m.proposals?.first?.status == .pending)
        check("the companion is told how", sent.contains("[[contact: name]]") && sent.contains("[[text: who") && sent.contains("[[directions: place"))
        let found = await answer(m, true)
        check("Find shows who was found", found?.status == .added, found as Any)
        let people = await PhoneBook.find("Mai")
        check("both Mais, and not Maisie", people?.people.map(\.id) == ["p1", "p2"] && people?.sure == true, people as Any)

        m = await say("thanks, text her I'm late", "Here.\n[[text: Mai | Running late | sorry!]]")
        check("the server hears that it was tapped, and nothing that was found", sent.contains("They ran the contact search") && leaks(sent).isEmpty, leaks(sent))
        let saved = (try? JSONEncoder().encode(chat.messages(me))).map { String(decoding: $0, as: UTF8.self) } ?? "555-0"
        check("nothing that was found is saved in the chat", leaks(saved).isEmpty, leaks(saved))
        check("the whole message is on the card", m.proposals?.first?.input == "Running late | sorry!" && m.proposals?.first?.title == "Mai", m)
        let text = await answer(m, true)
        check("a text you sent is marked sent", text?.status == .added)

        m = await say("how do I get to Siam Paragon", "This way.\n[[directions: Siam Paragon, Bangkok | transit]]")
        check("directions with how to travel", m.proposals?.first?.kind == .directions && m.proposals?.first?.input == "transit", m)
        check("the server hears the text was sent, without the number", sent.contains("They sent the text to Mai themselves") && leaks(sent).isEmpty, leaks(sent))
        let skipped = await answer(m, false)
        check("Not now leaves it", skipped?.status == .declined)
        _ = await say("ok", "Sure.")
        check("and the companion knows", sent.contains("They skipped the directions to Siam Paragon"))

        // Who a text goes to.
        func to(_ who: String) async -> PhoneBook.Recipient { await PhoneBook.recipient(who) }
        var r = await to("Sam")
        check("one person, two numbers: the mobile", r == .ready("(212) 555-0112"), r)
        r = await to("sammy")
        check("a nickname", r == .ready("(212) 555-0112"), r)
        r = await to("Mai")
        check("two people: you choose", { if case let .choose(p) = r { return p.count == 2 } else { return false } }(), r)
        r = await to("Mais")
        check("a part of a name never picks by itself", { if case let .choose(p) = r { return p.map(\.id) == ["p4"] } else { return false } }(), r)
        r = await to("Jose Alvarez")
        check("accents don't matter, and no number means you pick", { if case .blank = r { return true } else { return false } }(), r)
        r = await to("Nobody Here")
        check("nobody: you pick", { if case .blank = r { return true } else { return false } }(), r)
        r = await to("+66 2 555-0100")
        check("a number you gave is used as it is", r == .ready("+6625550100"), r)
        check("a name with a number in it isn't a number", PhoneBook.address("Sam 2") == nil && PhoneBook.address("12") == nil)
        r = await to("แม่")
        check("a Thai name", r == .ready("(212) 555-0101"), r)
        r = await to("ใหม่")
        check("a Thai name inside another is yours to confirm", { if case let .choose(p) = r { return p.map(\.id) == ["p6"] } else { return false } }(), r)
        check("a different tone is a different name", PhoneBook.search("แม้", in: DemoMode.people).people.isEmpty)

        // Maps.
        func url(_ place: String, _ mode: String?) -> String { PhoneBook.directions(to: place, by: mode)?.absoluteString ?? "" }
        check("a map link", url("Siam Paragon, Bangkok", "transit") == "https://maps.apple.com/?daddr=Siam%20Paragon,%20Bangkok&dirflg=r", url("Siam Paragon, Bangkok", "transit"))
        check("a place can't add to the link", url("A&B+C=D#e", nil) == "https://maps.apple.com/?daddr=A%26B%2BC%3DD%23e", url("A&B+C=D#e", nil))
        check("a Thai place", URLComponents(string: url("สยามพารากอน", "walk"))?.queryItems?.first?.value == "สยามพารากอน")

        // Odd markers.
        func parsed(_ t: String) -> [DeviceProposal] { ActionParser.parse(t).actions.compactMap { if case let .propose(p) = $0 { return p } else { return nil } } }
        check("a text without words isn't one", parsed("[[text: Mai]] [[text: Mai | ]] [[contact: ]]").isEmpty)
        check("a made-up way to travel is dropped", parsed("[[directions: Osaka | teleport]]").first?.input == nil)
        check("hidden characters in a name are shown", parsed("[[text: Ma\u{202E}i | hi]]").first?.title == "Ma\u{FFFD}i")
        check("a text over more lines", parsed("[[text: Mai | one\ntwo]]").first?.input == "one\ntwo")
        check("in a file it's only text", ActionParser.parse("[[file: a.txt]]\n[[text: Mai | hi]]\n[[/file]]").actions.isEmpty)

        // The Thai words are in the app, also for iOS's own question.
        let th = Bundle.main.path(forResource: "th", ofType: "lproj").flatMap(Bundle.init(path:))
        let missing = ["Find a contact", "Write a text", "Get directions", "Find", "Open in Messages", "Open in Maps", "Not now", "To %@", "Who is it for?",
                       "Someone else", "Looked up on your iPhone. Only you see what's found.", "You press Send yourself, in Messages.",
                       "Public transport, from where you are", "No one called “%@” in your contacts.", "And %lld more in the Contacts app",
                       "No number for “%@” in your contacts, so you pick who it goes to in Messages.",
                       "Lumina Bot can't look in your contacts. You can allow it in the iPhone's Settings app.",
                       "Lumina Bot can't look in your contacts, so you pick who it goes to in Messages."]
            .filter { th?.localizedString(forKey: $0, value: "-", table: nil) ?? "-" == "-" }
        check("the cards are in Thai too", missing.isEmpty, missing)
        check("and so is iOS's question", th?.localizedString(forKey: "NSContactsUsageDescription", value: "-", table: "InfoPlist").contains("รายชื่อ") == true)

        // The Simulator's own Contacts, and the ones the script added.
        PhoneBook.real = true
        if PhoneBook.access == .allowed {
            let kate = await PhoneBook.find("kate bell")
            check("reads the iPhone's contacts", kate?.people.first?.phones.isEmpty == false && kate?.sure == true, kate as Any)
            let thai = await PhoneBook.find("พี่ใหม่")
            check("and a Thai one", thai?.people.first?.phones.first?.mobile == true, thai as Any)
        } else {
            check("Contacts were allowed for this check", false, PhoneBook.access)
        }
        PhoneBook.real = false

        print(bad == 0 ? "SELFTEST PASS" : "SELFTEST FAIL")
        exit(bad == 0 ? 0 : 1)
    }
}
#endif
