import AVFoundation
import NaturalLanguage
import Observation
import Speech

/// Which language the mic and calls listen in. Apple's recognizer follows
/// one language at a time, so this picks the one you're most likely to speak:
/// what you chose on a call, else what you last wrote in the chat, else the
/// iPhone's own.
enum VoiceLanguage {
    static let key = "set.voiceLanguage"

    static func pick(recent: String? = nil) -> String {
        if let saved = UserDefaults.standard.string(forKey: key) { return saved }
        let own = Locale.preferredLanguages.first ?? "en-US"
        if let recent, let written = guess(recent), written == "th-TH" || own.hasPrefix("th") { return written }
        return own.hasPrefix("th") ? "th-TH" : own.hasPrefix("en") ? (own.contains("-") ? own : "en-US") : own
    }

    static func guess(_ text: String) -> String? {
        if text.unicodeScalars.contains(where: { (0x0E00...0x0E7F).contains($0.value) }) { return "th-TH" }
        let letters = text.unicodeScalars.filter { CharacterSet.letters.contains($0) }
        return letters.count >= 4 && letters.allSatisfy { $0.isASCII } ? "en-US" : nil
    }

    /// "ไทย", "English"
    static func name(_ id: String) -> String {
        let code = String(id.prefix(2))
        return (Locale(identifier: id).localizedString(forLanguageCode: code) ?? code).capitalized
    }
}

/// A voice call with Lumi inside the chat, all on the phone (a slimmer
/// version of ios-bot/LuminaBot/Core/VoiceCall.swift): Apple's recognizer
/// turns what you say into text, it goes into the chat like any message, and
/// the phone's voice reads the reply. A pause of about a second ends your
/// turn; tapping Lumi while it talks cuts it off.
@MainActor
@Observable
final class LumiCall: NSObject {
    enum Phase: Equatable {
        case starting, listening, thinking, speaking, ended
        case failed(String)
    }

    /// Added to the system prompt for things said on a call.
    static let voicePrompt = """
        You're on a voice call: the user is talking to you and your reply is read aloud. Answer in one to three short spoken sentences, in plain words with normal punctuation. No lists, headings, code, links or emoji. If something needs a longer answer, give the short version and offer to write it out in the chat after the call. Use the language they're speaking; if they ask for another one, switch to it completely.
        """

    private(set) var phase: Phase = .starting
    /// What you're saying, live.
    private(set) var heard = ""
    /// What Lumi is saying.
    private(set) var saying = ""
    private(set) var startedAt = Date()
    private(set) var language: String
    var muted = false {
        didSet {
            guard muted != oldValue else { return }
            if muted { stopListening() } else if phase == .listening { listen() }
        }
    }
    /// Sends what you said; set by the chat.
    @ObservationIgnored var onUtterance: (String) -> Void = { _ in }

    @ObservationIgnored private let engine = AVAudioEngine()
    @ObservationIgnored private let synth = AVSpeechSynthesizer()
    @ObservationIgnored private var recognizer: SFSpeechRecognizer?
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var recognition: SFSpeechRecognitionTask?
    @ObservationIgnored private var silence: Task<Void, Never>?
    @ObservationIgnored private var tapInstalled = false
    private static let pause: Duration = .milliseconds(1300)

    init(language: String) {
        self.language = language
        super.init()
        synth.delegate = self
        // Screenshot mode: a call that's under way, with no audio.
        guard DemoMode.isOn else { return }
        startedAt = Date().addingTimeInterval(-42)
        switch DemoMode.screen {
        case "call-listening":
            phase = .listening
            heard = "What should I cook tonight with eggs and rice"
        case "call-demo":
            phase = .starting
        default:
            phase = .speaking
            heard = "What should I cook tonight with eggs and rice?"
            saying = "Egg fried rice. Use cold rice, a hot pan, and add the soy sauce at the very end. Want the steps in the chat?"
        }
    }

    // MARK: - Start and end

    func start() async {
        if DemoMode.isOn { await playDemo(); return }
        let speech = await Self.askSpeech()
        let mic = await AVAudioApplication.requestRecordPermission()
        guard phase == .starting else { return }
        guard speech == .authorized, mic else {
            phase = .failed(String(localized: "Calls need the microphone and speech recognition. You can turn them on for Lumina in Settings."))
            return
        }
        guard let r = SFSpeechRecognizer(locale: Locale(identifier: language)) ?? SFSpeechRecognizer(), r.isAvailable else {
            phase = .failed(String(localized: "Speech recognition isn't available right now."))
            return
        }
        recognizer = r
        do {
            // Not .voiceChat: it turns the phone's own playback way down. The
            // call takes turns, so it doesn't need echo cancelling.
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playAndRecord, mode: .default,
                              options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP])
            try s.setActive(true)
        } catch {
            phase = .failed(String(localized: "Couldn't use the microphone."))
            return
        }
        startedAt = Date()
        listen()
    }

    func end() {
        guard phase != .ended else { return }
        phase = .ended
        stopListening()
        synth.stopSpeaking(at: .immediate)
        if !DemoMode.isOn {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    /// Listen in another language from your next sentence on, and remember it.
    func switchLanguage(to id: String) {
        guard id != language else { return }
        language = id
        UserDefaults.standard.set(id, forKey: VoiceLanguage.key)
        guard !DemoMode.isOn else { return }
        recognizer = SFSpeechRecognizer(locale: Locale(identifier: id)) ?? recognizer
        if phase == .listening { listen() }
    }

    // MARK: - Listening

    private func listen() {
        guard phase != .ended, !DemoMode.isOn, let recognizer else { return }
        stopListening()
        heard = ""
        phase = .listening
        guard !muted else { return }
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        req.addsPunctuation = true
        request = req
        let input = engine.inputNode
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0), block: Self.feeder(req))
        tapInstalled = true
        engine.prepare()
        do { try engine.start() } catch {
            stopListening()
            phase = .failed(String(localized: "Couldn't use the microphone."))
            return
        }
        recognition = recognizer.recognitionTask(with: req, resultHandler: Self.handler { [weak self] text, final, failed in
            guard let self, self.request === req else { return }
            if let text, !text.isEmpty {
                self.heard = text
                self.waitForPause()
            }
            if final || (failed && !self.heard.isEmpty) {
                self.finishTurn()
            } else if failed {
                // Nothing said for a while: the recognizer gives up, so listen again.
                self.listenSoon()
            }
        })
    }

    private func listenSoon() {
        stopListening()
        silence = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled, let self, self.phase == .listening else { return }
            self.listen()
        }
    }

    /// Built outside the main actor: the audio engine calls it on its own thread.
    private nonisolated static func feeder(_ req: SFSpeechAudioBufferRecognitionRequest) -> AVAudioNodeTapBlock {
        { buffer, _ in req.append(buffer) }
    }

    private nonisolated static func handler(_ onMain: @escaping @MainActor (String?, Bool, Bool) -> Void)
        -> (SFSpeechRecognitionResult?, Error?) -> Void {
        { result, error in
            let text = result?.bestTranscription.formattedString
            let final = result?.isFinal ?? false
            let failed = error != nil
            Task { @MainActor in onMain(text, final, failed) }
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
        let text = heard.trimmingCharacters(in: .whitespacesAndNewlines)
        stopListening()
        guard !text.isEmpty else { listen(); return }
        phase = .thinking
        saying = ""
        onUtterance(text)
    }

    private func stopListening() {
        silence?.cancel()
        silence = nil
        if engine.isRunning { engine.stop() }
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        request?.endAudio()
        request = nil
        recognition?.cancel()
        recognition = nil
    }

    // MARK: - Speaking

    /// The reply arrived (or failed): read it out, then listen again.
    func reply(_ text: String) {
        guard phase == .thinking else { return }
        let spoken = Self.speakable(text)
        guard !spoken.isEmpty else { listen(); return }
        saying = spoken
        phase = .speaking
        let s = AVAudioSession.sharedInstance()
        let outs = s.currentRoute.outputs.map(\.portType)
        // The loudspeaker, unless headphones or a car are connected.
        if outs.isEmpty || outs.contains(.builtInReceiver) { try? s.overrideOutputAudioPort(.speaker) }
        synth.speak(Self.utterance(spoken, language: language))
    }

    /// Tap Lumi while it talks: stop and listen.
    func interrupt() {
        guard phase == .speaking else { return }
        synth.stopSpeaking(at: .immediate)
        listen()
    }

    fileprivate func doneSpeaking() {
        if phase == .speaking { listen() }
    }

    /// Lumi's voice: soft, a touch slower and brighter, in the language the
    /// reply is written in.
    private static func utterance(_ text: String, language: String) -> AVSpeechUtterance {
        let u = AVSpeechUtterance(string: text)
        let r = NLLanguageRecognizer()
        r.processString(text)
        let lang = r.dominantLanguage?.rawValue ?? String(language.prefix(2))
        u.voice = voice(for: lang) ?? AVSpeechSynthesisVoice(language: language)
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 0.95
        u.pitchMultiplier = 1.05
        u.preUtteranceDelay = 0.08
        return u
    }

    /// The best real voice on the phone for a language. The old Mac voices
    /// (Fred, Albert...) and novelty voices sound robotic, so they go last.
    private static func voice(for lang: String) -> AVSpeechSynthesisVoice? {
        let all = AVSpeechSynthesisVoice.speechVoices().filter {
            $0.language.hasPrefix(lang) && !$0.voiceTraits.contains(.isNoveltyVoice)
                && !$0.voiceTraits.contains(.isPersonalVoice) && !$0.identifier.contains("speech.synthesis")
        }
        let top = all.map(\.quality.rawValue).max() ?? 0
        let best = all.filter { $0.quality.rawValue == top }
        let usual = AVSpeechSynthesisVoice(language: lang == "th" ? "th-TH" : lang)
        return best.first { $0.identifier == usual?.identifier } ?? best.first ?? usual
    }

    /// No emoji, markdown or links read aloud.
    static func speakable(_ text: String) -> String {
        var s = text.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        s = s.replacingOccurrences(of: #"https?://\S+"#, with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: #"[*_#`>|]+"#, with: "", options: .regularExpression)
        s = String(String.UnicodeScalarView(s.unicodeScalars.filter { u in
            !(u.properties.isEmojiPresentation || (u.properties.isEmoji && u.value > 0x2000) || u.value == 0xFE0F || u.value == 0x200D)
        }))
        return s.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Screen recording of a call (ios/scripts/animations.sh): it connects,
    /// hears a question, thinks and answers.
    private func playDemo() async {
        guard DemoMode.screen == "call-demo" else { return }
        func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
        startedAt = Date()
        await wait(1.2)
        phase = .listening
        for w in "What should I cook tonight with eggs and rice".split(separator: " ") {
            heard += (heard.isEmpty ? "" : " ") + w
            await wait(0.16)
        }
        await wait(0.6)
        phase = .thinking
        await wait(1.6)
        saying = "Egg fried rice. Use cold rice, a hot pan, and add the soy sauce at the very end."
        phase = .speaking
    }
}

extension LumiCall: AVSpeechSynthesizerDelegate {
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in self.doneSpeaking() }
    }
}
