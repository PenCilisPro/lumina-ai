import AVFoundation
import Foundation
import NaturalLanguage
import Speech

/// Which languages the phone can listen in and talk back in, and how to
/// tell them apart. Used by calls (VoiceCall) and the composer's mic
/// (Dictation). Self-contained on purpose, so the main Lumina app can copy
/// it for its own mic and calls.
///
/// How "Automatic" works: Apple's recognizer listens in one language at a
/// time, so up to `maxAtOnce` recognizers (one per language) hear the same
/// audio, and `pick` takes the one that was surer of what it heard. Which
/// languages: the ones picked under "Languages for Automatic", or else the
/// phone's own languages (Settings > General > Language & Region) plus
/// English. More than three at once isn't reliable: each one is its own
/// stream to Apple, which limits how many a phone may run.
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
        let options = heard.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard let first = options.first else { return nil }
        guard options.count > 1 else { return (first.locale, first.text) }
        let latinCodes = options.map(\.locale).filter { script(forLanguage: $0) == .latin }.map { String($0.prefix(2)) }
        func score(_ o: (locale: String, text: String, confidence: Float?)) -> Float {
            var s = o.confidence ?? 0.5
            let own = share(o.text, in: script(forLanguage: o.locale))
            if own >= 0.3 { s += 0.08 } else { s -= 0.15 }
            if script(forLanguage: o.locale) == .latin, latinCodes.count > 1 {
                let r = NLLanguageRecognizer()
                r.languageConstraints = latinCodes.map { NLLanguage(rawValue: $0) }
                r.processString(o.text)
                if r.dominantLanguage?.rawValue == String(o.locale.prefix(2)) { s += 0.06 }
            }
            if o.locale.prefix(2) == preferred.prefix(2) { s += 0.04 }
            return s
        }
        let best = options.max { score($0) < score($1) }!
        return (best.locale, best.text)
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

    var text: String { (kept + [now]).filter { !$0.isEmpty }.joined(separator: " ") }

    mutating func add(_ words: String, ended end: Bool) {
        let t = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        let a = Self.letters(now), b = Self.letters(t)
        // The whole turn again, the way a recognizer that never starts over
        // writes it.
        if !kept.isEmpty {
            let all = Self.letters(text)
            if b.count * 10 >= all.count * 7, Self.overlap(all, b) >= 0.6 {
                kept = []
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
/// buffer to the recognizers of the moment, and notices when you're talking.
final class EarFeed: @unchecked Sendable {
    private let lock = NSLock()
    private var requests: [Int: SFSpeechAudioBufferRecognitionRequest] = [:]
    private var floor: Float = 0.3
    private var lastVoice: Date?
    private var talked = 0.0
    private var any = false

    func set(_ i: Int, _ r: SFSpeechAudioBufferRecognitionRequest?) {
        lock.lock(); defer { lock.unlock() }
        requests[i] = r
    }

    func take(_ buffer: AVAudioPCMBuffer, level: Float) {
        lock.lock()
        let all = Array(requests.values)
        any = true
        // The room's own noise: down at once, up slowly.
        floor = level < floor ? level : floor + (level - floor) * 0.01
        if level > max(0.22, floor + 0.2) {
            lastVoice = Date()
            talked += Double(buffer.frameLength) / max(1, buffer.format.sampleRate)
        }
        lock.unlock()
        for r in all { r.append(buffer) }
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

/// Several recognizers, one per language, hearing the same audio. The
/// caller owns the microphone and feeds `tapBlock`; this keeps each
/// recognizer's words and how sure it was. Shared by calls and dictation.
/// Apple ends a recognizer by itself now and then (a minute is up, nothing
/// said for a while, an error); as long as the turn goes on, it's started
/// again and the words so far are kept.
@MainActor
final class SpeechEars {
    final class Ear {
        let locale: String
        let recognizer: SFSpeechRecognizer
        var task: SFSpeechRecognitionTask?
        var request: SFSpeechAudioBufferRecognitionRequest?
        var heard = HeardText()
        var text: String { heard.text }
        /// How sure it was, 0 to 1, from its final results.
        var sure: [Float] = []
        var confidence: Float? { sure.isEmpty ? nil : sure.reduce(0, +) / Float(sure.count) }
        var done = false
        /// Failures in a row, right after starting.
        var misses = 0
        var startedAt = Date()
        /// Goes up with every start, so an old one's late answer is ignored.
        var go = 0
        init(locale: String, recognizer: SFSpeechRecognizer) {
            self.locale = locale
            self.recognizer = recognizer
        }
    }

    private(set) var ears: [Ear] = []
    private let feed = EarFeed()
    private var onChange: @MainActor () -> Void = {}
    private var closing = false
    private var watch: Task<Void, Never>?
    /// You've been talking and nothing came back: only the likeliest
    /// language is listened for now, on the phone itself where it can.
    private(set) var rescued = false
    /// The last thing a recognizer said was wrong, for the crash log.
    private(set) var lastError: String?

    /// Recognizers for these locales that the phone has and can use now.
    static func recognizers(_ locales: [String]) -> [(locale: String, recognizer: SFSpeechRecognizer)] {
        locales.compactMap { id in SFSpeechRecognizer(locale: Locale(identifier: id)).map { (id, $0) } }
    }

    init(_ recognizers: [(locale: String, recognizer: SFSpeechRecognizer)]) {
        ears = recognizers.filter { $0.recognizer.isAvailable }.map { Ear(locale: $0.locale, recognizer: $0.recognizer) }
    }

    var isEmpty: Bool { ears.isEmpty }
    var count: Int { ears.count }
    var allDone: Bool { ears.allSatisfy(\.done) }
    /// Seconds since there was a voice in the microphone, nil before the first.
    var quietFor: Double? { feed.quietFor }
    /// You've talked for a few seconds, and not one word was recognized.
    var deaf: Bool { feed.voice > 3 && ears.allSatisfy(\.text.isEmpty) }
    var hasSound: Bool { feed.hasSound }
    /// Seconds of voice heard so far.
    var voice: Double { feed.voice }

    /// Feeds every recognizer; also reports the loudness about twenty times a second.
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

    /// Start recognising. `onChange` runs on the main actor after any
    /// recognizer has new words, or has given up.
    func start(onChange: @escaping @MainActor () -> Void) {
        self.onChange = onChange
        for i in ears.indices { begin(i) }
        watch = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(500))
                guard !Task.isCancelled, let self, !self.closing else { return }
                if self.deaf, !self.rescued { self.rescue(); return }
            }
        }
    }

    private func begin(_ i: Int) {
        guard ears.indices.contains(i), !closing else { return }
        let ear = ears[i]
        let r = SFSpeechAudioBufferRecognitionRequest()
        r.shouldReportPartialResults = true
        r.addsPunctuation = true
        r.taskHint = .dictation
        if rescued, ear.recognizer.supportsOnDeviceRecognition { r.requiresOnDeviceRecognition = true }
        ear.go += 1
        let go = ear.go
        ear.request = r
        ear.startedAt = Date()
        ear.done = false
        feed.set(i, r)
        ear.task = ear.recognizer.recognitionTask(with: r, resultHandler: Self.handler { [weak self, weak ear] got in
            guard let self, let ear, ear.go == go, self.ears.contains(where: { $0 === ear }) else { return }
            self.took(got, by: ear, at: i)
        })
    }

    nonisolated(unsafe) static var log: ((String) -> Void)?
    private func took(_ got: Got, by ear: Ear, at i: Int) {
        Self.log?("\(ear.locale) go\(ear.go) \(got.final ? "FINAL" : "part")\(got.ended ? " ENDED" : "") c=\(got.confidence.map { String(format: "%.2f", $0) } ?? "-") \(got.error ?? "") | \(got.text ?? "")")
        if let t = got.text, !t.isEmpty {
            ear.heard.add(t, ended: got.ended || got.final)
            ear.misses = 0
        }
        if got.final, let c = got.confidence { ear.sure.append(c) }
        if let e = got.error { lastError = e }
        if got.final || got.error != nil {
            ear.done = true
            feed.set(i, nil)
            if !closing {
                ear.heard.close()
                // One that fails straight away, three times over, isn't
                // coming back (one too many at once, or no connection).
                if got.error != nil, -ear.startedAt.timeIntervalSinceNow < 1.5 { ear.misses += 1 }
                if ear.misses < 3 {
                    let wait = 100 * ear.misses, go = ear.go
                    ear.done = false
                    if wait == 0 { begin(i) } else {
                        Task { [weak self, weak ear] in
                            try? await Task.sleep(for: .milliseconds(wait))
                            guard let self, let ear, ear.go == go, self.ears.contains(where: { $0 === ear }) else { return }
                            self.begin(i)
                        }
                    }
                }
            }
        }
        onChange()
    }

    private func rescue() {
        rescued = true
        for (i, ear) in ears.enumerated() {
            ear.go += 1
            ear.task?.cancel()
            ear.misses = 0
            feed.set(i, nil)
            ear.done = i > 0
        }
        begin(0)
    }

    /// The best guess so far, or the final pick once every recognizer is done.
    func best(preferred: String) -> (locale: String, text: String)? {
        SpeechLanguages.pick(ears.map { ($0.locale, $0.text, $0.confidence) }, preferred: preferred)
    }

    /// What each recognizer heard, whichever is picked.
    var everything: [String] { ears.map(\.text).filter { !$0.isEmpty } }

    /// No more audio: each recognizer finishes what it heard.
    func endAudio() {
        guard !closing else { return }
        closing = true
        watch?.cancel()
        for ear in ears { ear.request?.endAudio() }
    }

    func cancel() {
        closing = true
        watch?.cancel()
        for ear in ears { ear.go += 1; ear.task?.cancel() }
        ears = []
    }

    private struct Got: Sendable {
        var text: String?
        var ended = false, final = false
        var error: String?
        var confidence: Float?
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
            }
            Task { @MainActor in onMain(got) }
        }
    }
}
