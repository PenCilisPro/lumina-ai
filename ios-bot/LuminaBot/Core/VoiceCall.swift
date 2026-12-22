import Foundation
import AVFoundation
import Speech
import NaturalLanguage
import Observation

/// A voice call with the companion, all on the phone: Apple's speech
/// recognition turns what you say into text, the reply comes from /api/chat
/// like any message (it lands in the chat too), and the phone's voices read
/// it out. Then it listens again. A pause of about a second ends your turn;
/// tapping the companion while it talks cuts it off.
///
/// Automatic (Settings > Calls): Apple's recognizer can't follow Thai and
/// English at once, so two recognizers listen to the same audio, one Thai
/// and one English, and the turn goes with the one that was surer of what
/// it heard. Nothing to switch mid-call. With a fixed language it listens
/// in that one only. Replies are read stretch by stretch: Thai in a Thai
/// voice, English sentences in an English voice. In a group call each
/// companion's line is queued and read in turn, each in its own voice, and
/// the call listens again once the whole round has been read.
@MainActor
@Observable
final class VoiceCall: NSObject {
    enum Phase: Equatable {
        case starting, listening, thinking, speaking, ended
        case failed(String)
    }

    private(set) var phase: Phase = .starting
    /// What you're saying, live.
    private(set) var heard = ""
    /// What the companion is saying.
    private(set) var saying = ""
    private(set) var startedAt = Date()
    /// How loud your voice is, about 0 to 1, while it listens. For the
    /// sound wave on the Dynamic Island.
    private(set) var level: Float = 0
    /// Muting while the turn is being decided lets that turn go through.
    var muted = false { didSet { if muted { if deciding == nil { stopListening() } } else { resumeListening() } } }

    /// The Face ID lock covers the call: the mic is off and nobody talks,
    /// until it's unlocked and the call picks up where it was.
    var held = false {
        didSet {
            guard held != oldValue, phase != .ended, !DemoMode.isOn else { return }
            if held {
                if phase == .speaking { synth.pauseSpeaking(at: .immediate) }
                if deciding == nil { stopListening() }
            } else if phase == .speaking {
                synth.continueSpeaking()
            } else if phase == .thinking, !queue.isEmpty {
                let next = queue.removeFirst()
                speak(next.text, as: next.speaker)
            } else if phase == .listening {
                listen()
            }
        }
    }

    /// Who is talking right now (a companion id).
    private(set) var speaker: String
    /// Set by the call screen while a group round is still being written,
    /// so the call waits for the rest instead of listening.
    var moreComing = false { didSet { if !moreComing, oldValue, phase == .thinking, queue.isEmpty { listen() } } }

    /// Sends what you said; set by the call screen.
    var onUtterance: (String) -> Void = { _ in }

    /// The language you spoke last, like "th-TH" (in Automatic, what was
    /// detected). Changes when you pick one on the call or say "speak
    /// English" / "พูดภาษาไทย".
    private(set) var language: String
    /// Listening for Thai and English at once.
    private(set) var auto: Bool
    /// From Settings > Sound.
    var speed: Double = 1
    var volume: Double = 1
    var haptics = true
    /// A Ringtone id to ring while the call connects, or nil (call sounds off).
    var ringtone: String? = nil
    private var queue: [(text: String, speaker: String)] = []
    private let engine = AVAudioEngine()
    private let synth = AVSpeechSynthesizer()
    /// One per language it listens in (two in Automatic).
    private var recognizers: [(locale: String, recognizer: SFSpeechRecognizer)] = []
    /// This turn's listeners, one per recognizer, all fed the same audio.
    private var ears: [Ear] = []
    private var silence: Task<Void, Never>?
    /// The pause ended your turn: the recognizers finish what they heard,
    /// then this picks one.
    private var deciding: Task<Void, Never>?
    private var tapInstalled = false
    /// Utterances of the line being read that haven't finished yet (a mixed
    /// Thai and English line is read as several, each in its own voice).
    private var pendingUtterances = 0

    /// One recognizer's take on this turn.
    @MainActor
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

    /// How long a pause ends your turn.
    private static let pause: Duration = .milliseconds(1300)

    init(companionID: String, language: String, auto: Bool = false) {
        self.speaker = companionID
        self.language = language
        self.auto = auto
        super.init()
        synth.delegate = self
        if ["call-ringing", "call-demo"].contains(DemoMode.screen) {
            // Still ringing: no captions yet.
        } else if DemoMode.isOn {
            phase = .speaking
            startedAt = Date().addingTimeInterval(-83)
            switch DemoMode.screen {
            case "call-auto":
                // Thai with English in it, heard without switching anything.
                language = "th-TH"
                heard = "พรุ่งนี้มี meeting กับ client กี่โมงนะ"
                saying = "สิบโมงเช้าค่ะ เป็น video call กับ Mai นะ อย่าลืมเตรียม slides ไว้ด้วย"
            case "call-thai":
                heard = "วันนี้ควรทำอะไรก่อนดี"
                saying = "เริ่มจากใบแจ้งหนี้ของใหม่ก่อนเลย ค้างมาจากเมื่อวาน ใช้แค่สิบนาที แล้วค่อยโทรหาหมอฟันตอนหกโมงเย็น"
            case "group-call":
                speaker = "nova"
                heard = "ไปยิมดีหรือพักดี"
                saying = "ฉันว่าพักเถอะ เมื่อวานเล่นขาหนักแล้ว พรุ่งนี้ค่อยไปเต็มที่"
            default:
                heard = "What should I do first today?"
                saying = "Start with Mai's invoice. It slipped from yesterday and it's a ten minute job. Then the dentist call at six."
            }
        }
    }

    // MARK: - Start and end

    func start() async {
        guard !DemoMode.isOn else { return }
        let speech = await Self.askSpeech()
        let mic = await AVAudioApplication.requestRecordPermission()
        guard speech == .authorized, mic else {
            phase = .failed(String(localized: "Calls need the microphone and speech recognition. You can turn them on for Lumina Bot in Settings."))
            return
        }
        makeRecognizers()
        guard !recognizers.isEmpty else {
            phase = .failed(String(localized: "This iPhone can't recognise that language. Pick another one in Settings > Calls."))
            return
        }
        guard recognizers.contains(where: { $0.recognizer.isAvailable }) else {
            phase = .failed(String(localized: "Speech recognition isn't available right now. Check your connection and try again."))
            return
        }
        do {
            // Not .voiceChat: its voice processing is built for two-way calls
            // and turns the phone's own playback way down, which is why
            // companions sounded so quiet. The call takes turns (the mic is
            // off while a companion talks), so it doesn't need echo cancelling.
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playAndRecord, mode: .default,
                              options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP])
            try s.setActive(true)
            Self.useSpeaker()
        } catch {
            phase = .failed(String(localized: "Couldn't start the call audio."))
            return
        }
        // Ring once, then pick up.
        if let ringtone {
            let t = Ringtone.tone(ringtone)
            Ringtone.shared.play(t.id, loop: true)
            try? await Task.sleep(for: .seconds(min(2.6, max(1.6, t.period))))
            Ringtone.shared.stop()
            guard phase == .starting else { return }
        }
        startedAt = Date()
        Feedback.callTone(start: true)
        listen()
    }

    /// The languages a call listens in: the one picked, or in Automatic the
    /// one you spoke last plus the other of Thai and English.
    nonisolated static func listeningLocales(preferred: String, auto: Bool) -> [String] {
        guard auto else { return [preferred] }
        let code = String(preferred.prefix(2)).lowercased()
        if code == "th" { return ["th-TH", "en-US"] }
        if code == "en" { return [preferred, "th-TH"] }
        return [preferred, "en-US"]
    }

    private func makeRecognizers() {
        recognizers = Self.listeningLocales(preferred: language, auto: auto).compactMap { id in
            SFSpeechRecognizer(locale: Locale(identifier: id)).map { (id, $0) }
        }
    }

    /// Listen in another language from your next sentence on. In Automatic
    /// this only says which language to favour when it's a close call.
    func switchLanguage(to id: String) {
        guard id != language else { return }
        language = id
        guard !DemoMode.isOn, !auto else { return }
        makeRecognizers()
        if phase == .listening { listen() }
    }

    /// Picked on the call: Automatic, or one language only.
    func setMode(auto on: Bool, language id: String? = nil) {
        if let id { language = id }
        auto = on
        guard !DemoMode.isOn else { return }
        makeRecognizers()
        if phase == .listening { listen() }
    }

    /// "Speak English please" or "พูดภาษาไทยหน่อย": the language you asked
    /// for, if you asked for one we can listen in.
    static func requestedLanguage(in text: String) -> String? {
        let t = text.lowercased()
        // A short request, not a sentence that happens to mention Thai food.
        guard t.split(separator: " ").count <= 8, t.count <= 60 else { return nil }
        let english = ["english", "อังกฤษ"]
        let thai = ["thai", "ภาษาไทย", "พูดไทย"]
        let asks = ["speak", "talk", "use", "switch", "in ", "พูด", "ใช้", "เปลี่ยน", "ภาษา"]
        guard asks.contains(where: { t.contains($0) }) else { return nil }
        if english.contains(where: { t.contains($0) }) { return "en-US" }
        if thai.contains(where: { t.contains($0) }) { return "th-TH" }
        return nil
    }

    /// The loudspeaker, unless headphones or a car are connected: with
    /// .playAndRecord, iPhone otherwise plays through the small earpiece.
    private static func useSpeaker() {
        let s = AVAudioSession.sharedInstance()
        let outs = s.currentRoute.outputs.map(\.portType)
        if outs.isEmpty || outs.contains(.builtInReceiver) {
            try? s.overrideOutputAudioPort(.speaker)
        }
    }

    func end() {
        Ringtone.shared.stop()
        guard phase != .ended else { return }
        if phase != .starting, !isFailed { Feedback.callTone(start: false) }
        phase = .ended
        queue = []
        stopListening()
        pendingUtterances = 0
        synth.stopSpeaking(at: .immediate)
        if !DemoMode.isOn {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    private var isFailed: Bool { if case .failed = phase { return true } else { return false } }

    // MARK: - Listening

    private func listen() {
        guard phase != .ended, !muted, !DemoMode.isOn else { return }
        // The mic opens once the app is unlocked (see `held`).
        guard !held else { phase = .listening; return }
        stopListening()
        let usable = recognizers.filter { $0.recognizer.isAvailable }
        guard !usable.isEmpty else {
            phase = .failed(String(localized: "Speech recognition isn't available right now. Check your connection and try again."))
            return
        }
        heard = ""
        let turn = usable.map { Ear(locale: $0.locale, recognizer: $0.recognizer) }
        ears = turn
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.feeder(turn.map(\.request)) { [weak self] v in
            Task { @MainActor in self?.level = v }
        })
        tapInstalled = true
        engine.prepare()
        do { try engine.start() } catch {
            phase = .failed(String(localized: "Couldn't use the microphone."))
            return
        }
        if phase == .speaking || phase == .thinking, haptics { Feedback.tap(.soft) }
        phase = .listening
        for ear in turn {
            ear.task = ear.recognizer.recognitionTask(with: ear.request, resultHandler: Self.handler { [weak self, weak ear] text, final, failed, confidence in
                guard let self, let ear, self.ears.contains(where: { $0 === ear }) else { return }
                if let text, !text.isEmpty {
                    ear.text = text
                    self.showBestGuess()
                    if self.phase == .listening { self.waitForPause() }
                }
                if final || failed {
                    ear.done = true
                    if final { ear.confidence = confidence }
                }
                let allDone = self.ears.allSatisfy(\.done)
                if self.deciding != nil {
                    if allDone { self.decide() }
                } else if self.phase == .listening, allDone, !self.heard.isEmpty {
                    self.finishTurn()
                }
            })
        }
    }

    /// While you talk: the words of whichever language looks right so far.
    private func showBestGuess() {
        heard = Self.pick(ears.map { ($0.locale, $0.text, $0.confidence) }, preferred: language)?.text ?? heard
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

    /// Built outside the main actor: the audio engine calls it on its own thread.
    private nonisolated static func feeder(_ reqs: [SFSpeechAudioBufferRecognitionRequest],
                                           level: @escaping @Sendable (Float) -> Void) -> AVAudioNodeTapBlock {
        var count = 0
        return { buffer, _ in
            for req in reqs { req.append(buffer) }
            count += 1
            // About five times a second: the loudness of this buffer.
            guard count % 8 == 0, let data = buffer.floatChannelData?[0] else { return }
            let n = Int(buffer.frameLength)
            guard n > 0 else { return }
            var sum: Float = 0
            for i in 0..<n { sum += data[i] * data[i] }
            level(min(1, (sum / Float(n)).squareRoot() * 8))
        }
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

    private func waitForPause() {
        silence?.cancel()
        silence = Task { [weak self] in
            try? await Task.sleep(for: Self.pause)
            guard !Task.isCancelled else { return }
            self?.finishTurn()
        }
    }

    private func finishTurn() {
        guard phase == .listening else { return }
        silence?.cancel()
        silence = nil
        if ears.count > 1, !ears.allSatisfy(\.done) {
            // Let each recognizer finish (that's when it says how sure it
            // is), for a moment at most, then pick.
            closeMic()
            phase = .thinking
            saying = ""
            deciding = Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(900))
                guard !Task.isCancelled else { return }
                self?.decide()
            }
            return
        }
        decide()
    }

    /// The turn is over: send what was heard, in the language it was heard in.
    private func decide() {
        guard !ears.isEmpty, phase == .listening || phase == .thinking else { return }
        let best = Self.pick(ears.map { ($0.locale, $0.text, $0.confidence) }, preferred: language)
        stopListening()
        let text = (best?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { listen(); return }
        heard = text
        if let l = best?.locale { language = l }
        if let asked = Self.requestedLanguage(in: text) { switchLanguage(to: asked) }
        phase = .thinking
        saying = ""
        onUtterance(text)
    }

    /// The mic off and the audio ended; the recognizers may still finish.
    private func closeMic() {
        if engine.isRunning { engine.stop() }
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        for ear in ears { ear.request.endAudio() }
    }

    private func stopListening() {
        silence?.cancel()
        silence = nil
        deciding?.cancel()
        deciding = nil
        closeMic()
        for ear in ears { ear.task?.cancel() }
        ears = []
    }

    private func resumeListening() {
        if phase == .listening || phase == .starting { listen() }
    }

    // MARK: - Speaking

    /// The reply arrived (or failed): read it out, then listen again.
    func reply(_ text: String) {
        say(text, as: speaker)
    }

    /// Read a line in this companion's voice; if someone is still talking,
    /// it waits its turn. Listening starts again once nobody is left to talk
    /// and `moreComing` is off.
    func say(_ text: String, as who: String) {
        guard phase != .ended else { return }
        let spoken = Self.speakable(text)
        if spoken.isEmpty {
            if phase == .thinking, queue.isEmpty, !moreComing { listen() }
            return
        }
        if phase == .speaking || held {
            queue.append((spoken, who))
        } else {
            speak(spoken, as: who)
        }
    }

    private func speak(_ spoken: String, as who: String) {
        stopListening()
        if !DemoMode.isOn { Self.useSpeaker() }
        speaker = who
        saying = spoken
        phase = .speaking
        let parts = Self.utterances(spoken, as: who, language: language, speed: speed, volume: volume)
        pendingUtterances = parts.count
        for u in parts { synth.speak(u) }
    }

    /// Tap while it talks: stop everyone and listen. The call screen also
    /// stops a group round that's still being written.
    func interrupt() {
        guard phase == .speaking || phase == .thinking else { return }
        queue = []
        moreComing = false
        pendingUtterances = 0
        synth.stopSpeaking(at: .immediate)
        listen()
    }

    fileprivate func doneUtterance() {
        pendingUtterances -= 1
        if pendingUtterances <= 0 { doneSpeaking() }
    }

    fileprivate func doneSpeaking() {
        guard phase == .speaking else { return }
        pendingUtterances = 0
        if !queue.isEmpty {
            let next = queue.removeFirst()
            speak(next.text, as: next.speaker)
        } else if moreComing {
            phase = .thinking
        } else {
            listen()
        }
    }

    /// A line read in stretches, each in a voice for its own language (see
    /// `segments`), with a breath before the first and after the last.
    static func utterances(_ spoken: String, as who: String, language: String,
                           speed: Double, volume: Double) -> [AVSpeechUtterance] {
        let parts = segments(spoken, fallback: String(language.prefix(2)))
        guard parts.count > 1 else { return [utterance(spoken, as: who, language: language, speed: speed, volume: volume)] }
        return parts.enumerated().map { i, part in
            let u = utterance(part.text, as: who, language: language, speed: speed, volume: volume, lang: part.lang)
            u.preUtteranceDelay = i == 0 ? 0.08 : 0
            u.postUtteranceDelay = i == parts.count - 1 ? 0.3 : 0.05
            return u
        }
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

    /// A line in this companion's voice, at the speed and volume from Settings > Sound.
    static func utterance(_ spoken: String, as who: String, language: String,
                          speed: Double, volume: Double, lang: String? = nil) -> AVSpeechUtterance {
        let u = AVSpeechUtterance(string: spoken)
        u.voice = lang.map { voice(as: who, language: $0) } ?? voice(for: spoken, as: who, language: language)
        let (rate, pitch) = style(for: who, thai: u.voice?.language.hasPrefix("th") == true)
        u.rate = min(AVSpeechUtteranceMaximumSpeechRate,
                     max(AVSpeechUtteranceMinimumSpeechRate, rate * Float(min(1.3, max(0.7, speed)))))
        u.pitchMultiplier = pitch
        u.volume = Float(min(1, max(0.2, volume)))
        // A breath before and after, like someone talking.
        u.preUtteranceDelay = 0.08
        u.postUtteranceDelay = 0.3
        return u
    }

    /// Each companion sounds a little different, but close to a real
    /// voice: a big pitch shift is what makes text-to-speech sound robotic,
    /// so the difference mostly comes from picking a different voice.
    private static func style(for who: String, thai: Bool) -> (Float, Float) {
        let base = AVSpeechUtteranceDefaultSpeechRate
        if thai {
            // The phone usually has one Thai voice, so pitch carries a bit more.
            switch who {
            case "nova": return (base * 1.0, 1.08)
            case "sage": return (base * 0.94, 0.93)
            case "volt": return (base * 1.04, 1.03)
            case "lumi": return (base * 0.95, 1.04)
            default: return (base * 0.98, 1.0)
            }
        }
        switch who {
        case "nova": return (base * 1.0, 1.03)
        case "sage": return (base * 0.95, 0.97)
        case "volt": return (base * 1.04, 1.0)
        // Lumi: soft and a touch slower, a little brighter than the rest.
        case "lumi": return (base * 0.94, 1.05)
        default: return (base * 0.98, 1.0)
        }
    }

    /// The voices worth using for a language: real voices only (no novelty
    /// voices like "Bubbles"), best quality first. Premium and Enhanced
    /// voices sound far less robotic; people can download them in
    /// Settings > Accessibility > Spoken Content > Voices.
    static func voices(for lang: String) -> [AVSpeechSynthesisVoice] {
        let all = VoiceCatalog.all().filter { v in
            guard v.language.hasPrefix(lang) else { return false }
            if v.voiceTraits.contains(.isNoveltyVoice) || v.voiceTraits.contains(.isPersonalVoice) { return false }
            return true
        }
        let region = lang == "th" ? "TH" : (Locale.current.region?.identifier ?? "US")
        // The old Mac voices (Fred, Albert, Ralph...) sound robotic: use them
        // only when the phone has nothing else.
        let modern = all.filter { !$0.identifier.contains("speech.synthesis") }
        let usable = modern.isEmpty ? all : modern
        let regional = usable.filter { $0.language == lang + "-" + region }
        let pool = regional.isEmpty ? usable : regional
        let best = pool.map(\.quality.rawValue).max() ?? 0
        // Only the best tier: mixing a Premium voice with a compact one
        // makes the compact one sound worse by comparison. The phone's own
        // default voice for the language goes first, so Lumi gets it.
        let fallback = AVSpeechSynthesisVoice(language: pool.first?.language ?? lang)?.identifier
        return pool.filter { $0.quality.rawValue == best }.sorted {
            if ($0.identifier == fallback) != ($1.identifier == fallback) { return $0.identifier == fallback }
            return $0.name < $1.name
        }
    }

    /// The voice a companion uses in a language: built-in companions each
    /// get a different one where the phone has several.
    static func voice(as who: String, language lang: String) -> AVSpeechSynthesisVoice? {
        // A voice picked in Settings > Sound > Voices, if it's still on the phone.
        if let id = chosenVoice(for: who, language: lang), let v = AVSpeechSynthesisVoice(identifier: id),
           v.language.hasPrefix(lang) {
            return v
        }
        let pool = voices(for: lang)
        guard !pool.isEmpty else { return AVSpeechSynthesisVoice(language: lang == "th" ? "th-TH" : lang) }
        let order = ["lumi": 0, "nova": 1, "sage": 2, "volt": 3]
        let n = order[who] ?? abs(who.unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) % 9973 })
        return pool[n % pool.count]
    }

    /// Every real voice on the phone for a language (no novelty voices),
    /// for the voice picker: best quality first, then by name.
    nonisolated static func allVoices(for lang: String) -> [AVSpeechSynthesisVoice] {
        VoiceCatalog.all().filter { v in
            v.language.hasPrefix(lang) && !v.voiceTraits.contains(.isNoveltyVoice) && !v.voiceTraits.contains(.isPersonalVoice)
        }
        .sorted {
            if $0.quality.rawValue != $1.quality.rawValue { return $0.quality.rawValue > $1.quality.rawValue }
            let oldA = $0.identifier.contains("speech.synthesis"), oldB = $1.identifier.contains("speech.synthesis")
            if oldA != oldB { return !oldA }
            return $0.name < $1.name
        }
    }

    /// Picked voices, saved as "companion|language" to voice identifier.
    static let chosenKey = "set.voices"
    static func chosenVoice(for who: String, language lang: String) -> String? {
        (UserDefaults.standard.dictionary(forKey: chosenKey) as? [String: String])?[who + "|" + lang]
    }
    static func choose(_ id: String?, for who: String, language lang: String) {
        var all = (UserDefaults.standard.dictionary(forKey: chosenKey) as? [String: String]) ?? [:]
        all[who + "|" + lang] = id
        UserDefaults.standard.set(all, forKey: chosenKey)
    }

    /// A voice in the line's own language: any Thai letters mean Thai (an
    /// English voice skips Thai entirely); otherwise English or the call's
    /// own language, never a guess like Dutch for a short English line.
    private static func voice(for text: String, as who: String, language: String) -> AVSpeechSynthesisVoice? {
        let code = String(language.prefix(2))
        let lang: String
        if thaiShare(text) > 0 { lang = "th" }
        else if text.unicodeScalars.contains(where: { CharacterSet.letters.contains($0) && $0.value >= 0x0250 }) {
            lang = NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue ?? code
        } else { lang = latinLanguage(text, fallback: code) }
        return voice(as: who, language: lang)
    }

    /// No emoji, markdown or links read aloud.
    static func speakable(_ text: String) -> String {
        var s = text.replacingOccurrences(of: #"https?://\S+"#, with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: #"[*_#`>]+"#, with: "", options: .regularExpression)
        s = String(String.UnicodeScalarView(s.unicodeScalars.filter { u in
            !(u.properties.isEmojiPresentation || (u.properties.isEmoji && u.value > 0x2000) || u.value == 0xFE0F || u.value == 0x200D)
        }))
        return s.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

extension VoiceCall: AVSpeechSynthesizerDelegate {
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in self.doneUtterance() }
    }
}

/// Settings > Sound > Play a sample: one line in a companion's voice.
@MainActor
final class VoiceSampler {
    private let synth = AVSpeechSynthesizer()

    func play(_ who: Companion, thai: Bool, speed: Double, volume: Double, voice: AVSpeechSynthesisVoice? = nil) {
        synth.stopSpeaking(at: .immediate)
        let line = thai ? "สวัสดี ฉันชื่อ\(who.name) เสียงแบบนี้โอเคไหม"
                        : "Hi, I'm \(who.name). This is how I'll sound on calls."
        let u = VoiceCall.utterance(line, as: who.id, language: thai ? "th-TH" : "en-US", speed: speed, volume: volume)
        if let voice { u.voice = voice }
        synth.speak(u)
    }
}
