import AVFoundation
import Observation
import Speech

/// The mic in the composer: you talk, the words appear in the text box,
/// and you send them like anything you typed. Nothing is sent by itself.
/// On Automatic it listens in several languages at once (SpeechEars) and
/// shows the words of whichever fits what you're saying.
@MainActor
@Observable
final class Dictation {
    /// What you've said so far in this go.
    private(set) var text = ""
    private(set) var listening = false
    /// Why the mic couldn't start, shown under the composer.
    var problem: String?

    @ObservationIgnored private let engine = AVAudioEngine()
    @ObservationIgnored private var ears: SpeechEars?
    @ObservationIgnored private var tapInstalled = false
    /// The language you spoke last: it wins a close call.
    @ObservationIgnored private var preferred = "en-US"

    /// Start listening in `languages` ("th-TH", "en-US", ...), the first
    /// favoured on a close call.
    func start(languages: [String], preferred: String) async {
        guard !listening else { return }
        problem = nil
        text = ""
        let speech = await withCheckedContinuation { c in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) }
        }
        let mic = await AVAudioApplication.requestRecordPermission()
        guard speech == .authorized, mic else {
            problem = String(localized: "The mic needs microphone and speech recognition access. You can turn them on for Lumina Bot in Settings.")
            return
        }
        var found = SpeechEars.recognizers(languages)
        if found.isEmpty, let any = SFSpeechRecognizer() { found = [(any.locale.identifier, any)] }
        let turn = SpeechEars(found)
        guard !turn.isEmpty else {
            problem = String(localized: "Speech recognition isn't available right now.")
            return
        }
        self.preferred = preferred
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.record, mode: .measurement, options: [.duckOthers])
            try s.setActive(true, options: .notifyOthersOnDeactivation)
        } catch {
            problem = String(localized: "Couldn't use the microphone.")
            return
        }
        ears = turn
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: turn.tapBlock())
        tapInstalled = true
        engine.prepare()
        do { try engine.start() } catch {
            cleanUp()
            problem = String(localized: "Couldn't use the microphone.")
            return
        }
        listening = true
        Feedback.tap()
        turn.start { [weak self, weak turn] in
            guard let self, let turn, self.ears === turn else { return }
            if let best = turn.best(preferred: self.preferred) { self.text = best.text }
            // A recognizer that gave up early (one too many at once, say)
            // drops out; the mic stops when every one is done.
            if turn.allDone { self.stop() }
        }
    }

    /// Stop listening; `text` keeps what was heard.
    /// Screenshot mode: show the mic listening with some words, no audio.
    func demo(_ words: String) { text = words; listening = true }

    func stop() {
        guard listening || tapInstalled else { return }
        listening = false
        ears?.endAudio()
        cleanUp()
        Feedback.tap(.soft)
    }

    private func cleanUp() {
        if engine.isRunning { engine.stop() }
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        // Keep the last words: picking happened as they came in.
        ears?.cancel()
        ears = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
