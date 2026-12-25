import Foundation

/// "Hang up", said on a call: the call ends there and then, with nothing sent
/// and nothing said back. Only when you ask for it ("okay Lumi, you can hang
/// up now", "วางสายให้หน่อย"), not when it's only mentioned ("she hung up on
/// me"), so the whole sentence has to be made of these words.
///
/// The same rule as the website (js/bot-core.js, hangUp): the patterns are
/// copies. test/hang-up.test.js checks they match, and SelfTest runs the
/// same sentences (test/hang-up.json) through this one.
enum HangUp {
    private static let who = #"(?:lumina ?bot|lumina|illumina|lumi|lumie|lumy|loomi|loomie|loomy|louie|lou me|room ie|bot|you|buddy|dude|bro)"#
    private static let english = #"^(?:(?:hey|hi|ok|okay|alright|all right|right|well|so|um+|uh+|oh|yeah|yes|yep|no|now|then|and|actually|please|just|anyway|cool|great|perfect|good|nice|thanks|thank you(?: so much| very much)?|bye|bye bye|goodbye|good night|goodnight|see you(?: later| tomorrow)?|talk (?:to you )?later|that's all|that's it|that is all|i'm done|we're done|i am done|i(?:'ve| have)? (?:got to|gotta|have to|need to) (?:go|sleep)|i'm (?:going|gonna go|going to go)(?: to (?:sleep|bed))?|i'm (?:gonna|going to) (?:sleep|get some rest|go to (?:sleep|bed))|"# +
        #"(?:the )?\#(who)|can you|could you|will you|would you|you can|you may|go ahead and|go and|i want you to|i need you to|i'd like you to|i want (?:the )?\#(who) to|let's|let us|time to|i want to|i'd like to|i'm gonna|i'm going to|i'll|i will|gonna|for me) )*"# +
        #"(?:hang ?up|hang it up|hang ?up (?:on )?(?:(?:the|this|our|my) )?(?:phone call|phone|call)|hang ?up on me|(?:end|stop|finish|close|cut|quit|leave) (?:the |this |our )?(?:call|phone call|voice chat|voice call|voice talk|talk|conversation)|disconnect(?: (?:the |this )?call)?|drop the call)"# +
        #"(?: (?:now|right now|please|for me|for now|then|already|thanks|thank you|bye|goodbye|ok|okay|and|do nothing|don't (?:say|do) anything|just|as well|too|\#(who)|good night|goodnight|will you|can you|would you|could you))*$"#
    private static let thai = #"^(?:โอเค|โอเคร|เค|เอ่อ|อืม|เฮ้|นี่|งั้น|ถ้างั้น|ก็|เอาล่ะ|เอาละ|ลูมินาบอท|ลูมิน่าบอท|ลูมินา|ลูมิน่า|ลูมิ|ลูมี่|บอท|บอต|เธอ|นาย|แก|ขอบคุณ|ขอบใจ|มาก|นะ|ครับ|ค่ะ|คะ|คับ|จ้า|จ้ะ|บาย|บายบาย|ลาก่อน|ฝันดี|แค่นี้|แค่นี้แหละ|พอแล้ว|เสร็จแล้ว|จะไปนอนแล้ว|ไปนอนแล้ว|ไปนอนละ|ไปก่อน|ต้องไปแล้ว|ช่วย|ขอ|อยากให้|ให้|ผม|ฉัน|หนู|เรา|จะ|แล้ว|กด|ๆ)*"# +
        #"(?:วางสาย|ตัดสาย|วางหู|ปิดสาย|จบสาย|เลิกสาย|จบการโทร|จบการสนทนา|จบการคุย|วางโทรศัพท์|เลิกโทร|หยุดโทร|ปิดการโทร|ปิดการสนทนา)"# +
        #"(?:ให้|ผม|ฉัน|หนู|หน่อย|ที|ที่|ได้|เลย|ไป|ก่อน|แล้ว|ละ|ล่ะ|นะ|เถอะ|เหอะ|สิ|ซิ|ด้วย|ตอนนี้|เดี๋ยวนี้|ไหม|มั้ย|ครับ|ค่ะ|คะ|คับ|จ้า|จ้ะ|บาย|ขอบคุณ|ฝันดี|ลูมินาบอท|ลูมินา|ลูมิน่า|ลูมิ|บอท|ๆ)*$"#
    private static let thaiNot = #"(?:วางสาย|ตัดสาย)(?:ไหม|มั้ย)$|^(?:ผม|ฉัน|หนู|เรา|เธอ|นาย|แก)*(?:วางสาย|ตัดสาย)(?:ผม|ฉัน|หนู)(?:แล้ว|ไปแล้ว)$"#

    static func asked(_ text: String) -> Bool {
        let t = text.lowercased().replacingOccurrences(of: "[’‘]", with: "'", options: .regularExpression)
        guard !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, t.utf16.count <= 160 else { return false }
        if t.unicodeScalars.contains(where: { (0x0E00...0x0E7F).contains($0.value) }) {
            let th = t.replacingOccurrences(of: "[^\u{0E00}-\u{0E7F}a-z]+", with: "", options: .regularExpression)
                .replacingOccurrences(of: "(?:lumina ?bot|lumina|lumi|bot|ok|okay|bye)", with: "", options: .regularExpression)
            return has(th, thai) && !has(th, thaiNot)
        }
        let en = t.replacingOccurrences(of: "[^a-z' ]+", with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        return has(en, english)
    }

    /// What the reply says when the words above missed it but the AI saw that
    /// you want to go (`prompt`): the call ends then too, with nothing said.
    static let mark = "[Call ended]"
    static func marked(_ reply: String) -> Bool { reply.range(of: "[call ended]", options: .caseInsensitive) != nil }
    /// For the call's instructions.
    static let prompt = "You can end the call yourself. When the user asks you to hang up or end the call, however they put it, reply with exactly [Call ended] and nothing else: no goodbye. Never say goodbye as if the call were over without it, because the call stays open."

    private static func has(_ s: String, _ pattern: String) -> Bool {
        s.range(of: pattern, options: .regularExpression) != nil
    }
}
