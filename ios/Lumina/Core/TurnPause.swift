import Foundation

/// How long to wait before taking your turn as over, when talking to Lumi.
/// The same rule as Lumina Bot (ios-bot/LuminaBot/Core/VoiceCall.swift) and
/// the website (js/voice.js).
enum TurnPause {
    /// Words that leave a sentence hanging ("and", "because", "เพราะ").
    private static let unfinishedEnglish = #"(?:^|\s)(?:and|but|or|so|because|cause|cos|if|then|when|while|that|which|who|the|a|an|to|of|with|for|from|at|in|on|my|your|our|their|is|are|was|i|um+|uh+|er+|like|also|plus|maybe|about|than|as|let me|i want|i need|can you|could you|please can)$"#
    private static let unfinishedThai = "(?:และ|แต่|หรือ|เพราะ|เพราะว่า|ถ้า|แล้วก็|ก็คือ|คือ|ว่า|ที่|ซึ่ง|กับ|ของ|ให้|จะ|เอ่อ|อืม|แบบ|แบบว่า|ก็|อยาก|ช่วย|ต้อง|ตอน|เมื่อ|จาก|ไป)$"
    /// And ways people do end one.
    private static let finishedThai = "(?:ครับ|ค่ะ|คะ|คับ|นะ|จ้า|จ้ะ|ไหม|มั้ย|หรือเปล่า|รึเปล่า|หรือยัง|รึยัง|หน่อย|ด้วย|ที|เลย|แล้ว|ล่ะ|อ่ะ|อะไร|ยังไง|เท่าไหร่|กี่โมง|ที่ไหน|เมื่อไหร่|ได้|ดี)$"
    private static let finishedEnglish = #"(?:^|\s)(?:please|thanks|thank you|today|tonight|tomorrow|yesterday|now|right|okay|ok|yet|too|me|it|list|done)$"#

    /// How long a pause ends your turn after `text`, counted from your last
    /// new word (the same rule as the website, js/voice.js). Never under two
    /// and a half seconds: the full stop at the end is the recognizer's own
    /// guess and it puts one after half a sentence too, so stopping for two
    /// seconds to think must not cut you off. Tapping the face sends at once.
    static func after(_ text: String) -> Duration {
        let open = Duration.milliseconds(3000), more = Duration.milliseconds(4500), done = Duration.milliseconds(2500)
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        func has(_ s: String, _ pattern: String) -> Bool {
            s.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
        }
        if t.isEmpty { return open }
        if has(t, #"(?:…|\.\.\.|[,;:\-–—])$"#) { return more }
        let bare = t.replacingOccurrences(of: #"[.!?。！？"'”’)\]]+$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if has(bare, unfinishedEnglish) || has(bare, unfinishedThai) { return more }
        if has(t, #"[?？]["'”’)\]]?$"#) { return done }
        if has(bare, "[ก-๙]$") { return has(bare, finishedThai) ? done : open }
        let words = bare.split(whereSeparator: { $0.isWhitespace }).count
        return has(bare, finishedEnglish) && words > 2 ? done : open
    }
}
