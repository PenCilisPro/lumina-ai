import AVFoundation
import NaturalLanguage
import Observation
import UIKit

/// Reads a reply out loud with the iPhone's own voices (the speaker button
/// under a reply). Nothing is sent anywhere. One reply at a time; it stops
/// when you tap again, open another chat, leave the app or a call comes in.
///
/// Languages work as in Lumina Bot's calls (ios-bot, VoiceCall.segments): a
/// reply that mixes Thai and English is read in stretches, each in a voice
/// for its own language.
@MainActor
@Observable
final class ReadAloud: NSObject {
    static let shared = ReadAloud()

    /// The reply being read, or nil.
    private(set) var messageID: String?

    /// Settings › Chat › Reading speed: 0.8 to 1.3, 1 is normal.
    static let speedKey = "set.readSpeed"
    static let speeds: [(value: Double, name: String)] = [(0.85, "Slower"), (1, "Normal"), (1.15, "Faster")]

    @ObservationIgnored private let synth = AVSpeechSynthesizer()
    @ObservationIgnored private var last: ObjectIdentifier?
    @ObservationIgnored private var starting: Task<Void, Never>?
    /// The screen was kept on by us, so it's ours to let sleep again.
    @ObservationIgnored private var keptAwake = false

    private override init() {
        super.init()
        synth.delegate = self
        for name in [UIApplication.didEnterBackgroundNotification, AVAudioSession.interruptionNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { ReadAloud.shared.stop() }
            }
        }
    }

    func toggle(_ id: String, text: String) {
        if messageID == id { stop() } else { start(id, text) }
    }

    func stop() {
        starting?.cancel()
        starting = nil
        guard messageID != nil else { return }
        last = nil
        if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
        finished()
    }

    private func start(_ id: String, _ text: String) {
        stop()
        let parts = SpokenText.pieces(text, fallback: String(Locale.current.identifier.prefix(2)))
        guard !parts.isEmpty else { return }
        messageID = id
        starting = Task { [weak self] in
            // The first look at the phone's voice list can take a second.
            let voices = await VoiceList.load()
            guard let self, !Task.isCancelled, self.messageID == id else { return }
            self.speak(parts, voices)
        }
    }

    private func speak(_ parts: [SpokenText.Piece], _ voices: VoiceList) {
        let session = AVAudioSession.sharedInstance()
        // .playback, so it's heard with the silent switch on: you asked for it.
        try? session.setCategory(.playback, mode: .spokenAudio)
        try? session.setActive(true)
        let saved = UserDefaults.standard.double(forKey: Self.speedKey)
        let speed = Float(saved == 0 ? 1 : min(1.3, max(0.8, saved)))
        var utterances: [AVSpeechUtterance] = []
        for p in parts {
            let u = AVSpeechUtterance(string: p.text)
            u.voice = voices.best(for: p.language)
            u.rate = AVSpeechUtteranceDefaultSpeechRate * 0.98 * speed
            u.postUtteranceDelay = p.endsLine ? 0.28 : 0.04
            utterances.append(u)
        }
        last = utterances.last.map(ObjectIdentifier.init)
        if !UIApplication.shared.isIdleTimerDisabled {
            UIApplication.shared.isIdleTimerDisabled = true
            keptAwake = true
        }
        for u in utterances { synth.speak(u) }
    }

    private func finished() {
        messageID = nil
        last = nil
        if keptAwake {
            UIApplication.shared.isIdleTimerDisabled = false
            keptAwake = false
        }
        // Music that was playing comes back.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

extension ReadAloud: AVSpeechSynthesizerDelegate {
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            if self.last == id { self.finished() }
        }
    }
}

/// The phone's voices, read off the main thread and kept.
private struct VoiceList: @unchecked Sendable {
    let all: [AVSpeechSynthesisVoice]

    static func load() async -> VoiceList {
        await Task.detached(priority: .userInitiated) { VoiceList(all: AVSpeechSynthesisVoice.speechVoices()) }.value
    }

    /// The best voice for a language like "th", "en" or "zh-Hans": real
    /// voices only, the phone's own default among the best-sounding ones.
    /// The same choice Lumina Bot makes for Lumi.
    func best(for language: String) -> AVSpeechSynthesisVoice? {
        let code = String(language.prefix(2))
        let region = ["zh-Hans": "CN", "zh-Hant": "TW"][language] ?? (code == "th" ? "TH" : Locale.current.region?.identifier ?? "US")
        let usable = all.filter {
            $0.language.hasPrefix(code) && !$0.voiceTraits.contains(.isNoveltyVoice) && !$0.voiceTraits.contains(.isPersonalVoice)
        }
        // The old Mac voices (Fred, Albert...) only when there's nothing else.
        let modern = usable.filter { !$0.identifier.contains("speech.synthesis") }
        let real = modern.isEmpty ? usable : modern
        let regional = real.filter { $0.language == code + "-" + region }
        let pool = regional.isEmpty ? real : regional
        guard let top = pool.map(\.quality.rawValue).max() else { return AVSpeechSynthesisVoice(language: code) }
        let standard = AVSpeechSynthesisVoice(language: pool[0].language)?.identifier
        let best = pool.filter { $0.quality.rawValue == top }.sorted { $0.name < $1.name }
        return best.first { $0.identifier == standard } ?? best.first
    }
}
