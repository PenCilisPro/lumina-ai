import AVFoundation
import Speech

/// The languages the mic and talking listen for: whichever you speak is
/// followed.
enum VoiceLanguage {
    private static let setKey = "set.voiceAutoLanguages"

    /// The languages listened for, at most three (empty: the
    /// iPhone's own languages, then English and Thai).
    static var picked: [String] {
        get { UserDefaults.standard.stringArray(forKey: setKey) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: setKey) }
    }

    /// The language to listen in first: the one you were last heard in; before
    /// that, Thai if that's what you last wrote in, else the first one.
    static func preferred(recent: String? = nil) -> String {
        if SpeechLanguages.lastSpoken == nil, let recent, SpeechLanguages.share(recent, in: .thai) > 0 { return "th-TH" }
        return SpeechLanguages.likeliest(saved: picked)
    }

    /// What's listened to now, the likeliest first.
    static func listening(preferred: String) -> [String] {
        SpeechLanguages.listening(saved: picked, preferred: preferred, auto: true)
    }
}

/// One turn of listening at a time: the microphone, with SpeechEars (the
/// recognizers, one language at a time) on the other end. The composer's mic and
/// calls both use it. The audio session is the caller's.
@MainActor
final class Listener {
    /// The words so far, in whichever language looks right.
    var onHeard: (String) -> Void = { _ in }
    /// Every recognizer stopped by itself (Apple ends one after a minute, or
    /// when nothing is said for a while).
    var onStopped: () -> Void = {}
    /// The language you spoke last; it wins a close call.
    private(set) var language: String

    /// A new one each turn: one kept while the sound setup changed (a call,
    /// AirPods) still has the old format, and then hears nothing.
    private var engine = AVAudioEngine()
    private var recognizers: [(locale: String, recognizer: SFSpeechRecognizer)] = []
    private var ears: SpeechEars?
    private var tapInstalled = false
    private var finishing = false

    /// A call, rather than something to be written in the message box.
    private let talk: Bool

    init(language: String, talk: Bool) {
        self.language = language
        self.talk = talk
        use(language)
    }

    /// Reads the language setting again; from the next turn on.
    func use(_ language: String) {
        self.language = language
        recognizers = SpeechEars.recognizers(VoiceLanguage.listening(preferred: language))
        if recognizers.isEmpty, let any = SFSpeechRecognizer() {
            recognizers = [(any.locale.identifier, any)]
        }
    }

    var available: Bool { recognizers.contains { $0.recognizer.isAvailable } }

    /// Asks for the microphone and speech recognition the first time.
    static func allowed() async -> Bool {
        let speech = await askSpeech()
        let mic = await AVAudioApplication.requestRecordPermission()
        return speech == .authorized && mic
    }

    func start() throws {
        stop()
        let turn = SpeechEars(recognizers, first: language, talk: talk)
        ears = turn
        engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { stop(); throw NoMicrophone() }
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: turn.tapBlock())
        tapInstalled = true
        engine.prepare()
        do { try engine.start() } catch { stop(); throw error }
        var shown = ""
        turn.start { [weak self, weak turn] in
            guard let self, let turn, self.ears === turn, !self.finishing else { return }
            if let best = turn.best(preferred: self.language), best.text != shown {
                shown = best.text
                self.onHeard(best.text)
            }
            if turn.allDone { self.onStopped() }
        }
    }

    /// Ends the turn. The recognizer gets a moment to finish (that's when it
    /// says how sure it is), and when it's unsure another language hears it
    /// too. Never longer than 3.5 seconds on
    /// a call, 4.5 in the message box.
    func finish() async -> String {
        guard let turn = ears, !finishing else { return "" }
        finishing = true
        closeMic()
        for _ in 0..<(talk ? 35 : 45) where !turn.allDone {
            try? await Task.sleep(for: .milliseconds(100))
        }
        finishing = false
        // Stopped or started again meanwhile: this turn no longer counts.
        guard ears === turn else { return "" }
        let best = turn.best(preferred: language)
        stop()
        if let best { language = best.locale }
        return (best?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Another language is catching up on what was already said.
    var catchingUp: Bool { ears?.catchingUp ?? false }
    /// Seconds since there was a voice in the microphone.
    var quietFor: Double? { ears?.quietFor }
    /// What every recognizer heard in this turn, not only the likeliest.
    var everything: [String] { ears?.everything ?? [] }
    /// Talking for seconds, and not one word came back.
    var deaf: Bool { ears?.deaf ?? false }
    var hasSound: Bool { ears?.hasSound ?? false }
    /// Seconds of voice heard in this turn.
    var voice: Double { ears?.voice ?? 0 }
    private struct NoMicrophone: Error {}

    func stop() {
        closeMic()
        ears?.cancel()
        ears = nil
    }

    /// The mic off and the audio ended; the recognizers may still finish.
    private func closeMic() {
        if engine.isRunning { engine.stop() }
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        ears?.endAudio()
    }

    private nonisolated static func askSpeech() async -> SFSpeechRecognizerAuthorizationStatus {
        await withCheckedContinuation { c in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) }
        }
    }
}
