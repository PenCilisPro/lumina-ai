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
    /// Why the mic couldn't start, or why no words came, shown over the composer.
    var problem: String?

    /// A new one each time: one kept from before a call still has the call's
    /// sound format, and then hears nothing.
    @ObservationIgnored private var engine = AVAudioEngine()
    @ObservationIgnored private var ears: SpeechEars?
    @ObservationIgnored private var tapInstalled = false
    /// The language you spoke last: it wins a close call.
    @ObservationIgnored private var preferred = "en-US"
    /// Goes up with every start and cancel, so words that arrive late never
    /// land in the next message.
    @ObservationIgnored private var turn = 0
    @ObservationIgnored private var watch: Task<Void, Never>?

    /// Start listening in `languages` ("th-TH", "en-US", ...), the first
    /// favoured on a close call.
    func start(languages: [String], preferred: String) async {
        guard !listening else { return }
        cancel()
        let mine = turn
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
        guard mine == turn else { return }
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
            // Not .measurement: that turns off the microphone's own volume
            // control, so a soft or far voice comes in too quiet.
            try s.setCategory(.record, mode: .default, options: [.duckOthers])
            try s.setActive(true, options: .notifyOthersOnDeactivation)
        } catch {
            problem = String(localized: "Couldn't use the microphone.")
            return
        }
        ears = turn
        engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            cleanUp()
            problem = String(localized: "Couldn't use the microphone.")
            return
        }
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
            if let best = turn.best(preferred: self.preferred), best.text != self.text {
                self.text = best.text
                self.problem = nil
            }
            // A recognizer that gave up (one too many at once, say) drops
            // out; the mic stops when every one has.
            if self.listening, turn.allDone { self.stop() }
        }
        // Say so when it's on and nothing comes of it.
        watch = Task { [weak self, weak turn] in
            for second in 1... {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self, let turn, self.ears === turn, self.listening else { return }
                guard self.text.isEmpty else { return }
                if second == 3, !turn.hasSound {
                    self.stop()
                    self.problem = Self.noSound
                    return
                }
                if turn.deaf, turn.voice > 7 { self.problem = Self.noWords }
            }
        }
    }

    private static let noSound = String(localized: "The microphone isn't giving any sound. Try the mic again.")
    private static let noWords = String(localized: "I can hear you, but your iPhone's speech recognition isn't writing anything down. Check your connection and try again.")

    /// Screenshot mode: show the mic listening with some words, no audio.
    func demo(_ words: String) { text = words; listening = true }

    /// Stop listening. The microphone goes off at once; the recognizers get a
    /// moment to finish, and `text` ends up as the best of what was heard.
    func stop() {
        guard listening || tapInstalled else { return }
        listening = false
        watch?.cancel()
        closeMic()
        Feedback.tap(.soft)
        guard let last = ears else { cleanUp(); return }
        last.endAudio()
        let mine = turn
        Task { [weak self] in
            for _ in 0..<15 where !last.allDone { try? await Task.sleep(for: .milliseconds(100)) }
            guard let self, self.turn == mine, self.ears === last else { return }
            if let best = last.best(preferred: self.preferred) { self.text = best.text }
            if self.text.isEmpty, last.voice > 1 { self.problem = Self.noWords }
            self.cleanUp()
        }
    }

    /// Sent, or left the screen: stop now and keep the words as they are.
    func cancel() {
        turn += 1
        watch?.cancel()
        let wasOn = listening
        listening = false
        if wasOn || ears != nil || tapInstalled { cleanUp() }
    }

    private func closeMic() {
        if engine.isRunning { engine.stop() }
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
    }

    private func cleanUp() {
        closeMic()
        // Keep the last words: picking happened as they came in.
        ears?.cancel()
        ears = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
