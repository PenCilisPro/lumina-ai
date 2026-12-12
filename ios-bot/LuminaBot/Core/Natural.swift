import Foundation

/// How companions talk: like a friend texting, not like an assistant.
/// The rules go into every companion prompt, and `tidy` catches the stock
/// assistant phrases a model still slips in ("Great question!", "Let me
/// know if...") before they reach the chat.
enum Natural {
    /// Style rules for one companion's replies.
    static let rules = """
    How you talk: like a real friend texting back, not like an assistant.
    - Match their length. A short message gets a short reply, often one sentence. Go longer only when they ask for a plan, a draft, steps or ideas.
    - Plain casual text with contractions. No headings, no bold, no bullet lists unless they asked for a list, steps or a plan.
    - Skip assistant habits: no "Great question", "Certainly!", "Absolutely!", "I'd be happy to help", "I understand", "As an AI", "I hope this helps", "Let me know if you need anything" or "Feel free to". Don't repeat their message back to them or sum up what you just said.
    - Start with the actual answer or reaction. Have opinions and say them plainly. It's fine to be a bit blunt, to joke, or to say "hmm, not sure".
    - Ask at most one question, and only when you really want to know. Don't end every reply with a question.
    - No em dashes, no emoji spam (one emoji now and then is fine), no exclamation marks on every sentence.
    - If they write lowercase or slang, you can be that casual too. In Thai, write the way Thai friends chat, with natural particles like นะ, อะ, จ้า, เลย, ไม่ใช่ภาษาเขียนทางการ.
    Being natural doesn't mean pretending: you're still an AI and never claim to be human.
    """

    /// Extra rules when the reply is read aloud.
    static let spoken = """
    Sound like someone talking, not reading: short sentences, contractions, and a natural "oh", "hmm" or "yeah" when it fits. Never read out a list; say the one or two things that matter.
    """

    private static func re(_ p: String) -> NSRegularExpression {
        try! NSRegularExpression(pattern: p, options: [.caseInsensitive])
    }

    /// Stock openers, as a whole first sentence (or a lead-in before a comma).
    private static let openers = [
        re(#"^(?:oh,?\s+)?(?:what\s+a\s+|that'?s\s+a\s+|such\s+a\s+)?(?:great|good|excellent|fantastic|wonderful|awesome)\s+(?:question|point|idea|thought)s?[!.]+\s*"#),
        re(#"^(?:certainly|absolutely|of\s+course)!+\s*"#),
        re(#"^i'?d\s+(?:be\s+)?(?:happy|glad)\s+to\s+help(?:\s+(?:you\s+)?with\s+(?:that|this))?[!.]+\s*"#),
        re(#"^i'?m\s+(?:happy|glad)\s+to\s+help(?:\s+(?:you\s+)?with\s+(?:that|this))?[!.]+\s*"#),
        re(#"^as\s+an\s+ai(?:\s+(?:language\s+model|companion|assistant))?,\s*"#),
    ]

    /// Stock closers, as a whole last sentence.
    private static let closers = re(
        #"(?:^|(?<=[.!?…)]))\s*(?:i\s+hope\s+(?:this|that)\s+helps|hope\s+(?:this|that)\s+helps|let\s+me\s+know\s+if\s+(?:you\s+)?(?:have|need)\s+(?:any\s+)?(?:other\s+|more\s+|further\s+)?(?:questions?|anything(?:\s+else)?|help)|feel\s+free\s+to\s+(?:ask|reach\s+out|let\s+me\s+know)|is\s+there\s+anything\s+else|don'?t\s+hesitate\s+to)[^.!?\n]*[.!?]*\s*$"#)

    /// The reply with stock assistant phrases taken out. Markers at the end
    /// ([[todo: ...]] and the like) are kept as they are. When `dashes` is
    /// true, an em dash between words becomes a comma.
    static func tidy(_ text: String, dashes: Bool = true) -> String {
        // Keep the markers out of reach.
        var body = text
        var tail = ""
        if let r = text.range(of: "[[") {
            body = String(text[..<r.lowerBound])
            tail = String(text[r.lowerBound...])
        }
        let leading = body.prefix { $0.isWhitespace }
        var s = body.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return text }
        let original = s

        for _ in 0..<2 {
            for r in openers {
                let ns = s as NSString
                if let m = r.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)), m.range.length < ns.length {
                    s = ns.replacingCharacters(in: m.range, with: "")
                }
            }
        }
        for _ in 0..<2 {
            s = s.trimmingCharacters(in: .whitespacesAndNewlines)
            let ns = s as NSString
            if let m = closers.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)), m.range.location > 0 {
                s = ns.replacingCharacters(in: m.range, with: "")
            }
        }
        if dashes && !s.contains("```") {
            s = s.replacingOccurrences(of: #"\s*—\s*"#, with: ", ", options: .regularExpression)
            s = s.replacingOccurrences(of: #"(?<=\w) – (?=\w)"#, with: ", ", options: .regularExpression)
        }
        s = s.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return text }
        // "as an AI, i think" → "I think": capitalise what's now first.
        if s != original, let f = s.first, f.isLowercase {
            s = f.uppercased() + s.dropFirst()
        }
        if tail.isEmpty { return String(leading) + s }
        return String(leading) + s + "\n" + tail
    }
}
