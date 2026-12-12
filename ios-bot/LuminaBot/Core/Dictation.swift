import AVFoundation
import Observation
import Speech

/// The mic in the composer: you talk, the words appear in the text box,
/// and you send them like anything you typed. Nothing is sent by itself.
@MainActor
@Observable
final class Dictation {
    /// What you've said so far in this go.
    private(set) var text = ""
    private(set) var listening = false
    /// Why the mic couldn't start, shown under the composer.
    var problem: String?

    @ObservationIgnored private let engine = AVAudioEngine()
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var tapInstalled = false

    /// Start listening in `language` ("th-TH", "en-US", ...).
    func start(language: String) async {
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
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)) ?? SFSpeechRecognizer(),
              recognizer.isAvailable else {
            problem = String(localized: "Speech recognition isn't available right now.")
            return
        }
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.record, mode: .measurement, options: [.duckOthers])
            try s.setActive(true, options: .notifyOthersOnDeactivation)
        } catch {
            problem = String(localized: "Couldn't use the microphone.")
            return
        }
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
            cleanUp()
            problem = String(localized: "Couldn't use the microphone.")
            return
        }
        listening = true
        Feedback.tap()
        task = recognizer.recognitionTask(with: req, resultHandler: Self.handler { [weak self] said, final, failed in
            guard let self, self.request === req else { return }
            if let said, !said.isEmpty { self.text = said }
            if final || failed { self.stop() }
        })
    }

    /// Stop listening; `text` keeps what was heard.
    /// Screenshot mode: show the mic listening with some words, no audio.
    func demo(_ words: String) { text = words; listening = true }

    func stop() {
        guard listening || tapInstalled else { return }
        listening = false
        request?.endAudio()
        cleanUp()
        Feedback.tap(.soft)
    }

    private func cleanUp() {
        if engine.isRunning { engine.stop() }
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        task?.finish()
        task = nil
        request = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private nonisolated static func feeder(_ req: SFSpeechAudioBufferRecognitionRequest) -> AVAudioNodeTapBlock {
        { buffer, _ in req.append(buffer) }
    }

    private nonisolated static func handler(_ onMain: @escaping @MainActor (String?, Bool, Bool) -> Void)
        -> (SFSpeechRecognitionResult?, Error?) -> Void {
        { result, error in
            let said = result?.bestTranscription.formattedString
            let final = result?.isFinal ?? false
            let failed = error != nil
            Task { @MainActor in onMain(said, final, failed) }
        }
    }
}
