import AVFoundation
import Foundation
import NaturalLanguage
import Speech

/// Which languages the phone can listen in and talk back in, and how to
/// tell them apart. Used by calls (VoiceCall) and the composer's mic
/// (Dictation). Self-contained on purpose, so the main Lumina app can copy
/// it for its own mic and calls.
///
/// How "Automatic" works: SpeechEars listens in the language you spoke last,
/// and when that isn't sure of what it heard, the same sound goes to the next
/// language; `pick` takes the one that was surer. Which languages: the ones
/// picked under "Languages for Automatic", or else the phone's own languages
/// (Settings > General > Language & Region) plus English. At most three, so
/// trying them all stays quick.
enum SpeechLanguages {
    struct Language: Identifiable, Hashable {
        /// A recognizer locale, like "ja-JP".
        let id: String
        /// "ja"
        var code: String { String(id.prefix(while: { $0 != "-" && $0 != "_" })).lowercased() }
        /// "Japanese (日本語)", or the native name alone when it's the same.
        var name: String { SpeechLanguages.name(id) }
    }

    /// Languages listened to at once on Automatic.
    static let maxAtOnce = 3

    /// Every language the phone can both recognise and speak (it has a voice
    /// for it), one locale per language, by name. Languages with no voice
    /// on the phone are left out: a reply in them would be read wrong.
    static func available() -> [Language] {
        lock.lock(); defer { lock.unlock() }
        if let cachedAvailable { return cachedAvailable }
        let voiced = Set(VoiceCatalog.all().map { String($0.language.prefix(2)).lowercased() })
        var byCode: [String: String] = [:]
        for locale in SFSpeechRecognizer.supportedLocales() {
            let id = locale.identifier.replacingOccurrences(of: "_", with: "-")
            let code = String(id.prefix(2)).lowercased()
            guard voiced.contains(code) else { continue }
            // One locale per language: the phone's own region, else the
            // most common one ("en-US", "es-ES", "pt-BR"...).
            if let have = byCode[code], rank(have) <= rank(id) { continue }
            byCode[code] = id
        }
        let list = byCode.values.map { Language(id: $0) }.sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
        cachedAvailable = list
        return list
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var cachedAvailable: [Language]?

    /// Lower is better: the phone's region, then the usual one.
    private static func rank(_ id: String) -> Int {
        if let region = Locale.current.region?.identifier, id.hasSuffix("-" + region) { return 0 }
        let usual: Set<String> = ["en-US", "th-TH", "es-ES", "fr-FR", "de-DE", "it-IT", "pt-BR", "ja-JP", "ko-KR",
                                  "zh-CN", "ru-RU", "ar-SA", "hi-IN", "vi-VN", "id-ID", "ms-MY", "nl-NL", "tr-TR",
                                  "pl-PL", "sv-SE", "uk-UA", "he-IL", "el-GR", "fil-PH"]
        return usual.contains(id) ? 1 : 2
    }

    /// The available locale for a language code or locale ("ja" -> "ja-JP").
    static func locale(for idOrCode: String) -> String? {
        let code = String(idOrCode.prefix(2)).lowercased()
        let list = available()
        return list.first { $0.id == idOrCode }?.id ?? list.first { $0.code == code }?.id
    }

    /// The default set for Automatic: the phone's own languages, then
    /// English, then Thai (the app's second language), up to `maxAtOnce`.
    static func defaultSet() -> [String] {
        var out: [String] = []
        for l in Locale.preferredLanguages + ["en-US", "th-TH"] {
            guard let id = locale(for: l), !out.contains(where: { $0.prefix(2) == id.prefix(2) }) else { continue }
            out.append(id)
            if out.count == maxAtOnce { break }
        }
        return out.isEmpty ? ["en-US"] : out
    }

    /// The languages to listen in: the one you spoke last first (it wins a
    /// close call), then the rest of the set, at most `maxAtOnce`.
    static func listening(saved: [String], preferred: String, auto: Bool) -> [String] {
        guard auto else { return [preferred] }
        var set = saved.compactMap { locale(for: $0) }
        if set.isEmpty { set = defaultSet() }
        if let p = set.first(where: { $0.prefix(2) == preferred.prefix(2) }) {
            set.removeAll { $0 == p }
            set.insert(p, at: 0)
        }
        return Array(set.prefix(maxAtOnce))
    }

    /// The one to start with: what you were last heard in, if it's still one
    /// of them, or else the first.
    static func likeliest(saved: [String]) -> String {
        let set = listening(saved: saved, preferred: "", auto: true)
        if let last = lastSpoken, let same = set.first(where: { $0.prefix(2) == last.prefix(2) }) { return same }
        return set.first ?? "en-US"
    }

    /// "Japanese (日本語)": the name in the app's language and in its own.
    static func name(_ id: String) -> String {
        let code = String(id.prefix(2))
        let own = Locale(identifier: id).localizedString(forLanguageCode: code)?.localizedCapitalized ?? id
        let here = Locale.current.localizedString(forLanguageCode: code)?.localizedCapitalized ?? own
        return here == own ? own : "\(here) (\(own))"
    }

    /// The name in English, for prompts.
    static func englishName(_ id: String) -> String {
        Locale(identifier: "en").localizedString(forLanguageCode: String(id.prefix(2))) ?? id
    }

    // MARK: - Scripts

    enum Script: Equatable { case latin, thai, cjk, hangul, cyrillic, arabic, devanagari, greek, hebrew, other }

    static func script(of u: Unicode.Scalar) -> Script? {
        guard CharacterSet.letters.contains(u) else { return nil }
        switch u.value {
        case 0x0041...0x024F, 0x1E00...0x1EFF: return .latin
        case 0x0E00...0x0E7F: return .thai
        case 0x3040...0x30FF, 0x31F0...0x31FF, 0x3400...0x4DBF, 0x4E00...0x9FFF, 0xF900...0xFAFF: return .cjk
        case 0xAC00...0xD7AF, 0x1100...0x11FF, 0x3130...0x318F: return .hangul
        case 0x0400...0x052F: return .cyrillic
        case 0x0600...0x06FF, 0x0750...0x077F: return .arabic
        case 0x0900...0x097F: return .devanagari
        case 0x0370...0x03FF: return .greek
        case 0x0590...0x05FF: return .hebrew
        default: return .other
        }
    }

    /// The script a language is written in.
    static func script(forLanguage id: String) -> Script {
        switch String(id.prefix(2)).lowercased() {
        case "th": return .thai
        case "ja", "zh", "yu": return .cjk
        case "ko": return .hangul
        case "ru", "uk", "bg", "sr", "kk", "be", "mk": return .cyrillic
        case "ar", "fa", "ur": return .arabic
        case "hi", "mr", "ne": return .devanagari
        case "el": return .greek
        case "he": return .hebrew
        default: return .latin
        }
    }

    /// The share of the letters in `text` written in `script`, 0 to 1.
    static func share(_ text: String, in script: Script) -> Double {
        var hit = 0, letters = 0
        for u in text.unicodeScalars {
            guard let s = self.script(of: u) else { continue }
            letters += 1
            if s == script { hit += 1 }
        }
        return letters == 0 ? 0 : Double(hit) / Double(letters)
    }

    /// The language you were last heard in for sure, kept for the next call.
    static var lastSpoken: String? {
        get { UserDefaults.standard.string(forKey: "voice.lastSpoken") }
        set { UserDefaults.standard.set(newValue, forKey: "voice.lastSpoken") }
    }

    // MARK: - Picking what was heard

    /// Which recognizer heard you right: the one that was surer (Apple's
    /// confidence, from its final result), nudged by whether it wrote in its
    /// own script (given another language, a recognizer mostly writes words
    /// of its own script that sound alike, or the other script's words),
    /// by a text check between Latin-script languages, and, on a close call,
    /// by the language you spoke last. Thai with English words goes to Thai,
    /// which keeps the English words as they were said.
    static func pick(_ heard: [(locale: String, text: String, confidence: Float?)],
                     preferred: String) -> (locale: String, text: String)? {
        var options = heard.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if options.contains(where: { $0.locale.hasPrefix("en") && $0.text.split(separator: " ").count >= 4 }) {
            options.removeAll { garbled($0.text, locale: $0.locale, confidence: $0.confidence) }
        }
        guard let first = options.first else { return nil }
        guard options.count > 1 else { return (first.locale, first.text) }
        let latinCodes = options.map(\.locale).filter { script(forLanguage: $0) == .latin }.map { String($0.prefix(2)) }
        let finished = options.contains { $0.confidence != nil }
        func score(_ o: (locale: String, text: String, confidence: Float?)) -> Float {
            // One that was cut off before it finished isn't worth as much as
            // one that did: it beat what was right, heard with an accent.
            var s = o.confidence ?? (finished ? 0.35 : 0.5)
            let own = share(o.text, in: script(forLanguage: o.locale))
            if own >= 0.3 { s += 0.08 } else { s -= 0.15 }
            if script(forLanguage: o.locale) == .latin, latinCodes.count > 1 {
                let r = NLLanguageRecognizer()
                r.languageConstraints = latinCodes.map { NLLanguage(rawValue: $0) }
                r.processString(o.text)
                if r.dominantLanguage?.rawValue == String(o.locale.prefix(2)) { s += 0.06 }
            }
            if o.locale.prefix(2) == preferred.prefix(2) { s += 0.12 }
            if isEnglish(o.text, locale: o.locale, confidence: o.confidence ?? 0, among: options.map(\.locale)) { s += 0.2 }
            return s
        }
        let best = options.max { score($0) < score($1) }!
        return (best.locale, best.text)
    }

    /// Surely English, though not every word is: Thai heard as English is 0.2
    /// at most, and English with a Thai accent mostly 0.35 or more (measured
    /// Dec 26 2026). Only next to languages with letters of their own, and not
    /// for a word or two, which sound like something in any language.
    static func isEnglish(_ text: String, locale: String, confidence: Float, among locales: [String]) -> Bool {
        locale.hasPrefix("en") && confidence >= 0.35 && text.filter(\.isLetter).count >= 14
            && locales.allSatisfy { $0 == locale || script(forLanguage: $0) != .latin }
    }

    /// What another language's recognizer makes of English with a strong
    /// accent: its own letters with bits of English in between ("กระดาษเอส
    /// Haywood PDF"), and never sure of it, or never done. Real Thai with
    /// English words in it is 0.4 or more (measured Dec 29 2026).
    static func garbled(_ text: String, locale: String, confidence: Float?) -> Bool {
        script(forLanguage: locale) != .latin && (confidence ?? 0) < 0.4 && share(text, in: .latin) > 0
    }

    // MARK: - Reading a reply aloud

    /// A reply split where its language changes, so each stretch is read in
    /// a voice for its own language (an English voice skips Thai, Japanese
    /// and so on entirely). A few Latin words inside another script's
    /// sentence ("พรุ่งนี้มี meeting") stay with it, as a speaker of that
    /// language would say them. `languages` are the ones the call listens
    /// in; they settle Latin-script text (English, Spanish...) and Han
    /// characters (Japanese or Chinese).
    static func segments(_ text: String, languages: [String]) -> [(text: String, lang: String)] {
        var runs: [(script: Script, words: [Substring])] = []
        var leading: [Substring] = []   // numbers before the first word go with it
        for word in text.split(whereSeparator: \.isWhitespace) {
            let found = dominantScript(word) ?? runs.last?.script
            guard let k = found else { leading.append(word); continue }
            if runs.last?.script == k { runs[runs.count - 1].words.append(word) }
            else { runs.append((k, leading + [word])); leading = [] }
        }
        guard !runs.isEmpty else { return text.isEmpty ? [] : [(text, latinLanguage(text, languages: languages))] }
        for i in runs.indices where runs[i].script == .latin && runs[i].words.count < 4 {
            let before = i > 0 ? runs[i - 1].script : nil
            let after = i < runs.count - 1 ? runs[i + 1].script : nil
            if let host = before ?? after, host != .latin { runs[i].script = host }
        }
        var merged: [(script: Script, words: [Substring])] = []
        for r in runs {
            if merged.last?.script == r.script { merged[merged.count - 1].words += r.words } else { merged.append(r) }
        }
        return merged.map { r in
            let t = r.words.joined(separator: " ")
            return (t, language(of: t, script: r.script, languages: languages))
        }
    }

    private static func dominantScript(_ word: Substring) -> Script? {
        var counts: [Script: Int] = [:]
        for u in word.unicodeScalars { if let s = script(of: u) { counts[s, default: 0] += 1 } }
        // Any Thai or other non-Latin letter decides it (a mixed word reads in that voice).
        if let s = counts.keys.filter({ $0 != .latin }).max(by: { counts[$0]! < counts[$1]! }) { return s }
        return counts.isEmpty ? nil : .latin
    }

    private static func language(of text: String, script: Script, languages: [String]) -> String {
        let codes = languages.map { String($0.prefix(2)).lowercased() }
        switch script {
        case .latin: return latinLanguage(text, languages: languages)
        case .thai: return "th"
        case .hangul: return "ko"
        case .cjk:
            if text.unicodeScalars.contains(where: { (0x3040...0x30FF).contains($0.value) }) { return "ja" }
            if codes.contains("ja") && !codes.contains("zh") { return "ja" }
            return "zh"
        default:
            let own = codes.filter { self.script(forLanguage: $0) == script }
            if own.count == 1 { return own[0] }
            let r = NLLanguageRecognizer()
            if !own.isEmpty { r.languageConstraints = own.map { NLLanguage(rawValue: $0) } }
            r.processString(text)
            return r.dominantLanguage?.rawValue ?? own.first ?? "en"
        }
    }

    /// English, or another Latin-script language the call listens in when
    /// the text reads like it. Short lines often look like Dutch or Catalan
    /// to a detector, so only the call's own languages are allowed.
    static func latinLanguage(_ text: String, languages: [String]) -> String {
        var codes = languages.map { String($0.prefix(2)).lowercased() }.filter { script(forLanguage: $0) == .latin }
        if !codes.contains("en") { codes.append("en") }
        guard codes.count > 1 else { return codes.first ?? "en" }
        let r = NLLanguageRecognizer()
        r.languageConstraints = codes.map { NLLanguage(rawValue: $0) }
        r.processString(text)
        return r.dominantLanguage?.rawValue ?? "en"
    }
}

/// What one recognizer has written down in a turn. After you stop for a
/// moment Apple's recognizer can start its text over with only the new words
/// (since iOS 18), so taking its latest text as the whole of it loses what
/// you said before the pause. This keeps the earlier stretches.
struct HeardText {
    private var kept: [String] = []
    private var now = ""
    /// The recognizer marked `now` as finished, so the next words are new
    /// ones unless they clearly go on from it.
    private var ended = false
    /// So many of `kept` came from a recognizer that was started again since;
    /// it can't send those words a second time.
    private var sealed = 0

    var text: String { (kept + [now]).filter { !$0.isEmpty }.joined(separator: " ") }

    mutating func add(_ words: String, ended end: Bool) {
        let t = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        let a = Self.letters(now), b = Self.letters(t)
        // The whole turn again, the way a recognizer that never starts over
        // writes it.
        if kept.count > sealed {
            let all = Self.letters((kept[sealed...] + [now]).joined(separator: " ")), start = min(24, all.count)
            if b.count * 10 >= all.count * 7, Self.overlap(all, b) >= 0.6,
               Self.overlap(Array(all.prefix(start)), Array(b.prefix(start + 6))) >= 0.6 {
                kept.removeSubrange(sealed...)
                now = t
                ended = end
                return
            }
        }
        let startedOver = !now.isEmpty && (ended ? Self.overlap(a, b) < 0.6 : a.count >= 6 && b.count * 2 < a.count)
        if startedOver { kept.append(now) }
        now = t
        ended = end
    }

    /// The recognizer stopped; whatever comes next is new.
    mutating func close() {
        if !now.isEmpty { kept.append(now) }
        sealed = kept.count
        now = ""
        ended = false
    }

    private static func letters(_ s: String) -> [Character] { s.lowercased().filter { $0.isLetter || $0.isNumber } }

    /// How much of `a` is still in `b`, 0 to 1, by pairs of letters: works
    /// without spaces too (Thai), and when an early word was corrected.
    private static func overlap(_ a: [Character], _ b: [Character]) -> Double {
        guard a.count > 1 else { return a.isEmpty || b.starts(with: a) ? 1 : 0 }
        guard b.count > 1 else { return 0 }
        var have: [String: Int] = [:]
        for i in 1..<b.count { have[String([b[i - 1], b[i]]), default: 0] += 1 }
        var hit = 0
        for i in 1..<a.count {
            let k = String([a[i - 1], a[i]])
            if let n = have[k], n > 0 { hit += 1; have[k] = n - 1 }
        }
        return Double(hit) / Double(a.count - 1)
    }
}

/// The microphone's end of SpeechEars, used on the audio thread: hands each
/// buffer to the recognizer of the moment, keeps the turn's sound so another
/// language can be tried on it, and notices when you're talking.
final class EarFeed: @unchecked Sendable {
    private let lock = NSLock()
    private var request: (any EarSink)?
    private var kept: [AVAudioPCMBuffer] = []
    private var keptSeconds = 0.0
    private var floor: Float = 0.3
    private var lastVoice: Date?
    private var talked = 0.0
    private var any = false

    /// Apple takes at most a minute of sound at a time.
    private static let most = 55.0

    /// The sound goes to `r` from now on, or to nobody.
    func set(_ r: (any EarSink)?) {
        lock.lock(); defer { lock.unlock() }
        request = r
    }

    /// How many pieces of sound are kept, to come back to this moment later.
    var mark: Int { lock.lock(); defer { lock.unlock() }; return kept.count }
    /// The whole turn is still kept.
    var whole: Bool { lock.lock(); defer { lock.unlock() }; return keptSeconds < Self.most }

    /// Gives `r` the turn's sound from `mark` on, then what comes in live.
    func replay(into r: any EarSink, from mark: Int) {
        lock.lock()
        request = nil
        var next = min(mark, kept.count)
        while next < kept.count {
            let some = Array(kept[next...])
            next = kept.count
            // The microphone isn't held up meanwhile.
            lock.unlock()
            for b in some { r.append(b) }
            lock.lock()
        }
        request = r
        lock.unlock()
    }

    func take(_ buffer: AVAudioPCMBuffer, level: Float) {
        let copy = Self.copy(buffer)
        lock.lock()
        let r = request
        any = true
        let seconds = Double(buffer.frameLength) / max(1, buffer.format.sampleRate)
        if let copy, keptSeconds < Self.most {
            kept.append(copy)
            keptSeconds += seconds
        }
        // The room's own noise: down at once, up slowly.
        floor = level < floor ? level : floor + (level - floor) * 0.01
        if level > max(0.22, floor + 0.2) {
            lastVoice = Date()
            talked += seconds
        }
        r?.append(buffer)
        lock.unlock()
    }

    /// The microphone may use its buffer again, so what's kept is a copy.
    private static func copy(_ b: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard b.frameLength > 0, let c = AVAudioPCMBuffer(pcmFormat: b.format, frameCapacity: b.frameLength) else { return nil }
        c.frameLength = b.frameLength
        let from = UnsafeMutableAudioBufferListPointer(b.mutableAudioBufferList), to = UnsafeMutableAudioBufferListPointer(c.mutableAudioBufferList)
        for (x, y) in zip(from, to) {
            guard let p = x.mData, let q = y.mData else { return nil }
            memcpy(q, p, Int(min(x.mDataByteSize, y.mDataByteSize)))
        }
        return c
    }

    /// Seconds since there was a voice, or nil when there hasn't been one.
    var quietFor: Double? {
        lock.lock(); defer { lock.unlock() }
        return lastVoice.map { -$0.timeIntervalSinceNow }
    }
    /// Seconds of voice so far.
    var voice: Double { lock.lock(); defer { lock.unlock() }; return talked }
    /// The microphone has given any sound at all, silence included.
    var hasSound: Bool { lock.lock(); defer { lock.unlock() }; return any }
}

/// Listens in several languages, one at a time. Apple gives an app one
/// recognizer at once: a second one, started beside it, shuts the first one
/// off (kAFAssistantErrorDomain 209), and English then ended up written down
/// by the Thai one. So the language you spoke last listens, and only when it
/// isn't sure of what it heard, or hears nothing in it, the next language
/// gets the same sound again, and the surer one is used.
///
/// The caller owns the microphone and feeds `tapBlock`. Shared by calls and
/// dictation. Apple ends a recognizer by itself now and then (a minute is up,
/// nothing said for a while, an error); as long as the turn goes on, it's
/// started again and the words so far are kept.
@MainActor
final class SpeechEars {
    final class Ear {
        let locale: String
        let recognizer: SFSpeechRecognizer
        var task: (any EarTask)?
        var request: (any EarSink)?
        /// Apple's newer recognizer is the one listening (NewerSpeech).
        var newer = false
        /// How often that failed; after two the usual one takes over.
        var newerMisses = 0
        var heard = HeardText()
        /// What it wrote the first time, while it hears the turn once more.
        var firstLook: (heard: HeardText, sure: [Float], others: [String])?
        var text: String { heard.text.isEmpty ? firstLook?.heard.text ?? "" : heard.text }
        /// How sure it was, 0 to 1, from its final results.
        var sure: [Float] = []
        /// What else it may have been, from its final results.
        var others: [String] = []
        var confidence: Float? { sure.isEmpty ? nil : sure.reduce(0, +) / Float(sure.count) }
        /// How much voice there had been when it last wrote something new.
        var voiceAt = 0.0
        var latest = ""
        /// It had its go at this turn.
        var tried = false
        /// Failures in a row, right after starting.
        var misses = 0
        var startedAt = Date()
        /// Where in the turn's sound it started, and how much voice there was.
        var from = 0
        var voiceBefore = 0.0
        /// Words came since it was last started.
        var wrote = false
        /// Goes up with every start, so an old one's late answer is ignored.
        var go = 0
        init(locale: String, recognizer: SFSpeechRecognizer) {
            self.locale = locale
            self.recognizer = recognizer
        }
    }

    /// The likeliest language first.
    private(set) var ears: [Ear] = []
    private let feed = EarFeed()
    private var live = 0
    private var onChange: @MainActor () -> Void = {}
    private var closing = false
    private(set) var allDone = false
    private var watch: Task<Void, Never>?
    /// Asked, in a pause, how sure it is, before it's trusted.
    private var asking = false
    private var askedAt = 0
    /// Another language is catching up on what was already said.
    private(set) var catchingUp = false
    /// Every language had its go and none wrote a word: the likeliest one
    /// listens on the phone itself now, where it can.
    private(set) var rescued = false
    /// The last thing a recognizer said was wrong, for the crash log.
    private(set) var lastError: String?

    /// Surer than this is right: English heard as English is 0.6 to 1, and
    /// English heard as Thai 0 to 0.35 (measured Dec 25 2026).
    static let sureEnough: Float = 0.6
    /// Below this some words are probably wrong: clear English is 0.9 and
    /// more, English with a Thai accent mostly 0.3 to 0.8.
    static let clear: Float = 0.8
    /// The language that was last heard for sure; it needs no second look
    /// in the middle of a turn.
    private static var trusted: String?
    static func forget() { trusted = nil }

    /// Recognizers for these locales that the phone has and can use now.
    static func recognizers(_ locales: [String]) -> [(locale: String, recognizer: SFSpeechRecognizer)] {
        NewerSpeech.shared.getReady()
        return locales.compactMap { id in SFSpeechRecognizer(locale: Locale(identifier: id)).map { (id, $0) } }
    }

    /// What Apple is told the speech is. "Search" understands an accent
    /// better: with a Thai one 16 to 38 of 100 English words are wrong,
    /// against 18 to 42 for "dictation" (110 recordings, Dec 26 2026), and as
    /// few in clear English. It writes no full stops, which a call can do
    /// without. In the message box they matter, so that starts with
    /// dictation, and what isn't clear is heard once more as a search.
    private let talk: Bool
    private var secondLook = false

    /// `first` is the language to listen in to begin with; `talk`: a call,
    /// not something to be written.
    init(_ recognizers: [(locale: String, recognizer: SFSpeechRecognizer)], first: String, talk: Bool) {
        self.talk = talk
        let all = recognizers.filter { $0.recognizer.isAvailable || NewerSpeech.shared.kit(for: $0.locale) != nil }.map { Ear(locale: $0.locale, recognizer: $0.recognizer) }
        let code = first.prefix(2)
        ears = all.filter { $0.locale.prefix(2) == code } + all.filter { $0.locale.prefix(2) != code }
    }

    var isEmpty: Bool { ears.isEmpty }
    var count: Int { ears.count }
    /// Seconds since there was a voice in the microphone, nil before the first.
    var quietFor: Double? { feed.quietFor }
    /// You've talked for a few seconds, and not one word was recognized.
    var deaf: Bool { feed.voice > 3 && ears.allSatisfy(\.text.isEmpty) }
    var hasSound: Bool { feed.hasSound }
    /// Seconds of voice heard so far.
    var voice: Double { feed.voice }

    /// Feeds the recognizer; also reports the loudness about twenty times a second.
    func tapBlock(level: (@Sendable (Float) -> Void)? = nil) -> AVAudioNodeTapBlock {
        Self.feeder(feed, level: level)
    }

    private nonisolated static func feeder(_ feed: EarFeed, level: (@Sendable (Float) -> Void)?) -> AVAudioNodeTapBlock {
        var count = 0
        return { buffer, _ in
            let n = Int(buffer.frameLength)
            let loud = buffer.floatChannelData.map { loudness(UnsafeBufferPointer(start: $0[0], count: n)) } ?? 0
            feed.take(buffer, level: loud)
            guard let level else { return }
            count += 1
            // The phone decides how big a buffer is: every second one when
            // they're small, every one when they're not.
            if n >= 2048 || count % 2 == 0 { level(loud) }
        }
    }

    /// 0 for a quiet room (-52 dB or less), 1 for a loud voice (-12 dB), in
    /// even steps to the ear. The same scale as the website (js/voice.js).
    nonisolated static func loudness(_ samples: UnsafeBufferPointer<Float>) -> Float {
        guard !samples.isEmpty else { return 0 }
        var sum: Float = 0
        for v in samples { sum += v * v }
        let db = 10 * log10(max(1e-10, sum / Float(samples.count)))
        return min(1, max(0, (db + 52) / 40))
    }

    /// Start recognising. `onChange` runs on the main actor after there are
    /// new words, or when it's all done.
    func start(onChange: @escaping @MainActor () -> Void) {
        self.onChange = onChange
        Self.doubt = nil
        begin(0, from: 0)
        watch = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(200))
                guard !Task.isCancelled, let self, !self.closing else { return }
                self.look()
            }
        }
    }

    /// Is the right language listening?
    private func look() {
        guard ears.indices.contains(live), !asking else { return }
        let ear = ears[live], quiet = feed.quietFor ?? 0
        if quiet < 0.4 { catchingUp = false }
        if !ear.text.isEmpty, !stalled, feed.whole, feed.voice - ear.voiceAt > 2.5 {
            stalled = true
            startOver(ear, at: live)
        } else if ear.text.isEmpty {
            // You said something and it wrote nothing.
            guard feed.voice > 0.3, quiet > 1.5 || feed.voice > 3, -ear.startedAt.timeIntervalSinceNow > (ear.newer ? 3 : 1.5) else { return }
            if ear.newer { useUsual(ear); return }
            if let next = untried { move(to: next) } else if !rescued { rescue() }
        } else if ears.count > 1, ear.locale != Self.trusted, untried != nil, quiet > 0.8 {
            // The first pause: ask how sure it is. What you say meanwhile is
            // kept and heard after.
            asking = true
            askedAt = feed.mark
            feed.set(nil)
            ear.request?.endAudio()
            let go = ear.go
            Task { [weak self, weak ear] in
                try? await Task.sleep(for: .milliseconds(ear?.newer == true ? 2000 : 1200))
                guard let self, let ear, self.asking, ear.go == go else { return }
                self.answered(ear)
            }
        }
    }

    private var untried: Int? { feed.whole ? ears.firstIndex { !$0.tried } : nil }
    /// A word or two sounds like something in any language, so it has to be
    /// surer ("yeah" is แย่อ่ะ to the Thai recognizer, at 0.67).
    private func isSure(_ ear: Ear) -> Bool {
        let letters = ear.text.filter(\.isLetter).count, c = ear.confidence ?? 0
        if SpeechLanguages.isEnglish(ear.text, locale: ear.locale, confidence: c, among: ears.map(\.locale)) { return true }
        return letters > 0 && c >= (letters < 14 ? 0.8 : Self.sureEnough)
    }

    /// Hands the turn, from its start, to another language.
    private func move(to i: Int) {
        let old = ears[live]
        old.go += 1
        old.task?.cancel()
        old.heard.close()
        live = i
        catchingUp = true
        begin(i, from: 0)
        if closing { ears[i].request?.endAudio() }
    }

    private func begin(_ i: Int, from mark: Int) {
        guard ears.indices.contains(i) else { return }
        let ear = ears[i]
        ear.go += 1
        let go = ear.go
        ear.startedAt = Date()
        ear.tried = true
        ear.wrote = false
        ear.from = mark
        ear.voiceBefore = mark == 0 ? 0 : feed.voice
        ear.voiceAt = feed.voice
        let hears: @MainActor (Got) -> Void = { [weak self, weak ear] got in
            guard let self, let ear, ear.go == go, self.ears.contains(where: { $0 === ear }) else { return }
            self.took(got, by: ear, at: i)
        }
        ear.newer = false
        if #available(iOS 26.0, macOS 26.0, *), !rescued, !secondLook, ear.newerMisses < 2, let kit = NewerSpeech.shared.kit(for: ear.locale) {
            let n = NewerEar(kit, hears)
            ear.newer = true
            ear.request = n
            ear.task = n
            feed.replay(into: n, from: mark)
            return
        }
        let r = SFSpeechAudioBufferRecognitionRequest()
        r.shouldReportPartialResults = true
        r.addsPunctuation = true
        r.taskHint = talk || secondLook ? .search : .dictation
        if rescued, ear.recognizer.supportsOnDeviceRecognition { r.requiresOnDeviceRecognition = true }
        ear.request = r
        ear.task = ear.recognizer.recognitionTask(with: r, resultHandler: Self.handler(hears))
        feed.replay(into: r, from: mark)
    }

    /// The newer recognizer wrote nothing though you talked: the usual one
    /// hears the turn again from its start.
    private func useUsual(_ ear: Ear) {
        ear.newerMisses = 2
        ear.task?.cancel()
        begin(live, from: 0)
    }

    private func took(_ got: Got, by ear: Ear, at i: Int) {
        if let t = got.text, !t.isEmpty {
            if t != ear.latest { ear.latest = t; ear.voiceAt = feed.voice }
            ear.heard.add(t, ended: got.ended || got.final)
            ear.misses = 0
            ear.wrote = true
        }
        if got.final, let c = got.confidence {
            ear.sure.append(c)
            if c < Self.clear { ear.others += got.others }
        }
        if let e = got.error {
            lastError = e
            if ear.newer { ear.newerMisses += 1 }
        }
        guard got.final || got.error != nil else { onChange(); return }
        ear.go += 1
        if asking { answered(ear) } else if closing { settle() } else { again(ear, at: i, failed: got.error != nil) }
        onChange()
    }

    /// Apple ended it in the middle of the turn.
    private func again(_ ear: Ear, at i: Int, failed: Bool) {
        feed.set(nil)
        // Nothing written from this stretch though you talked: hear it again.
        let from = !ear.wrote && feed.whole && feed.voice - ear.voiceBefore > 0.3 ? ear.from : feed.mark
        ear.heard.close()
        // One that fails straight away, over and over, isn't coming back
        // (no connection, say).
        if failed, -ear.startedAt.timeIntervalSinceNow < 1.5 { ear.misses += 1 }
        guard ear.misses < 4 else {
            if let next = untried { move(to: next) } else if !rescued { rescue() } else { allDone = true }
            return
        }
        guard ear.misses > 0 else { begin(i, from: from); return }
        let go = ear.go
        Task { [weak self, weak ear] in
            try? await Task.sleep(for: .milliseconds(120 * (ear?.misses ?? 1)))
            guard let self, let ear, ear.go == go, self.ears.contains(where: { $0 === ear }) else { return }
            self.begin(i, from: from)
            if self.closing { ear.request?.endAudio() }
        }
    }

    /// In a pause it said how sure it is: it goes on, or another language
    /// gets the turn.
    private func answered(_ ear: Ear) {
        asking = false
        guard !closing else { settle(); return }
        if !isSure(ear), let next = untried { move(to: next); return }
        if isSure(ear) { Self.trusted = ear.locale }
        ear.task?.cancel()
        ear.heard.close()
        begin(live, from: askedAt)
    }

    /// The turn is over and the recognizer has finished: that's it when it's
    /// sure, or else another language hears it too.
    private func settle() {
        guard !allDone, ears.indices.contains(live) else { return }
        // Hearing it once more was cut off: what it wrote the first time is
        // whole, and what it had now may not be.
        let ear = ears[live]
        if let first = ear.firstLook, ear.confidence == nil, secondLook || ear.text.count < first.heard.text.count {
            (ear.heard, ear.sure, ear.others) = first
        }
        if ear.newer, ear.newerMisses > 0, ear.text.isEmpty, feed.whole, feed.voice > 0.2 {
            useUsual(ear)
            ear.request?.endAudio()
            giveUp(after: 1800)
            return
        }
        if !secondLook, !ears.contains(where: isSure), feed.voice > 0.2 || !ears[live].text.isEmpty, let next = untried {
            move(to: next)
            giveUp(after: 1800)
            return
        }
        if let best = ears.first(where: isSure) {
            Self.trusted = best.locale
            SpeechLanguages.lastSpoken = best.locale
        }
        if let i = lookAgain { hearAgain(i); return }
        if let i = picked { Self.doubt = Doubt(ears[i].text, sure: ears[i].confidence, others: ears[i].others, in: ears[i].locale, among: ears.map(\.locale)) }
        allDone = true
    }

    private var picked: Int? {
        let best = best(preferred: SpeechLanguages.lastSpoken ?? "")
        return ears.firstIndex { $0.locale == best?.locale }
    }

    /// For the message box: the recognizer whose words aren't clear enough,
    /// once a turn and only for something short, since the full stops go.
    private var lookAgain: Int? {
        guard !talk, !secondLook, feed.whole, let i = picked, !ears[i].newer, (ears[i].confidence ?? 1) < Self.clear,
              SpeechLanguages.script(forLanguage: ears[i].locale) == .latin,
              ears[i].text.split(separator: " ").count <= Self.short else { return nil }
        return i
    }
    private static let short = 25

    private func hearAgain(_ i: Int) {
        secondLook = true
        let ear = ears[i]
        ear.firstLook = (ear.heard, ear.sure, ear.others)
        ear.heard = HeardText()
        ear.sure = []
        ear.others = []
        live = i
        begin(i, from: 0)
        ear.request?.endAudio()
        giveUp(after: 1800)
    }

    /// What was heard last when some of the words are probably wrong, for the
    /// AI to work out what was meant.
    @MainActor
    struct Doubt {
        let text: String
        /// What else it may have been.
        let others: [String]
        /// English from someone who also speaks Thai.
        let thaiAccent: Bool

        init?(_ text: String, sure: Float?, others: [String], in locale: String, among locales: [String]) {
            guard !text.isEmpty, (sure ?? 0) < SpeechEars.clear else { return nil }
            self.text = text
            self.others = Array(others.filter { $0 != text }.prefix(3))
            thaiAccent = locale.hasPrefix("en") && locales.contains { $0.hasPrefix("th") }
        }

        var note: String {
            " This message was spoken, and the phone wasn't sure of the words: some were probably misheard as words that sound alike."
                + (thaiAccent ? " They may speak English with a Thai accent, where r and l, th and d or t, v and w, sh and ch sound the same and the last sounds of a word are often dropped, so \"pie\" can be \"price\" and \"lice\" can be \"rice\"." : "")
                + (others.isEmpty ? "" : " It could also have been: " + others.map { "\"\($0)\"" }.joined(separator: " or ") + ".")
                + " Work out what they most likely said from this and the conversation, and answer that, without mentioning it. If you really can't tell, ask one short question about the part you missed."
        }
    }
    private(set) static var doubt: Doubt?

    /// The next message was typed, not heard: there's nothing unsure about it.
    static func typed() { doubt = nil }

    /// For the AI on a call. Nothing when the words were clear.
    static var note: String { doubt?.note ?? "" }

    /// For the AI about a message from the message box: only when what the
    /// mic wrote is still in it as it was.
    static func note(in message: String) -> String {
        guard let doubt, message.contains(doubt.text) else { return "" }
        return doubt.note
    }

    /// A recognizer that never says it's done doesn't hold up the answer.
    private func giveUp(after ms: Int) {
        guard ears.indices.contains(live) else { return }
        let ear = ears[live], go = ear.go
        Task { [weak self, weak ear] in
            try? await Task.sleep(for: .milliseconds(ms))
            guard let self, let ear, ear.go == go, self.closing, !self.allDone else { return }
            ear.go += 1
            ear.task?.cancel()
            self.settle()
            self.onChange()
        }
    }

    /// It wrote some words and then no more while you went on talking (seen
    /// once in 110 recordings): it hears the turn again from the start. What
    /// it wrote stays until there's more.
    private func startOver(_ ear: Ear, at i: Int) {
        ear.task?.cancel()
        ear.firstLook = (ear.heard, ear.sure, ear.others)
        ear.heard = HeardText()
        ear.sure = []
        ear.others = []
        catchingUp = true
        begin(i, from: 0)
    }
    /// Only once a turn.
    private var stalled = false

    private func rescue() {
        rescued = true
        for ear in ears { ear.go += 1; ear.task?.cancel(); ear.misses = 0 }
        live = 0
        begin(0, from: 0)
        if closing { ears[0].request?.endAudio() }
    }

    /// The best guess so far, or the final pick once it's all done.
    func best(preferred: String) -> (locale: String, text: String)? {
        SpeechLanguages.pick(ears.map { ($0.locale, $0.text, $0.confidence) }, preferred: preferred)
    }

    /// What was heard in each language, whichever is picked.
    var everything: [String] { ears.map(\.text).filter { !$0.isEmpty } }

    /// No more audio: what was heard is finished, and checked when it's
    /// unsure. `allDone` says when; it takes a moment.
    func endAudio() {
        guard !closing else { return }
        closing = true
        watch?.cancel()
        guard ears.indices.contains(live) else { allDone = true; return }
        feed.set(nil)
        // Nothing was said: nothing to wait for.
        if ears.allSatisfy(\.text.isEmpty), feed.voice < 0.2 {
            ears[live].go += 1
            ears[live].task?.cancel()
            allDone = true
            return
        }
        ears[live].request?.endAudio()
        giveUp(after: ears[live].newer ? 1700 : 1200)
    }

    func cancel() {
        closing = true
        watch?.cancel()
        feed.set(nil)
        for ear in ears { ear.go += 1; ear.task?.cancel() }
        ears = []
    }

    struct Got: Sendable {
        var text: String?
        var ended = false, final = false
        var error: String?
        var confidence: Float?
        var others: [String] = []
    }

    private nonisolated static func handler(_ onMain: @escaping @MainActor (Got) -> Void)
        -> (SFSpeechRecognitionResult?, Error?) -> Void {
        { result, error in
            var got = Got(text: result?.bestTranscription.formattedString)
            got.final = result?.isFinal ?? false
            // Comes with the last words before a pause.
            got.ended = result?.speechRecognitionMetadata != nil
            got.error = error.map { let e = $0 as NSError; return "\(e.domain) \(e.code)" }
            // Only a final result carries confidences.
            if got.final, let segs = result?.bestTranscription.segments, !segs.isEmpty {
                got.confidence = segs.map(\.confidence).reduce(0, +) / Float(segs.count)
                got.others = (result?.transcriptions ?? []).dropFirst().prefix(3).map(\.formattedString)
            }
            Task { @MainActor in onMain(got) }
        }
    }
}
