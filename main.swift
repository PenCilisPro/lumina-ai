import AVFoundation
import Foundation
import Speech

setvbuf(stdout, nil, _IOLBF, 0)
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let urls = try FileManager.default.contentsOfDirectory(atPath: dir.path).filter { $0.hasSuffix(".wav") }.sorted().map { dir.appendingPathComponent($0) }

func late<T: Sendable>(_ s: Double, _ work: @escaping @Sendable () async throws -> T) async throws -> T {
    try await withThrowingTaskGroup(of: T.self) { g in
        g.addTask { try await work() }
        g.addTask { try await Task.sleep(for: .seconds(s)); throw CancellationError() }
        let r = try await g.next()!; g.cancelAll(); return r
    }
}

@available(macOS 26.0, *)
func all() async {
    print("NEW speech \(SpeechTranscriber.isAvailable) \(await SpeechTranscriber.supportedLocales.map(\.identifier).sorted())")
    print("NEW dictation \(await DictationTranscriber.supportedLocales.map(\.identifier).sorted())")
    func words(_ t: AttributedString, _ alt: [AttributedString]) -> String { ([t] + alt).map { String($0.characters) }.joined(separator: " ## ") }
    let kinds: [(String, String)] = [("st", "en-US"), ("st", "en-GB"), ("st", "en-IN"), ("st", "en-SG"), ("st", "th-TH"),
                                     ("dt", "en-US"), ("dt-accent", "en-US"), ("dt-short-accent", "en-US"), ("dt-short-accent", "en-SG")]
    for (kind, id) in kinds {
        let locale = Locale(identifier: id)
        var fails = 0
        for u in urls {
            let t0 = Date()
            do {
                let line: String = try await late(kind == "st" && fails == 0 && u == urls[0] ? 420 : 60) {
                    let file = try AVAudioFile(forReading: u)
                    if kind == "st" {
                        let m = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.alternativeTranscriptions], attributeOptions: [.transcriptionConfidence])
                        if let ask = try await AssetInventory.assetInstallationRequest(supporting: [m]) { try await ask.downloadAndInstall() }
                        let a = SpeechAnalyzer(modules: [m])
                        async let got: String = { var s: [String] = []; for try await x in m.results { s.append(words(x.text, Array(x.alternatives.dropFirst().prefix(3)))) }; return s.joined(separator: " ~~ ") }()
                        if let end = try await a.analyzeSequence(from: file) { try await a.finalizeAndFinish(through: end) } else { await a.cancelAndFinishNow() }
                        return try await got
                    }
                    var hints: Set<DictationTranscriber.ContentHint> = []
                    if kind.contains("short") { hints.insert(.shortForm) }
                    if kind.contains("accent") { hints.insert(.atypicalSpeech) }
                    let m = DictationTranscriber(locale: locale, contentHints: hints, transcriptionOptions: [], reportingOptions: [.alternativeTranscriptions], attributeOptions: [.transcriptionConfidence])
                    if let ask = try await AssetInventory.assetInstallationRequest(supporting: [m]) { try await ask.downloadAndInstall() }
                    let a = SpeechAnalyzer(modules: [m])
                    async let got: String = { var s: [String] = []; for try await x in m.results { s.append(words(x.text, Array(x.alternatives.dropFirst().prefix(3)))) }; return s.joined(separator: " ~~ ") }()
                    if let end = try await a.analyzeSequence(from: file) { try await a.finalizeAndFinish(through: end) } else { await a.cancelAndFinishNow() }
                    return try await got
                }
                fails = 0
                print("R|\(kind):\(id)|\(u.deletingPathExtension().lastPathComponent)|1|\(line)|t=\(String(format: "%.2f", -t0.timeIntervalSinceNow))")
            } catch {
                fails += 1
                print("NEW \(kind):\(id) \(u.lastPathComponent) \(error)")
                if fails > 1 { break }
            }
        }
    }
}
if #available(macOS 26.0, *) { await all() } else { print("NEW needs macOS 26") }
print("DONE")
