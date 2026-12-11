import Foundation

/// The companion changes your list by ending a reply with markers:
///   [[todo: Call the dentist | 2026-12-12 18:00]]
///   [[todo: Read chapter 4]]
///   [[done: invoice]]
/// The app hides them and shows what changed under the message.
enum ActionParser {
    enum Action: Equatable {
        case add(title: String, due: Date?, allDay: Bool)
        case done(title: String)
    }

    private static let regex: NSRegularExpression = {
        // [[ kind : title ( | when )? ]]
        let p = #"\[\[\s*(todo|done)\s*:\s*([^\]|]+?)\s*(?:\|\s*([^\]]*?)\s*)?\]\]"#
        return try! NSRegularExpression(pattern: p, options: [.caseInsensitive])
    }()

    /// The reply without its markers, and the actions they ask for.
    static func parse(_ raw: String) -> (text: String, actions: [Action]) {
        let ns = raw as NSString
        var actions: [Action] = []
        for m in regex.matches(in: raw, range: NSRange(location: 0, length: ns.length)) {
            let kind = ns.substring(with: m.range(at: 1)).lowercased()
            let title = ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { continue }
            if kind == "done" {
                actions.append(.done(title: title))
            } else {
                var due: Date? = nil
                var allDay = false
                if m.range(at: 3).location != NSNotFound {
                    (due, allDay) = date(ns.substring(with: m.range(at: 3)))
                }
                actions.append(.add(title: title, due: due, allDay: allDay))
            }
        }
        return (visible(raw), actions)
    }

    /// What to show while the reply streams in: complete markers removed,
    /// and a marker that is still arriving cut off.
    static func visible(_ raw: String) -> String {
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
