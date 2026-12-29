import Foundation
import NaturalLanguage

/// Turns a Markdown reply into what a person would read out: no symbols,
/// links or code, and each stretch marked with its language.
enum SpokenText {
    struct Piece: Equatable {
        var text: String
        /// "th", "en", "zh-Hans"...
        var language: String
        /// The last stretch of its line: a longer breath follows.
        var endsLine = true
    }

    /// `fallback`: the language to assume when a line is too short to tell.
    static func pieces(_ markdown: String, fallback: String) -> [Piece] {
        let lines = plainLines(markdown)
        let main = language(of: lines.joined(separator: "\n")) ?? fallback
        return lines.flatMap { line -> [Piece] in
            let parts = segments(line) { stretch in
                // Short lines often look like Dutch or Catalan to a detector:
                // trust the whole reply for those.
                let words = stretch.split(whereSeparator: \.isWhitespace).count
                let own = words >= 5 || !isLatin(stretch) ? language(of: stretch) : nil
                return own ?? (main == "th" ? "en" : main)
            }
            return parts.enumerated().map { i, p in Piece(text: p.text, language: p.lang, endsLine: i == parts.count - 1) }
        }
    }

    // MARK: - Markdown to words

    static func plainLines(_ markdown: String) -> [String] {
        var out: [String] = []
        var fence: String? = nil
        for raw in markdown.components(separatedBy: "\n") {
            var s = raw.trimmingCharacters(in: .whitespaces)
            // Code isn't read: spelled-out brackets help nobody.
            if let f = fence {
                if s.hasPrefix(f) { fence = nil }
                continue
            }
            if s.hasPrefix("```") { fence = "```"; continue }
            if s.hasPrefix("~~~") { fence = "~~~"; continue }
            // A table's divider, or a horizontal rule.
            if !s.isEmpty, s.allSatisfy({ "|-:=*_ ".contains($0) }) { continue }
            if s.hasPrefix("|") {
                s = s.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                    .joined(separator: ", ")
            }
            s = sub(s, #"^(>\s*)+"#, "")
            s = sub(s, #"^#{1,6}\s+"#, "")
            s = sub(s, #"^[-*+•]\s+(\[[ xX]\]\s+)?"#, "")
            s = sub(s, #"!\[[^\]]*\]\([^)]*\)"#, "")            // pictures
            s = sub(s, #"\[([^\]]+)\]\([^)]*\)"#, "$1")          // links keep their words
            s = sub(s, #"\[\d+\]"#, "")                          // [1] source marks
            s = sub(s, #"https?://\S+"#, "")
            s = sub(s, #"</?[A-Za-z][^>]*>"#, " ")
            s = sub(s, #"\*+|`+|~~|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])"#, "")
            s = String(String.UnicodeScalarView(s.unicodeScalars.filter { u in
                !(u.properties.isEmojiPresentation || (u.properties.isEmoji && u.value > 0x2000) || u.value == 0xFE0F || u.value == 0x200D)
            }))
            s = sub(s, #"\s+"#, " ").trimmingCharacters(in: .whitespaces)
            if s.contains(where: { $0.isLetter || $0.isNumber }) { out.append(s) }
        }
        return out
    }

    private static func sub(_ s: String, _ pattern: String, _ with: String) -> String {
        s.replacingOccurrences(of: pattern, with: with, options: .regularExpression)
    }

    // MARK: - Languages

    /// A line split where it changes between Thai and another script. A few
    /// English words inside a Thai sentence stay with it, as a Thai speaker
    /// would say them. From VoiceCall.segments in Lumina Bot.
    static func segments(_ text: String, other: (String) -> String) -> [(text: String, lang: String)] {
        func isThai(_ word: Substring) -> Bool? {
            var letters = false
            for u in word.unicodeScalars where CharacterSet.letters.contains(u) {
                if (0x0E00...0x0E7F).contains(u.value) { return true }
                letters = true
            }
            return letters ? false : nil   // numbers go with what's around them
        }
        var runs: [(thai: Bool, words: [Substring])] = []
        var leading: [Substring] = []
        for word in text.split(whereSeparator: \.isWhitespace) {
            guard let t = isThai(word) ?? runs.last?.thai else { leading.append(word); continue }
            if runs.last?.thai == t { runs[runs.count - 1].words.append(word) }
            else { runs.append((t, leading + [word])); leading = [] }
        }
        guard runs.contains(where: { $0.thai }) else { return text.isEmpty ? [] : [(text, other(text))] }
        for i in runs.indices where !runs[i].thai && runs[i].words.count < 4 {
            if (i > 0 && runs[i - 1].thai) || (i < runs.count - 1 && runs[i + 1].thai) { runs[i].thai = true }
        }
        var merged: [(thai: Bool, words: [Substring])] = []
        for r in runs {
            if merged.last?.thai == r.thai { merged[merged.count - 1].words += r.words } else { merged.append(r) }
        }
        return merged.map { r in
            let t = r.words.joined(separator: " ")
            return (t, r.thai ? "th" : other(t))
        }
    }

    private static func isLatin(_ s: String) -> Bool {
        !s.unicodeScalars.contains { CharacterSet.letters.contains($0) && $0.value >= 0x0250 }
    }

    private static func language(of text: String) -> String? {
        let r = NLLanguageRecognizer()
        // The app's own languages: nothing it's unlikely to be written in.
        r.languageConstraints = [.bengali, .simplifiedChinese, .traditionalChinese, .english, .french, .german, .hindi,
                                 .indonesian, .italian, .japanese, .korean, .polish, .portuguese, .russian, .spanish,
                                 .thai, .turkish, .vietnamese]
        r.processString(text)
        return r.dominantLanguage?.rawValue
    }
}
