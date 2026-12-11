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
    var muted = false { didSet { muted ? stopListening() : resumeListening() } }

    /// Sends what you said; set by the call screen.
    var onUtterance: (String) -> Void = { _ in }

    private let companionID: String
    private let engine = AVAudioEngine()
    private let synth = AVSpeechSynthesizer()
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var recognition: SFSpeechRecognitionTask?
    private var silence: Task<Void, Never>?
    private var tapInstalled = false

    /// How long a pause ends your turn.
    private static let pause: Duration = .milliseconds(1300)

    init(companionID: String) {
        self.companionID = companionID
        super.init()
        synth.delegate = self
        if DemoMode.isOn {
            phase = .speaking
            heard = "What should I do first today?"
            saying = "Start with Mai's invoice. It slipped from yesterday and it's a ten minute job. Then the dentist call at six."
            startedAt = Date().addingTimeInterval(-83)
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
        recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
        guard recognizer?.isAvailable == true else {
            phase = .failed(String(localized: "Speech recognition isn't available right now. Check your connection and try again."))
            return
        }
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
            try s.setActive(true)
        } catch {
            phase = .failed(String(localized: "Couldn't start the call audio."))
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

    // MARK: - Listening

    private func listen() {
        guard phase != .ended, !muted, !DemoMode.isOn, let recognizer else { return }
        stopListening()
        heard = ""
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        req.addsPunctuation = true
        request = req
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.feeder(req))
        tapInstalled = true
        engine.prepare()
        do { try engine.start() } catch {
            phase = .failed(String(localized: "Couldn't use the microphone."))
            return
        }
        phase = .listening
        recognition = recognizer.recognitionTask(with: req, resultHandler: Self.handler { [weak self] text, final, failed in
            guard let self, self.request === req else { return }
            if let text, !text.isEmpty {
                self.heard = text
                self.waitForPause()
            }
            if final || (failed && !self.heard.isEmpty) { self.finishTurn() }
        })
    }

    /// Built outside the main actor: the audio engine calls it on its own thread.
    private nonisolated static func feeder(_ req: SFSpeechAudioBufferRecognitionRequest) -> AVAudioNodeTapBlock {
        { buffer, _ in req.append(buffer) }
    }

    /// Speech recognition calls back on its own queue; hop to the main actor.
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

    private func resumeListening() {
        if phase == .listening || phase == .starting { listen() }
    }

    // MARK: - Speaking

    /// The reply arrived (or failed): read it out, then listen again.
    func reply(_ text: String) {
        guard phase != .ended else { return }
        let spoken = Self.speakable(text)
        guard !spoken.isEmpty else { listen(); return }
        saying = spoken
        phase = .speaking
        let u = AVSpeechUtterance(string: spoken)
        u.voice = voice(for: spoken)
        let (rate, pitch) = style
        u.rate = rate
        u.pitchMultiplier = pitch
        u.postUtteranceDelay = 0.1
        synth.speak(u)
    }

    /// Tap while it talks: stop and listen.
    func interrupt() {
        guard phase == .speaking else { return }
        synth.stopSpeaking(at: .immediate)
        listen()
    }

    fileprivate func doneSpeaking() {
        guard phase == .speaking else { return }
        listen()
    }

    /// Each built-in companion sounds a little different.
    private var style: (Float, Float) {
        let base = AVSpeechUtteranceDefaultSpeechRate
        switch companionID {
        case "nova": return (base * 1.04, 1.12)
        case "sage": return (base * 0.94, 0.92)
        case "volt": return (base * 1.1, 1.05)
        default: return (base, 1.0)
        }
    }

    /// A voice in the reply's own language (Thai for Thai, and so on).
    private func voice(for text: String) -> AVSpeechSynthesisVoice? {
        let r = NLLanguageRecognizer()
        r.processString(text)
        let lang = r.dominantLanguage?.rawValue ?? Locale.current.language.languageCode?.identifier ?? "en"
        let voices = AVSpeechSynthesisVoice.speechVoices().filter { $0.language.hasPrefix(lang) }
        let regional = voices.filter { $0.language == lang + "-" + (Locale.current.region?.identifier ?? "") }
        let pool = regional.isEmpty ? voices : regional
        return pool.max { $0.quality.rawValue < $1.quality.rawValue }
            ?? AVSpeechSynthesisVoice(language: Locale.current.identifier)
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
        Task { @MainActor in self.doneSpeaking() }
    }
}
