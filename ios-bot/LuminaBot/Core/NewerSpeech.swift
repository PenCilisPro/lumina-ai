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
/// Nobody has measured it with a Thai accent yet: it doesn't run in the
/// Simulator or on an Intel Mac.
@MainActor
@Observable
final class NewerSpeech {
    enum Kind: String, CaseIterable {
        /// The usual on-device model, told to expect a heavy accent.
        case accent
        /// The new model, which has no such setting.
        case newest
    }
    enum State: Equatable { case off, loading, ready, unsupported, failed }

    static let shared = NewerSpeech()
    static let key = "voice.newer"

    /// What's switched on, or nil.
    private(set) var kind: Kind?
    private(set) var state = State.off
    @ObservationIgnored private var kit: Kit?
    @ObservationIgnored private var turn = 0

    /// What a recognizer needs that takes a moment to find out.
    struct Kit {
        let kind: Kind
        let locale: Locale
        let format: AVAudioFormat
    }

    static var possible: Bool { if #available(iOS 26.0, macOS 26.0, *) { return true } else { return false } }

    private init() { kind = UserDefaults.standard.string(forKey: Self.key).flatMap(Kind.init) }

    /// Switch it on, over to the other kind, or off with nil.
    func choose(_ k: Kind?) {
        UserDefaults.standard.set(k?.rawValue, forKey: Self.key)
        kind = k
        kit = nil
        state = .off
        turn += 1
        SpeechEars.forget()
        getReady()
    }

    /// Finds the model, and downloads it when the iPhone doesn't have it.
    /// Until that's done the usual recognizer listens.
    func getReady() {
        guard let kind, state != .loading, state != .ready else { return }
        guard #available(iOS 26.0, macOS 26.0, *) else { state = .unsupported; return }
        state = .loading
        turn += 1
        let mine = turn
        Task {
            var found: Kit?, now = State.unsupported
            do {
                found = try await Self.load(kind)
                if found != nil { now = .ready }
            } catch { now = .failed }
            guard mine == turn else { return }
            kit = found
            state = now
        }
        // It never says so when it's stuck (seen in the Simulator).
        Task {
            try? await Task.sleep(for: .seconds(300))
            guard mine == turn, state == .loading else { return }
            turn += 1
            state = .failed
        }
    }

    /// For a recognizer in this language, when it's on and ready.
    func kit(for locale: String) -> Kit? { locale.hasPrefix("en") ? kit : nil }

    @available(iOS 26.0, macOS 26.0, *)
    static func load(_ kind: Kind) async throws -> Kit? {
        let want = Locale(identifier: SpeechLanguages.locale(for: "en") ?? "en-US")
        let found: Locale?
        switch kind {
        case .newest: found = SpeechTranscriber.isAvailable ? await SpeechTranscriber.supportedLocale(equivalentTo: want) : nil
        case .accent: found = await DictationTranscriber.supportedLocale(equivalentTo: want)
        }
        guard let locale = found, locale.language.languageCode?.identifier == "en" else { return nil }
        let module = NewerEar.Module(kind, locale)
        if let ask = try await AssetInventory.assetInstallationRequest(supporting: [module.speech]) { try await ask.downloadAndInstall() }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module.speech]) else { return nil }
        // The model stays in memory after this, so your first words aren't
        // kept waiting for it.
        let warm = SpeechAnalyzer(modules: [module.speech], options: NewerEar.options)
        try? await warm.prepareToAnalyze(in: format)
        await warm.cancelAndFinishNow()
        return Kit(kind: kind, locale: locale, format: format)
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
    enum Module {
        case accent(DictationTranscriber), newest(SpeechTranscriber)

        init(_ kind: NewerSpeech.Kind, _ locale: Locale) {
            switch kind {
            case .accent:
                self = .accent(DictationTranscriber(locale: locale, contentHints: [.atypicalSpeech], transcriptionOptions: [.punctuation],
                                                    reportingOptions: [.volatileResults, .alternativeTranscriptions],
                                                    attributeOptions: [.transcriptionConfidence]))
            case .newest:
                self = .newest(SpeechTranscriber(locale: locale, transcriptionOptions: [],
                                                 reportingOptions: [.volatileResults, .alternativeTranscriptions],
                                                 attributeOptions: [.transcriptionConfidence]))
            }
        }

        var speech: any SpeechModule {
            switch self {
            case .accent(let m): return m
            case .newest(let m): return m
            }
        }

        /// Runs until it's finished; `each` gets everything written so far.
        func read(_ each: @Sendable (WrittenPieces) async -> Void) async throws -> WrittenPieces {
            var w = WrittenPieces()
            switch self {
            case .accent(let m):
                for try await r in m.results { Self.put(r.text, r.alternatives, r.isFinal, into: &w); await each(w) }
            case .newest(let m):
                for try await r in m.results { Self.put(r.text, r.alternatives, r.isFinal, into: &w); await each(w) }
            }
            return w
        }

        private static func put(_ text: AttributedString, _ others: [AttributedString], _ final: Bool, into w: inout WrittenPieces) {
            let sure = text.runs.compactMap { $0[AttributeScopes.SpeechAttributes.ConfidenceAttribute.self].map { Float($0) } }
            let words = String(text.characters)
            w.add(words, final: final, sure: final ? sure : [],
                  others: final ? others.map { String($0.characters) }.filter { $0 != words }.prefix(3).map { $0 } : [])
        }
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
        let module = Module(kit.kind, kit.locale)
        let (sound, input) = AsyncStream.makeStream(of: AnalyzerInput.self)
        let analyzer = SpeechAnalyzer(modules: [module.speech], options: Self.options)
        self.analyzer = analyzer
        self.input = input
        format = kit.format
        work = Task.detached(priority: .userInitiated) {
            let reader = Task {
                try await module.read { w in await onMain(SpeechEars.Got(text: w.text)) }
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
