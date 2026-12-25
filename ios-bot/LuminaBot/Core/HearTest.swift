#if DEBUG
import AVFoundation
import Speech

/// Runs recorded speech through Apple's recognizers with different settings
/// and prints what each one wrote. -HearDir <folder of wav files>
@MainActor
enum HearTest {
    static func run() async -> Never {
        setvbuf(stdout, nil, _IOLBF, 0)
        let dir = URL(fileURLWithPath: UserDefaults.standard.string(forKey: "HearDir") ?? "/")
        let st = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0.rawValue) } }
        print("HEAR auth \(st) (3 is allowed)")
        print("HEAR locales \(SFSpeechRecognizer.supportedLocales().map(\.identifier).filter { $0.hasPrefix("en") }.sorted())")
        let files = ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).filter { $0.hasSuffix(".wav") }.sorted()
        await newer(files.map { dir.appendingPathComponent($0) })
        let words = ["Lumi", "Lumina", "Lumina Bot", "hang up", "Bangkok"]
        let runs: [(String, String, [String], SFSpeechRecognitionTaskHint)] = [
            ("en-US", "en-US", [], .dictation), ("en-GB", "en-GB", [], .dictation), ("en-SG", "en-SG", [], .dictation),
            ("en-IN", "en-IN", [], .dictation), ("en-PH", "en-PH", [], .dictation), ("en-ID", "en-ID", [], .dictation),
            ("en-US+words", "en-US", words, .dictation), ("en-US+none", "en-US", [], .unspecified), ("en-US+search", "en-US", [], .search),
        ]
        for (name, id, hints, task) in runs {
            guard let r = SFSpeechRecognizer(locale: Locale(identifier: id)) else { print("HEAR no \(id)"); continue }
            print("HEAR \(name) available \(r.isAvailable) onDevice \(r.supportsOnDeviceRecognition)")
            guard r.isAvailable else { continue }
            for f in files { await one(dir.appendingPathComponent(f), r, name, hints, task) }
        }
        print("HEAR DONE")
        exit(0)
    }

    final class Once { var done = false }

    static func one(_ url: URL, _ r: SFSpeechRecognizer, _ name: String, _ hints: [String], _ hint: SFSpeechRecognitionTaskHint) async {
        let q = SFSpeechURLRecognitionRequest(url: url)
        q.shouldReportPartialResults = false
        q.taskHint = hint
        q.addsPunctuation = true
        q.contextualStrings = hints
        let once = Once()
        let line: String = await withCheckedContinuation { c in
            let end: @Sendable (String) -> Void = { s in
                DispatchQueue.main.async { if !once.done { once.done = true; c.resume(returning: s) } }
            }
            let t = r.recognitionTask(with: q, resultHandler: handler(end))
            DispatchQueue.main.asyncAfter(deadline: .now() + 12) { end("ERR timeout"); t.cancel() }
        }
        print("R|\(name)|\(url.deletingPathExtension().lastPathComponent)|\(line)")
    }

    nonisolated static func handler(_ end: @escaping @Sendable (String) -> Void) -> (SFSpeechRecognitionResult?, Error?) -> Void {
        { result, error in
            if let result, result.isFinal {
                let c = result.bestTranscription.segments.map(\.confidence)
                let mean = c.isEmpty ? 0 : c.reduce(0, +) / Float(c.count)
                let all = result.transcriptions.map(\.formattedString)
                end(String(format: "%.2f", mean) + "|" + all.joined(separator: " ## "))
            } else if let error { end("ERR \((error as NSError).domain) \((error as NSError).code)") }
        }
    }

    /// Apple's newer recognizers, iOS 26.
    static func newer(_ urls: [URL]) async {
        guard #available(iOS 26.0, *) else { return }
        print("HEAR SpeechTranscriber \(SpeechTranscriber.isAvailable) \(await SpeechTranscriber.supportedLocales.map(\.identifier).sorted())")
        print("HEAR DictationTranscriber \(await DictationTranscriber.supportedLocales.map(\.identifier).sorted())")
        for kind in ["speech", "dictation"] {
            for u in urls {
                do {
                    let locale = Locale(identifier: "en-US")
                    var text = ""
                    let file = try AVAudioFile(forReading: u)
                    if kind == "speech" {
                        guard SpeechTranscriber.isAvailable else { break }
                        let m = SpeechTranscriber(locale: locale, preset: .transcription)
                        if let ask = try await AssetInventory.assetInstallationRequest(supporting: [m]) { try await ask.downloadAndInstall() }
                        let a = SpeechAnalyzer(modules: [m])
                        async let got: String = { var s = ""; for try await x in m.results { s += String(x.text.characters) }; return s }()
                        if let end = try await a.analyzeSequence(from: file) { try await a.finalizeAndFinish(through: end) }
                        text = try await got
                    } else {
                        let m = DictationTranscriber(locale: locale, preset: .shortDictation)
                        if let ask = try await AssetInventory.assetInstallationRequest(supporting: [m]) { try await ask.downloadAndInstall() }
                        let a = SpeechAnalyzer(modules: [m])
                        async let got: String = { var s = ""; for try await x in m.results { s += String(x.text.characters) }; return s }()
                        if let end = try await a.analyzeSequence(from: file) { try await a.finalizeAndFinish(through: end) }
                        text = try await got
                    }
                    print("R|new-\(kind)|\(u.deletingPathExtension().lastPathComponent)|1|\(text)")
                } catch { print("HEAR new-\(kind) \(error)"); break }
            }
        }
    }
}
#endif
