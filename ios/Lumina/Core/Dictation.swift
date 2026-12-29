import AVFoundation
import Observation

/// The mic in the composer: you talk, the words appear in the text box, and
/// you send them like anything you typed. Nothing is sent by itself. It
/// listens in the same languages as calls (Listener).
@MainActor
@Observable
final class Dictation {
    /// What you've said so far in this go.
    private(set) var text = ""
    private(set) var listening = false
    /// Why the mic couldn't start, or why no words came, shown under the composer.
    var problem: String?

    @ObservationIgnored private var mic: Listener?
    /// Goes up with every start and cancel, so words that arrive late (the
    /// recognizers take a moment to finish) never land in the next message.
    @ObservationIgnored private var turn = 0
    @ObservationIgnored private var watch: Task<Void, Never>?

    /// `recent` is the last thing you wrote, to guess the language from.
    func start(recent: String?) async {
        guard !listening else { return }
        turn += 1
        let mine = turn
        problem = nil
        text = ""
        let allowed = await Listener.allowed()
        guard mine == turn else { return }
        guard allowed else {
            problem = String(localized: "The mic needs microphone and speech recognition access. You can turn them on for Lumina in Settings.")
            return
        }
        let e = Listener(language: VoiceLanguage.preferred(recent: recent), talk: false)
        guard e.available else {
            problem = String(localized: "Speech recognition isn't available right now.")
            return
        }
        e.onHeard = { [weak self] said in
            guard let self, self.listening else { return }
            self.text = said
            self.problem = nil
        }
        e.onStopped = { [weak self] in Task { await self?.stop() } }
        do {
            let s = AVAudioSession.sharedInstance()
            // Not .measurement: that turns off the microphone's own volume
            // control, so a soft or far voice comes in too quiet.
            try s.setCategory(.record, mode: .default, options: [.duckOthers])
            try s.setActive(true, options: .notifyOthersOnDeactivation)
            try e.start()
        } catch {
            problem = String(localized: "Couldn't use the microphone.")
            return
        }
        mic = e
        listening = true
        // Say so when it's on and nothing comes of it.
        watch = Task { [weak self] in
            for second in 1... {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self, self.mic === e, self.listening, self.text.isEmpty else { return }
                if second == 3, !e.hasSound {
                    self.cancel()
                    self.problem = Self.noSound
                    return
                }
                if e.deaf, e.voice > 7 { self.problem = Self.noWords }
            }
        }
    }

    private static let noSound = String(localized: "The microphone isn't giving any sound. Try the mic again.")
    private static let noWords = String(localized: "I can hear you, but your iPhone's speech recognition isn't writing anything down. Check your connection and try again.")

    /// Screenshot mode: show the mic listening with some words, no audio.
    func demo(_ words: String) { text = words; listening = true }

    /// Stop listening; `text` ends up as the best of what was heard.
    func stop() async {
        guard let e = mic else { listening = false; return }
        mic = nil
        listening = false
        watch?.cancel()
        let mine = turn, voice = e.voice
        let said = await e.finish()
        // Sent, or listening again, meanwhile.
        if mine == turn, !said.isEmpty { text = said }
        if mine == turn, text.isEmpty, voice > 1 { problem = Self.noWords }
        if mic == nil { Self.release() }
    }

    /// Sent, or left the screen: stop now and keep the words as they are.
    func cancel() {
        let wasOn = listening || mic != nil
        turn += 1
        watch?.cancel()
        listening = false
        mic?.stop()
        mic = nil
        if wasOn { Self.release() }
    }

    private static func release() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
