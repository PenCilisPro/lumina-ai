import Foundation
import AVFoundation
import Speech
import NaturalLanguage
import Observation

/// A voice call with the companion, all on the phone: Apple's speech
/// recognition turns what you say into text, the reply comes from /api/chat
/// like any message (it lands in the chat too), and the phone's voices read
/// it out. Then it listens again. A pause ends your turn (turnPause);
/// tapping the companion while it talks cuts it off.
///
/// Automatic (Settings > Calls): it follows Thai, English or whatever you
/// speak, one recognizer at a time (SpeechEars says how). Nothing to switch
/// mid-call. With a fixed language it listens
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
    /// line on the talk bar and the sound wave on the Dynamic Island.
    private(set) var level: Float = 0
    /// Muting while the turn is being decided lets that turn go through.
    var muted = false { didSet { if muted { if deciding == nil { stopListening() } } else { resumeListening() } } }

    /// The Face ID lock covers the call: the mic is off and nobody talks,
    /// until it's unlocked and the call picks up where it was.
    var held = false {
        didSet {
            guard held != oldValue, phase != .ended, !DemoMode.isOn else { return }
            if held {
                if phase == .speaking { synth.pauseSpeaking(at: .immediate); cloud.pause() }
                if deciding == nil { stopListening() }
            } else if phase == .speaking {
                synth.continueSpeaking()
                cloud.resume()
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
    /// You asked it to hang up (HangUp.swift); set by the call screen. Nothing
    /// is sent and nothing is said: the call just ends.
    var onHangUp: () -> Void = {}
    /// Your sign-in, for Lumina's natural voices; without it the phone's
    /// voices do all the reading.
    @ObservationIgnored var token: (() async -> String?)? = nil
    @ObservationIgnored private let cloud = CloudSpeaker()
    @ObservationIgnored private var begun = false

    /// The language you spoke last, like "th-TH" (in Automatic, what was
    /// detected). Changes when you pick one on the call or say "speak
    /// English" / "พูดภาษาไทย".
    private(set) var language: String
    /// Listening for Thai and English, whichever you speak.
    private(set) var auto: Bool
    /// From Settings > Sound.
    var speed: Double = 1
    var volume: Double = 1
    var haptics = true
    /// A sound when the call connects (Settings > Sound > Call sounds).
    var sounds = true
    private var queue: [(text: String, speaker: String)] = []
    private let engine = AVAudioEngine()
    private let synth = AVSpeechSynthesizer()
    /// The languages Automatic listens for (Settings, or the call's menu).
    private(set) var autoLanguages: [String]
    /// One per language it listens in (up to three on Automatic).
    private var recognizers: [(locale: String, recognizer: SFSpeechRecognizer)] = []
    /// This turn's recognizers, all fed the same audio (SpeechLanguages.swift).
    private var ears: SpeechEars?
    private var silence: Task<Void, Never>?
    /// Times in a row every recognizer stopped without a word.
    private var gaveUp = 0
    /// The pause ended your turn: the recognizers finish what they heard,
    /// then this picks one.
    private var deciding: Task<Void, Never>?
    private var tapInstalled = false
    /// Utterances of the line being read that haven't finished yet (a mixed
    /// Thai and English line is read as several, each in its own voice).
    private var pendingUtterances = 0

    /// Words that leave a sentence hanging ("and", "because", "เพราะ").
    private nonisolated static let unfinishedEnglish = #"(?:^|\s)(?:and|but|or|so|because|cause|cos|if|then|when|while|that|which|who|the|a|an|to|of|with|for|from|at|in|on|my|your|our|their|is|are|was|i|um+|uh+|er+|like|also|plus|maybe|about|than|as|let me|i want|i need|can you|could you|please can)$"#
    private nonisolated static let unfinishedThai = "(?:และ|แต่|หรือ|เพราะ|เพราะว่า|ถ้า|แล้วก็|ก็คือ|คือ|ว่า|ที่|ซึ่ง|กับ|ของ|ให้|จะ|เอ่อ|อืม|แบบ|แบบว่า|ก็|อยาก|ช่วย|ต้อง|ตอน|เมื่อ|จาก|ไป)$"
    /// And ways people do end one.
    private nonisolated static let finishedThai = "(?:ครับ|ค่ะ|คะ|คับ|นะ|จ้า|จ้ะ|ไหม|มั้ย|หรือเปล่า|รึเปล่า|หรือยัง|รึยัง|หน่อย|ด้วย|ที|เลย|แล้ว|ล่ะ|อ่ะ|อะไร|ยังไง|เท่าไหร่|กี่โมง|ที่ไหน|เมื่อไหร่|ได้|ดี)$"
    private nonisolated static let finishedEnglish = #"(?:^|\s)(?:please|thanks|thank you|today|tonight|tomorrow|yesterday|now|right|okay|ok|yet|too|me|it|list|done)$"#

    /// How long a pause ends your turn after `text`, counted from your last
    /// new word (the same rule as the website, js/voice.js). Never under two
    /// and a half seconds: the full stop at the end is the recognizer's own
    /// guess and it puts one after half a sentence too, so stopping for two
    /// seconds to think must not cut you off. Tapping the face sends at once.
    nonisolated static func turnPause(_ text: String) -> Duration {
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

    init(companionID: String, language: String, auto: Bool = false, autoLanguages: [String] = []) {
        self.speaker = companionID
        self.language = language
        self.auto = auto
        self.autoLanguages = autoLanguages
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
                self.language = "th-TH"
                heard = "พรุ่งนี้มี meeting กับ client กี่โมงนะ"
                saying = "สิบโมงเช้า เป็น video call กับ Mai นะ อย่าลืมเตรียม slides ไว้ด้วย"
            case "call-quiet", "call-loud":
                phase = .listening
                heard = DemoMode.screen == "call-loud" ? "Can you hear me if I talk this loud?" : ""
            case "call-added":
                heard = "add buy milk to my list"
                saying = "Done, milk's on your list."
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

    /// Asked again if the bar is redrawn; only the first time counts.
    func start() async {
        guard !DemoMode.isOn, !begun, phase == .starting else { return }
        begun = true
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
        CloudVoice.warm(listening.map { String($0.prefix(2)) }.filter { Self.natural(as: speaker, language: $0) != nil })
        // No ringing: one sound says you're through, then the mic opens.
        if sounds { await CallSound.playConnected() }
        guard phase == .starting else { return }
        startedAt = Date()
        listen()
    }

    /// The languages this call listens in now.
    var listening: [String] { SpeechLanguages.listening(saved: autoLanguages, preferred: language, auto: auto) }

    private func makeRecognizers() {
        recognizers = SpeechEars.recognizers(listening)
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
        guard phase != .ended else { return }
        if phase != .starting, !isFailed { Feedback.callEnded() }
        phase = .ended
        queue = []
        stopListening()
        pendingUtterances = 0
        synth.stopSpeaking(at: .immediate)
        cloud.stop()
        if !DemoMode.isOn {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    private var isFailed: Bool { if case .failed = phase { return true } else { return false } }

    // MARK: - Listening

    private func listen() {
        guard phase != .ended, !DemoMode.isOn else { return }
        // The mic opens once the app is unlocked (see `held`), or unmuted.
        guard !held, !muted else { phase = .listening; return }
        stopListening()
        let turn = SpeechEars(recognizers, first: language, talk: true)
        guard !turn.isEmpty else {
            phase = .failed(String(localized: "Speech recognition isn't available right now. Check your connection and try again."))
            return
        }
        heard = ""
        ears = turn
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: turn.tapBlock { [weak self] v in
            Task { @MainActor in if let self, self.tapInstalled { self.level = v } }
        })
        tapInstalled = true
        engine.prepare()
        do { try engine.start() } catch {
            phase = .failed(String(localized: "Couldn't use the microphone."))
            return
        }
        if phase == .speaking || phase == .thinking, haptics { Feedback.tap(.soft) }
        phase = .listening
        turn.start { [weak self, weak turn] in
            guard let self, let turn, self.ears === turn else { return }
            if let guess = turn.best(preferred: self.language), guess.text != self.heard {
                self.heard = guess.text
                if self.phase == .listening { self.waitForPause() }
            }
            if self.deciding != nil {
                if turn.allDone { self.decide() }
            } else if self.phase == .listening, turn.allDone {
                if self.heard.isEmpty { self.listenAgain() } else { self.finishTurn() }
            }
        }
    }

    private nonisolated static func askSpeech() async -> SFSpeechRecognizerAuthorizationStatus {
        await withCheckedContinuation { c in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) }
        }
    }

    private func waitForPause() {
        silence?.cancel()
        // "Hang up" needs no long wait to see if there's more.
        let leaving = saysHangUp
        var wait = leaving ? Duration.milliseconds(700) : Self.turnPause(heard)
        // Words that come late, from the language that heard it second: the
        // pause began when you stopped talking.
        if let ears, ears.catchingUp, let q = ears.quietFor { wait = max(.milliseconds(700), wait - .seconds(q)) }
        silence = Task { [weak self] in
            try? await Task.sleep(for: wait)
            // Still talking, and the words are only late: a bit longer.
            for _ in 0..<8 {
                guard !Task.isCancelled, !leaving, let q = self?.ears?.quietFor, q < 1 else { break }
                try? await Task.sleep(for: .milliseconds(600))
            }
            guard !Task.isCancelled else { return }
            self?.finishTurn()
        }
    }

    /// "Hang up" counts in whatever language it was heard, not only the one
    /// that looks likeliest.
    private var saysHangUp: Bool { HangUp.asked(heard) || (ears?.everything.contains(where: HangUp.asked) ?? false) }

    /// Every recognizer gave up before a word came: start them again, a few
    /// times at most, rather than sit there not hearing you.
    private func listenAgain() {
        stopListening()
        gaveUp += 1
        guard gaveUp < 5 else {
            phase = .failed(String(localized: "Speech recognition isn't available right now. Check your connection and try again."))
            return
        }
        silence = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled, let self, self.phase == .listening else { return }
            self.listen()
        }
    }

    private func finishTurn() {
        guard phase == .listening else { return }
        silence?.cancel()
        silence = nil
        if let ears, !ears.allDone, !saysHangUp {
            // Let it finish (that's when it says how sure it is). Mostly
            // that's quick; when it's unsure another language hears it too.
            closeMic()
            phase = .thinking
            saying = ""
            deciding = Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(3500))
                guard !Task.isCancelled else { return }
                self?.decide()
            }
            return
        }
        decide()
    }

    /// The turn is over: send what was heard, in the language it was heard in.
    private func decide() {
        guard let ears, !ears.isEmpty, phase == .listening || phase == .thinking else { return }
        let best = ears.best(preferred: language)
        let leaving = saysHangUp
        stopListening()
        if leaving { onHangUp(); return }
        let text = (best?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { listen(); return }
        heard = text
        gaveUp = 0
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
        level = 0
        ears?.endAudio()
    }

    private func stopListening() {
        silence?.cancel()
        silence = nil
        deciding?.cancel()
        deciding = nil
        closeMic()
        ears?.cancel()
        ears = nil
    }

    private func resumeListening() {
        if phase == .listening || phase == .starting { listen() }
    }

    /// You sent something from the call's message box: the companion stops
    /// talking or listening (a half-said sentence is dropped) and waits for
    /// the answer, which is read out like any other. False while an answer
    /// is on its way.
    func take(_ words: String) -> Bool {
        guard phase == .listening || phase == .speaking, !moreComing, !held else { return false }
        queue = []
        pendingUtterances = 0
        synth.stopSpeaking(at: .immediate)
        cloud.stop()
        stopListening()
        SpeechEars.forget()
        gaveUp = 0
        heard = words
        saying = ""
        phase = .thinking
        return true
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
        // The AI saw that you want to go: nothing is read out.
        if HangUp.marked(text) { onHangUp(); return }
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
        // English and Thai go in natural voices; if the server can't, the
        // phone reads what's left.
        let parts = SpeechLanguages.segments(spoken, languages: listening.isEmpty ? [language] : listening)
        if let token, !DemoMode.isOn, let lines = CloudVoice.lines(parts, voice: { Self.natural(as: who, language: $0) }) {
            pendingUtterances = 1
            cloud.speak(lines, speed: speed, volume: volume, token: token) { [weak self] rest in
                guard let self, self.phase == .speaking else { return }
                if rest.isEmpty { self.doneSpeaking() } else { self.speakOnPhone(rest.map(\.text).joined(separator: " "), as: who) }
            }
            return
        }
        speakOnPhone(spoken, as: who)
    }

    private func speakOnPhone(_ spoken: String, as who: String) {
        let parts = Self.utterances(spoken, as: who, language: language, languages: listening, speed: speed, volume: volume)
        pendingUtterances = parts.count
        for u in parts { synth.speak(u) }
    }

    /// Tap while it talks: stop everyone and listen. The call screen also
    /// stops a group round that's still being written. Tap once you've said
    /// something: that's all, answer now.
    func interrupt() {
        if phase == .listening, !heard.isEmpty { finishTurn(); return }
        guard phase == .speaking || phase == .thinking else { return }
        queue = []
        moreComing = false
        pendingUtterances = 0
        synth.stopSpeaking(at: .immediate)
        cloud.stop()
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
    static func utterances(_ spoken: String, as who: String, language: String, languages: [String] = [],
                           speed: Double, volume: Double) -> [AVSpeechUtterance] {
        let languages = languages.isEmpty ? [language] : languages
        let parts = SpeechLanguages.segments(spoken, languages: languages)
        guard parts.count > 1 else { return [utterance(spoken, as: who, language: language, speed: speed, volume: volume)] }
        return parts.enumerated().map { i, part in
            let u = utterance(part.text, as: who, language: language, speed: speed, volume: volume, lang: part.lang)
            u.preUtteranceDelay = i == 0 ? 0.08 : 0
            u.postUtteranceDelay = i == parts.count - 1 ? 0.3 : 0.05
            return u
        }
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
        return pool[voiceIndex(who) % pool.count]
    }

    /// Which of several voices is this companion's own.
    static func voiceIndex(_ who: String) -> Int {
        let order = ["lumi": 0, "nova": 1, "sage": 2, "volt": 3]
        return order[who] ?? abs(who.unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) % 9973 })
    }

    /// The natural voice this companion reads a language in, or nil when the
    /// phone reads it: another language, or a phone voice was picked for it.
    static func natural(as who: String, language lang: String) -> CloudVoice.Voice? {
        CloudVoice.voice(choice: chosenVoice(for: who, language: lang), index: voiceIndex(who), lang: lang)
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
        CloudVoice.current((UserDefaults.standard.dictionary(forKey: chosenKey) as? [String: String])?[who + "|" + lang])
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
        let lang = SpeechLanguages.segments(text, languages: [language]).first?.lang ?? String(language.prefix(2))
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
    private let cloud = CloudSpeaker()

    /// `natural` (with `token`) plays one of Lumina's own voices; otherwise,
    /// or if the server can't, the phone's voice reads it.
    func play(_ who: Companion, thai: Bool, speed: Double, volume: Double, voice: AVSpeechSynthesisVoice? = nil,
              natural: CloudVoice.Voice? = nil, token: (() async -> String?)? = nil) {
        synth.stopSpeaking(at: .immediate)
        cloud.stop()
        let line = thai ? "สวัสดี ฉันชื่อ\(who.name) เสียงแบบนี้โอเคไหม"
                        : "Hi, I'm \(who.name). This is how I'll sound when we talk."
        let u = VoiceCall.utterance(line, as: who.id, language: thai ? "th-TH" : "en-US", speed: speed, volume: volume)
        if let voice { u.voice = voice }
        guard let natural, let token else {
            synth.speak(u)
            return
        }
        // Heard with the ring switch off, like the phone's own voices here.
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        cloud.speak([.init(text: line, voice: natural)], speed: speed, volume: volume, token: token) { [weak self] rest in
            if !rest.isEmpty { self?.synth.speak(u) }
        }
    }
}
