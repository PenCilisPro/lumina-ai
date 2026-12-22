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
    /// Why the mic couldn't start, shown under the composer.
    var problem: String?

    @ObservationIgnored private var mic: Listener?
    /// Goes up with every start and cancel, so words that arrive late (the
    /// recognizers take a moment to finish) never land in the next message.
    @ObservationIgnored private var turn = 0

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
        let e = Listener(language: VoiceLanguage.preferred(recent: recent))
        guard e.available else {
            problem = String(localized: "Speech recognition isn't available right now.")
            return
        }
        e.onHeard = { [weak self] said in if self?.listening == true { self?.text = said } }
        e.onStopped = { [weak self] in Task { await self?.stop() } }
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.record, mode: .measurement, options: [.duckOthers])
            try s.setActive(true, options: .notifyOthersOnDeactivation)
            try e.start()
        } catch {
            problem = String(localized: "Couldn't use the microphone.")
            return
        }
        mic = e
        listening = true
    }

    /// Screenshot mode: show the mic listening with some words, no audio.
    func demo(_ words: String) { text = words; listening = true }

    /// Stop listening; `text` ends up as the best of what was heard.
    func stop() async {
        guard let e = mic else { listening = false; return }
        mic = nil
        listening = false
        let mine = turn
        let said = await e.finish()
        // Sent, or listening again, meanwhile.
        if mine == turn, !said.isEmpty { text = said }
        if mic == nil { Self.release() }
    }

    /// Sent, or left the screen: stop now and keep the words as they are.
    func cancel() {
        let wasOn = listening || mic != nil
        turn += 1
        listening = false
        mic?.stop()
        mic = nil
        if wasOn { Self.release() }
    }

    private static func release() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
