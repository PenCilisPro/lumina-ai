import AVFoundation
import NaturalLanguage
import Speech

/// Which languages the mic and calls listen in, and which one you spoke.
///
/// Apple's recognizer follows one language at a time, so on Automatic a few
/// of them hear the same audio and the turn goes with the one that was surer
/// of what it heard. The choosing (`listeningLocales`, `pick`, `segments`) is
/// Lumina Bot's, from ios-bot/LuminaBot/Core/VoiceCall.swift: change both.
enum VoiceLanguage {
    static let key = "set.voiceLanguage"
    static let auto = "auto"

    /// "auto", or the one language picked on a call.
    static var choice: String {
        get { UserDefaults.standard.string(forKey: key) ?? auto }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }

    /// The language to favour: the one picked, else what you last wrote in,
    /// else the iPhone's own.
    static func preferred(recent: String? = nil) -> String {
        if choice != auto { return choice }
        if let recent, SpeechEars.thaiShare(recent) > 0 { return "th-TH" }
        let own = Locale(identifier: Locale.preferredLanguages.first ?? "en-US")
        let code = own.language.languageCode?.identifier ?? "en"
        // "zh-Hans-CN" is "zh-CN" to the speech recognizer.
        let region = own.region?.identifier ?? (code == "th" ? "TH" : code == "en" ? "US" : nil)
        return region.map { code + "-" + $0 } ?? code
    }

    /// Every language iPhone can listen in, by name, one entry per region.
    static let all: [String] = SFSpeechRecognizer.supportedLocales().map(\.identifier)
        .map { $0.replacingOccurrences(of: "_", with: "-") }
        .sorted { name($0).localizedStandardCompare(name($1)) == .orderedAscending }

    /// "ไทย", "English (US)": in its own language, with the region.
    static func name(_ id: String) -> String {
        let l = Locale(identifier: id)
        let code = l.language.languageCode?.identifier ?? String(id.prefix(2))
        let base = (l.localizedString(forLanguageCode: code) ?? code)
        let named = base.prefix(1).uppercased() + base.dropFirst()
        guard code != "th", let region = l.region?.identifier else { return named }
        return named + " (" + region + ")"
    }
}

/// One turn of listening: the microphone, and a recognizer per language.
@MainActor
final class SpeechEars {
    /// The words so far, in whichever language looks right.
    var onHeard: (String) -> Void = { _ in }
    /// Every recognizer stopped by itself (Apple ends one after a minute, or
    /// when nothing is said for a while).
    var onStopped: () -> Void = {}
    /// The language you're most likely speaking; decides close calls.
    private(set) var language: String

    private let engine = AVAudioEngine()
    private var recognizers: [(locale: String, recognizer: SFSpeechRecognizer)] = []
    private var ears: [Ear] = []
    private var tapInstalled = false

    private final class Ear {
        let locale: String
        let recognizer: SFSpeechRecognizer
        let request = SFSpeechAudioBufferRecognitionRequest()
        var task: SFSpeechRecognitionTask?
        var text = ""
        /// How sure it was, 0 to 1, from its final result.
        var confidence: Float?
        var done = false
        init(locale: String, recognizer: SFSpeechRecognizer) {
            self.locale = locale
            self.recognizer = recognizer
            request.shouldReportPartialResults = true
            request.addsPunctuation = true
        }
    }

    init(language: String, auto: Bool) {
        self.language = language
        use(language: language, auto: auto)
    }

    func use(language: String, auto: Bool) {
        self.language = language
        recognizers = Self.listeningLocales(preferred: language, auto: auto).compactMap { id in
            SFSpeechRecognizer(locale: Locale(identifier: id)).map { (id, $0) }
        }
    }

    var available: Bool { recognizers.contains { $0.recognizer.isAvailable } }

    /// Asks for the microphone and speech recognition the first time.
    static func allowed() async -> Bool {
        let speech = await askSpeech()
        let mic = await AVAudioApplication.requestRecordPermission()
        return speech == .authorized && mic
    }

    /// Starts a turn. The audio session is the caller's.
    func start() throws {
        stop()
        let turn = recognizers.filter { $0.recognizer.isAvailable }.map { Ear(locale: $0.locale, recognizer: $0.recognizer) }
        ears = turn
        let input = engine.inputNode
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0), block: Self.feeder(turn.map(\.request)))
        tapInstalled = true
        engine.prepare()
        do { try engine.start() } catch { stop(); throw error }
        for ear in turn {
            ear.task = ear.recognizer.recognitionTask(with: ear.request, resultHandler: Self.handler { [weak self, weak ear] text, final, failed, confidence in
                guard let self, let ear, self.ears.contains(where: { $0 === ear }) else { return }
                if let text, !text.isEmpty {
                    ear.text = text
                    if let best = self.best { self.onHeard(best.text) }
                }
                if final || failed {
                    ear.done = true
                    if final { ear.confidence = confidence }
                    if self.tapInstalled, self.ears.allSatisfy(\.done) { self.onStopped() }
                }
            })
        }
    }

    private var best: (locale: String, text: String)? {
        Self.pick(ears.map { ($0.locale, $0.text, $0.confidence) }, preferred: language)
    }

    /// Ends the turn: the recognizers get a moment to finish (that's when
    /// each says how sure it is), then the one that heard you right is used.
    func finish() async -> String {
        closeMic()
        for _ in 0..<9 where ears.count > 1 && !ears.allSatisfy(\.done) {
            try? await Task.sleep(for: .milliseconds(100))
        }
        let picked = best
        stop()
        if let l = picked?.locale { language = l }
        return (picked?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func stop() {
        closeMic()
        for ear in ears { ear.task?.cancel() }
        ears = []
    }

    /// The mic off and the audio ended; the recognizers may still finish.
    private func closeMic() {
        if engine.isRunning { engine.stop() }
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        for ear in ears { ear.request.endAudio() }
    }

    /// Built outside the main actor: the audio engine calls it on its own thread.
    private nonisolated static func feeder(_ reqs: [SFSpeechAudioBufferRecognitionRequest]) -> AVAudioNodeTapBlock {
        { buffer, _ in for req in reqs { req.append(buffer) } }
    }

    /// Speech recognition calls back on its own queue; hop to the main actor.
    private nonisolated static func handler(_ onMain: @escaping @MainActor (String?, Bool, Bool, Float?) -> Void)
        -> (SFSpeechRecognitionResult?, Error?) -> Void {
        { result, error in
            let text = result?.bestTranscription.formattedString
            let final = result?.isFinal ?? false
            let failed = error != nil
            // Only a final result carries confidences.
            var confidence: Float? = nil
            if final, let segs = result?.bestTranscription.segments, !segs.isEmpty {
                confidence = segs.map(\.confidence).reduce(0, +) / Float(segs.count)
            }
            Task { @MainActor in onMain(text, final, failed, confidence) }
        }
    }

    private nonisolated static func askSpeech() async -> SFSpeechRecognizerAuthorizationStatus {
        await withCheckedContinuation { c in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) }
        }
    }

    // MARK: - From Lumina Bot's VoiceCall (PR 61)

    /// The languages a call listens in: the one picked, or in Automatic the
    /// one you spoke last plus the other of Thai and English.
    nonisolated static func listeningLocales(preferred: String, auto: Bool) -> [String] {
        guard auto else { return [preferred] }
        let code = String(preferred.prefix(2)).lowercased()
        if code == "th" { return ["th-TH", "en-US"] }
        if code == "en" { return [preferred, "th-TH"] }
        return [preferred, "en-US"]
    }

    /// Which recognizer heard you right: the one that was surer (Apple's
    /// confidence, from its final result), nudged by the script it wrote in
    /// (a Thai recognizer that heard Thai writes Thai letters; given English
    /// it mostly writes Latin words) and, on a close call, the language you
    /// spoke last. Mixed Thai and English goes to Thai, which keeps the
    /// English words as they were said.
    nonisolated static func pick(_ heard: [(locale: String, text: String, confidence: Float?)],
                                 preferred: String) -> (locale: String, text: String)? {
        let options = heard.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard let first = options.first else { return nil }
        guard options.count > 1 else { return (first.locale, first.text) }
        func score(_ o: (locale: String, text: String, confidence: Float?)) -> Float {
            var s = o.confidence ?? 0.5
            let thai = thaiShare(o.text)
            if o.locale.hasPrefix("th") {
                s += thai >= 0.3 ? 0.08 : -0.15
            } else if thai > 0 {
                s -= 0.2   // a non-Thai recognizer never writes Thai letters for real
            }
            if o.locale.prefix(2) == preferred.prefix(2) { s += 0.04 }
            return s
        }
        let best = options.max { score($0) < score($1) }!
        return (best.locale, best.text)
    }

    /// The share of letters in Thai script, 0 to 1.
    nonisolated static func thaiShare(_ text: String) -> Double {
        var thai = 0, letters = 0
        for u in text.unicodeScalars where CharacterSet.letters.contains(u) {
            letters += 1
            if (0x0E00...0x0E7F).contains(u.value) { thai += 1 }
        }
        return letters == 0 ? 0 : Double(thai) / Double(letters)
    }

    /// A reply split where its language changes: Thai (English words inside
    /// a Thai sentence stay with it, as a Thai speaker would say them) and
    /// English or other Latin-script sentences. Each stretch is read in a
    /// voice for its language, so Thai is never read by an English voice.
    nonisolated static func segments(_ text: String, fallback: String) -> [(text: String, lang: String)] {
        enum Kind { case thai, latin, other }
        func kind(_ word: Substring) -> Kind? {
            var thai = false, latin = false, other = false
            for u in word.unicodeScalars where CharacterSet.letters.contains(u) {
                if (0x0E00...0x0E7F).contains(u.value) { thai = true }
                else if u.value < 0x0250 { latin = true }
                else { other = true }
            }
            if thai { return .thai }
            if latin { return .latin }
            return other ? .other : nil   // digits and punctuation go with what's around them
        }
        var runs: [(kind: Kind, words: [Substring])] = []
        var leading: [Substring] = []   // numbers before the first word go with it
        for word in text.split(whereSeparator: \.isWhitespace) {
            guard let k = kind(word) ?? runs.last?.kind else { leading.append(word); continue }
            if runs.last?.kind == k { runs[runs.count - 1].words.append(word) }
            else { runs.append((k, leading + [word])); leading = [] }
        }
        guard runs.contains(where: { $0.kind == .thai }) else {
            return text.isEmpty ? [] : [(text, latinLanguage(text, fallback: fallback))]
        }
        // A few English words between Thai ones belong to the Thai sentence.
        for i in runs.indices where runs[i].kind == .latin && runs[i].words.count < 4 {
            let thaiBefore = i > 0 && runs[i - 1].kind == .thai
            let thaiAfter = i < runs.count - 1 && runs[i + 1].kind == .thai
            if thaiBefore || thaiAfter { runs[i].kind = .thai }
        }
        var merged: [(kind: Kind, words: [Substring])] = []
        for r in runs {
            if merged.last?.kind == r.kind { merged[merged.count - 1].words += r.words } else { merged.append(r) }
        }
        return merged.map { r in
            let t = r.words.joined(separator: " ")
            switch r.kind {
            case .thai: return (t, "th")
            case .latin: return (t, latinLanguage(t, fallback: fallback))
            case .other: return (t, NLLanguageRecognizer.dominantLanguage(for: t)?.rawValue ?? fallback)
            }
        }
    }

    /// English, unless the call's own language is another Latin-script one
    /// (Spanish, German...) and the text reads like it. Short lines often
    /// look like Dutch or Catalan to a detector, so nothing else is allowed.
    private nonisolated static func latinLanguage(_ text: String, fallback: String) -> String {
        guard fallback != "en", fallback != "th" else { return "en" }
        let r = NLLanguageRecognizer()
        r.languageConstraints = [.english, NLLanguage(rawValue: fallback)]
        r.processString(text)
        return r.dominantLanguage?.rawValue ?? "en"
    }
}
