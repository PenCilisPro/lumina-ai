import AVFoundation
import Foundation
import Observation
import Speech

/// Whatever is hearing a stretch of a turn: Apple's usual recognizer or the
/// newer one below. EarFeed gives it the sound.
protocol EarSink: AnyObject {
    func append(_ audioPCMBuffer: AVAudioPCMBuffer)
    func endAudio()
}
protocol EarTask: AnyObject {
    func cancel()
}
extension SFSpeechAudioBufferRecognitionRequest: EarSink {}
extension SFSpeechRecognitionTask: EarTask {}

/// Apple's speech recognition from iOS 26, a switch under Voice and sound in
/// Lumina Bot. For English only: that's where an accent costs words, and the
/// usual recognizer already gets Thai right (2 of 100 words wrong). It runs
/// on the iPhone and is free. Off, and in the main app, nothing changes.
///
/// This is the new model, SpeechTranscriber. Nobody has measured it with a
/// Thai accent yet: it runs on no Mac that GitHub has, nor in the Simulator.
/// The other one, DictationTranscriber told to expect a heavy accent, was
/// measured and left out: 28 of 100 words wrong against 24 for the usual
/// recognizer on the same 48 recordings (Dec 29 2026).
@MainActor
@Observable
final class NewerSpeech {
    enum State: Equatable { case off, loading, ready, unsupported, failed }

    static let shared = NewerSpeech()
    static let key = "voice.newer"

    private(set) var on: Bool
    private(set) var state = State.off
    @ObservationIgnored private var kit: Kit?
    @ObservationIgnored private var go = 0

    /// What a recognizer needs that takes a moment to find out.
    struct Kit {
        let locale: Locale
        let format: AVAudioFormat
    }

    static var possible: Bool { if #available(iOS 26.0, macOS 26.0, *) { return true } else { return false } }

    private init() { on = UserDefaults.standard.bool(forKey: Self.key) }

    func turn(on yes: Bool) {
        UserDefaults.standard.set(yes, forKey: Self.key)
        on = yes
        kit = nil
        state = .off
        go += 1
        SpeechEars.forget()
        getReady()
    }

    /// Finds the model, and downloads it when the iPhone doesn't have it.
    /// Until that's done the usual recognizer listens.
    func getReady() {
        guard on, state != .loading, state != .ready else { return }
        guard #available(iOS 26.0, macOS 26.0, *) else { state = .unsupported; return }
        state = .loading
        go += 1
        let mine = go
        Task {
            var found: Kit?, now = State.unsupported
            do {
                found = try await Self.load()
                if found != nil { now = .ready }
            } catch { now = .failed }
            guard mine == go else { return }
            kit = found
            state = now
        }
        // It never says so when it's stuck (seen in the Simulator).
        Task {
            try? await Task.sleep(for: .seconds(300))
            guard mine == go, state == .loading else { return }
            go += 1
            state = .failed
        }
    }

    /// For a recognizer in this language, when it's on and ready.
    func kit(for locale: String) -> Kit? { locale.hasPrefix("en") ? kit : nil }

    @available(iOS 26.0, macOS 26.0, *)
    static func load() async throws -> Kit? {
        let want = Locale(identifier: SpeechLanguages.locale(for: "en") ?? "en-US")
        guard SpeechTranscriber.isAvailable, let locale = await SpeechTranscriber.supportedLocale(equivalentTo: want), locale.language.languageCode?.identifier == "en" else { return nil }
        let module = NewerEar.module(locale)
        if let ask = try await AssetInventory.assetInstallationRequest(supporting: [module]) { try await ask.downloadAndInstall() }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else { return nil }
        // The model stays in memory after this, so your first words aren't
        // kept waiting for it.
        let warm = SpeechAnalyzer(modules: [module], options: NewerEar.options)
        try? await warm.prepareToAnalyze(in: format)
        await warm.cancelAndFinishNow()
        return Kit(locale: locale, format: format)
    }
}

/// What the newer recognizer has written: phrase by phrase, the last of which
/// can still change.
struct WrittenPieces {
    private var done = ""
    private var open = ""
    private(set) var sure: [Float] = []
    private(set) var others: [String] = []

    var text: String { Self.join(done, open) }
    var confidence: Float? { sure.isEmpty ? nil : sure.reduce(0, +) / Float(sure.count) }

    mutating func add(_ words: String, final: Bool, sure s: [Float] = [], others o: [String] = []) {
        guard final else { open = words; return }
        // The other guesses are for the whole of it, as with the usual one.
        others = o.isEmpty ? others.map { Self.join($0, words) } : o.map { Self.join(done, $0) }
        done = Self.join(done, words)
        open = ""
        sure += s
    }

    private static func join(_ a: String, _ b: String) -> String {
        let x = a.trimmingCharacters(in: .whitespacesAndNewlines), y = b.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let first = y.first, !x.isEmpty else { return x + y }
        return first.isPunctuation ? x + y : x + " " + y
    }
}

/// One go of the newer recognizer, used the way the usual one is: sound goes
/// in as it comes, the words so far come out, and at the end how sure it is.
@available(iOS 26.0, macOS 26.0, *)
final class NewerEar: EarSink, EarTask, @unchecked Sendable {
    static func module(_ locale: Locale) -> SpeechTranscriber {
        SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults, .alternativeTranscriptions],
                          attributeOptions: [.transcriptionConfidence])
    }

    /// Runs until it's finished; `each` gets everything written so far.
    private static func read(_ module: SpeechTranscriber, _ each: @Sendable (WrittenPieces) async -> Void) async throws -> WrittenPieces {
        var w = WrittenPieces()
        for try await r in module.results {
            let words = String(r.text.characters)
            if r.isFinal {
                let sure = r.text.runs.compactMap { $0[AttributeScopes.SpeechAttributes.ConfidenceAttribute.self].map { Float($0) } }
                w.add(words, final: true, sure: sure, others: Array(r.alternatives.map { String($0.characters) }.filter { $0 != words }.prefix(3)))
            } else {
                w.add(words, final: false)
            }
            await each(w)
        }
        return w
    }

    static let options = SpeechAnalyzer.Options(priority: .userInitiated, modelRetention: .processLifetime)

    private let analyzer: SpeechAnalyzer
    private let format: AVAudioFormat
    private let input: AsyncStream<AnalyzerInput>.Continuation
    private let lock = NSLock()
    private var converter: AVAudioConverter?
    private var over = false
    private var work: Task<Void, Never>?

    init(_ kit: NewerSpeech.Kit, _ onMain: @escaping @MainActor (SpeechEars.Got) -> Void) {
        let module = Self.module(kit.locale)
        let (sound, input) = AsyncStream.makeStream(of: AnalyzerInput.self)
        let analyzer = SpeechAnalyzer(modules: [module], options: Self.options)
        self.analyzer = analyzer
        self.input = input
        format = kit.format
        work = Task.detached(priority: .userInitiated) {
            let reader = Task {
                try await Self.read(module) { w in await onMain(SpeechEars.Got(text: w.text)) }
            }
            do {
                // Ends when endAudio() is called.
                if let last = try await analyzer.analyzeSequence(sound) {
                    try await analyzer.finalizeAndFinish(through: last)
                } else {
                    await analyzer.cancelAndFinishNow()
                }
                let w = try await reader.value
                await onMain(SpeechEars.Got(text: w.text, final: true, confidence: w.confidence, others: w.others))
            } catch {
                reader.cancel()
                await analyzer.cancelAndFinishNow()
                let e = error as NSError
                await onMain(SpeechEars.Got(error: "\(e.domain) \(e.code)"))
            }
        }
    }

    /// On the audio thread. The model wants its own kind of sound.
    func append(_ buffer: AVAudioPCMBuffer) {
        lock.lock(); defer { lock.unlock() }
        guard !over, buffer.frameLength > 0 else { return }
        if converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: format)
            converter?.primeMethod = .none
        }
        let room = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 64
        guard let converter, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: room) else { return }
        var given = false, problem: NSError?
        converter.convert(to: out, error: &problem) { _, status in
            status.pointee = given ? .noDataNow : .haveData
            defer { given = true }
            return given ? nil : buffer
        }
        if problem == nil, out.frameLength > 0 { input.yield(AnalyzerInput(buffer: out)) }
    }

    func endAudio() {
        lock.lock(); defer { lock.unlock() }
        over = true
        input.finish()
    }

    func cancel() {
        endAudio()
        work?.cancel()
        let analyzer = analyzer
        Task { await analyzer.cancelAndFinishNow() }
    }
}
