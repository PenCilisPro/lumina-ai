import AVFoundation
import Foundation
import Speech

/// Plays each recording into the app's own NewerEar the way the microphone
/// does, and writes down what comes out.
@available(macOS 26.0, *)
@MainActor
func hear(_ u: URL, _ kit: NewerSpeech.Kit) async throws -> (SpeechEars.Got, Double, Double) {
    let file = try AVAudioFile(forReading: u)
    var last: SpeechEars.Got?, first: Date?
    let t0 = Date()
    let ear = NewerEar(kit) { got in
        if first == nil, !(got.text ?? "").isEmpty { first = Date() }
        if got.final || got.error != nil { last = got }
    }
    while file.framePosition < file.length {
        guard let b = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 1024) else { break }
        try file.read(into: b, frameCount: 1024)
        if b.frameLength == 0 { break }
        ear.append(b)
        try await Task.sleep(for: .seconds(Double(b.frameLength) / b.format.sampleRate / 4))
    }
    ear.endAudio()
    let t1 = Date()
    for _ in 0..<200 where last == nil { try await Task.sleep(for: .milliseconds(50)) }
    ear.cancel()
    return (last ?? SpeechEars.Got(error: "nothing in 10 s"), -(first ?? Date()).timeIntervalSince(t0) * -1, Date().timeIntervalSince(t1))
}

setvbuf(stdout, nil, _IOLBF, 0)
if #available(macOS 26.0, *) {
    let dir = URL(fileURLWithPath: CommandLine.arguments[1])
    let urls = try FileManager.default.contentsOfDirectory(atPath: dir.path).filter { $0.hasSuffix(".wav") }.sorted().map { dir.appendingPathComponent($0) }
    print("NEW newest \(SpeechTranscriber.isAvailable) \(await SpeechTranscriber.supportedLocales.map(\.identifier).sorted())")
    print("NEW accent \(await DictationTranscriber.supportedLocales.map(\.identifier).sorted())")
    for kind in NewerSpeech.Kind.allCases {
        do {
            guard let kit = try await NewerSpeech.load(kind) else { print("NEW \(kind) unsupported"); continue }
            print("NEW \(kind) ready \(kit.locale.identifier) \(kit.format)")
            for u in urls {
                let (g, a, b) = try await hear(u, kit)
                print("R|\(kind.rawValue)|\(u.deletingPathExtension().lastPathComponent)|\(g.confidence ?? -1)|\(g.text ?? "")|\(g.others.joined(separator: " ## "))|\(g.error ?? "")|first=\(String(format: "%.2f", a)) end=\(String(format: "%.2f", b))")
            }
        } catch { print("NEW \(kind) \(error)") }
    }
}
print("DONE")
