import Foundation

/// The companion changes your list by ending a reply with markers:
///   [[todo: Call the dentist | 2026-12-12 18:00]]
///   [[todo: Read chapter 4]]
///   [[done: invoice]]
/// and proposes changes to the phone, which wait for a tap on Add:
///   [[event: Dinner with Mai | 2026-12-12 19:00 | 2026-12-12 21:00]]
///   [[reminder: Pay rent | 2026-12-15 09:00]]
///   [[alarm: 2026-12-12 06:30 | Gym]]
///   [[timer: 10 | Pasta]]   (minutes)
///   [[contact: Mai]]   (looked up on the phone; the companion never sees what's found)
///   [[text: Mai | Running 10 minutes late]]   (filled in in Messages; you press Send)
///   [[directions: Siam Paragon, Bangkok | transit]]   (opens Maps; drive, walk or transit, optional)
///   [[shortcut: Morning Playlist | chill]]   (one of your Shortcuts, input optional)
///   [[vm: ls -la ~/project]]   (a command on your Lumina VM, only when one is set up)
///   [[work: read notes.txt and make summary.docx from it]]   (a job with files on their computer, ComputerWork)
///   [[screen: find the cheapest flight to Tokyo next Friday]]   (a task in the VM's browser)
/// and now and then reacts to your message:
///   [[react: 😂]]
/// In a to-do's own chat it can also reach the chats of other to-dos (TaskTalk):
///   [[tell: #2 | The trip is 14 to 18 January]]
///   [[ask: #2 | Which dates are we going?]]
/// A file is a block, taken out before any of this (FileBlocks).
/// The app hides them and shows what changed, or what's proposed, under the message.
enum ActionParser {
    enum Action: Equatable {
        case add(title: String, due: Date?, allDay: Bool)
        case done(title: String)
        case propose(DeviceProposal)
        /// A job with files on a computer that takes work (ComputerWork).
        case work(String)
        /// An emoji on your latest message, like a tapback.
        case react(String)
        /// Pass a fact on to another task's chat.
        case tell(task: String, text: String)
        /// Ask another task's chat a question.
        case ask(task: String, text: String)
    }

    private static let regex: NSRegularExpression = {
        // [[ kind : title ( | when )? ]]. The body may hold a single "]"
        // (a shell test like [ -f x ]), but not "]]".
        let p = #"\[\[\s*(todo|done|event|reminder|alarm|timer|react|shortcut|contact|text|directions|vm|screen|work|tell|ask)\s*:\s*((?:[^\]]|\](?!\]))*?)\s*\]\]"#
        return try! NSRegularExpression(pattern: p, options: [.caseInsensitive])
    }()

    /// The reply without its markers, and the actions they ask for. What's
    /// inside a file (FileBlocks) isn't one.
    static func parse(_ whole: String) -> (text: String, actions: [Action]) {
        let raw = FileBlocks.split(whole).rest
        let ns = raw as NSString
        var actions: [Action] = []
        for m in regex.matches(in: raw, range: NSRange(location: 0, length: ns.length)) {
            let kind = ns.substring(with: m.range(at: 1)).lowercased()
            let fields = ns.substring(with: m.range(at: 2)).split(separator: "|", omittingEmptySubsequences: false)
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            guard let first = fields.first, !first.isEmpty else { continue }
            let second = fields.count > 1 ? fields[1] : ""
            switch kind {
            case "vm":
                // The whole body is the command: pipes belong to the shell.
                let command = ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines)
                guard RunnerClient.isConfigured, !command.isEmpty, command.count <= 2000 else { continue }
                actions.append(.propose(DeviceProposal(kind: .vm, title: command)))
            case "work":
                // The whole body is the job, in words. One per reply.
                let task = ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !task.isEmpty, !actions.contains(where: { if case .work = $0 { return true } else { return false } }) else { continue }
                actions.append(.work(task))
            case "screen":
                // The whole body is the task, in words.
                let task = ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines)
                guard RunnerClient.isConfigured, !task.isEmpty, task.count <= 500 else { continue }
                actions.append(.propose(DeviceProposal(kind: .screen, title: task)))
            case "shortcut":
                guard first.count <= 120 else { continue }
                let input = fields.dropFirst().joined(separator: "|").trimmingCharacters(in: .whitespacesAndNewlines)
                actions.append(.propose(DeviceProposal(kind: .shortcut, title: first,
                                                       input: input.isEmpty ? nil : String(input.prefix(2000)))))
            case "contact":
                guard first.count <= 120 else { continue }
                actions.append(.propose(DeviceProposal(kind: .contact, title: WorkJob.plain(first))))
            case "text":
                // Everything after the first "|" is the message.
                let message = fields.dropFirst().joined(separator: " | ").trimmingCharacters(in: .whitespacesAndNewlines)
                guard first.count <= 120, !message.isEmpty else { continue }
                actions.append(.propose(DeviceProposal(kind: .text, title: WorkJob.plain(first), input: String(message.prefix(2000)))))
            case "directions":
                guard first.count <= 300 else { continue }
                let mode = ["drive", "walk", "transit"].first { second.lowercased().hasPrefix($0) }
                actions.append(.propose(DeviceProposal(kind: .directions, title: WorkJob.plain(first), input: mode)))
            case "tell", "ask":
                // Everything after the first "|" is the note.
                let text = TaskTalk.clean(fields.dropFirst().joined(separator: " | "))
                guard !text.isEmpty else { continue }
                actions.append(kind == "tell" ? .tell(task: first, text: text) : .ask(task: first, text: text))
            case "react":
                // One emoji, nothing else.
                guard first.count == 1, let ch = first.first,
                      ch.unicodeScalars.contains(where: { $0.properties.isEmojiPresentation || ($0.properties.isEmoji && $0.value > 0x2000) })
                else { continue }
                actions.append(.react(first))
            case "done":
                actions.append(.done(title: first))
            case "todo":
                let (due, allDay) = date(second)
                actions.append(.add(title: first, due: due, allDay: allDay))
            case "event":
                let (start, allDay) = date(second)
                guard let start else { continue }
                let end = fields.count > 2 ? date(fields[2]).0 : nil
                actions.append(.propose(DeviceProposal(kind: .event, title: first, start: start,
                                                       end: allDay ? nil : (end.flatMap { $0 > start ? $0 : nil } ?? start.addingTimeInterval(3600)),
                                                       allDay: allDay)))
            case "reminder":
                let (due, allDay) = date(second)
                actions.append(.propose(DeviceProposal(kind: .reminder, title: first, start: due, allDay: allDay)))
            case "alarm":
                // [[alarm: when | label]]; a bare "06:30" means the next 06:30.
                guard let at = date(first).0 ?? nextTime(first) else { continue }
                actions.append(.propose(DeviceProposal(kind: .alarm, title: second.isEmpty ? String(localized: "Alarm") : second, start: at)))
            case "timer":
                guard let minutes = Double(first.replacingOccurrences(of: ",", with: ".")), minutes > 0, minutes <= 24 * 60 else { continue }
                actions.append(.propose(DeviceProposal(kind: .timer, title: second.isEmpty ? String(localized: "Timer") : second,
                                                       seconds: Int((minutes * 60).rounded()))))
            default:
                continue
            }
        }
        return (visible(raw), actions)
    }

    /// What to show while the reply streams in: complete markers removed,
    /// and a marker that is still arriving cut off.
    static func visible(_ whole: String) -> String {
        let raw = FileBlocks.split(whole).rest
        let ns = raw as NSString
        var out = regex.stringByReplacingMatches(in: raw, range: NSRange(location: 0, length: ns.length), withTemplate: "")
        if let open = out.range(of: "[[", options: .backwards), out[open.upperBound...].range(of: "]]") == nil {
            out = String(out[..<open.lowerBound])
        } else if out.hasSuffix("[") {
            out.removeLast()
        }
        // Tidy the blank lines the markers leave behind.
        while out.contains("\n\n\n") { out = out.replacingOccurrences(of: "\n\n\n", with: "\n\n") }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// "06:30" → the next time the clock shows 06:30.
    static func nextTime(_ text: String, now: Date = Date()) -> Date? {
        let parts = text.split(separator: ":").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }
        guard parts.count == 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else { return nil }
        let comps = DateComponents(hour: parts[0], minute: parts[1])
        return Calendar.current.nextDate(after: now, matching: comps, matchingPolicy: .nextTime)
    }

    /// "2026-12-12 18:00" → that time; "2026-12-12" → that day, all day.
    static func date(_ text: String) -> (Date?, Bool) {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return (nil, false) }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        for format in ["yyyy-MM-dd HH:mm", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd HH:mm:ss"] {
            f.dateFormat = format
            if let d = f.date(from: s) { return (d, false) }
        }
        f.dateFormat = "yyyy-MM-dd"
        if let d = f.date(from: s) { return (d, true) }
        return (nil, false)
    }
}
