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

    /// `recent` is the last thing you wrote, to guess the language from.
    func start(recent: String?) async {
        guard !listening else { return }
        problem = nil
        text = ""
        guard await Listener.allowed() else {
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
        let said = await e.finish()
        if !said.isEmpty { text = said }
        Self.release()
    }

    /// Sent, or left the screen: stop now and keep the words as they are.
    func cancel() {
        listening = false
        guard let e = mic else { return }
        mic = nil
        e.stop()
        Self.release()
    }

    private static func release() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
