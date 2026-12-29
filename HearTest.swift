#if DEBUG
import AVFoundation
import Speech

/// Plays recorded speech into the call's recognizers at the pace of a real
/// microphone and prints every step. -HearDir <folder of wav files>
@MainActor
enum HearTest {
    static func run() async -> Never {
        setvbuf(stdout, nil, _IOLBF, 0)
        let dir = URL(fileURLWithPath: UserDefaults.standard.string(forKey: "HearDir") ?? "/")
        print("HEAR auth \(SFSpeechRecognizer.authorizationStatus().rawValue)")
        let st = await withCheckedContinuation { c in
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { print("HEAR waited 15 s for permission") }
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0.rawValue) }
        }
        print("HEAR auth now \(st) (3 is allowed)")
        for id in ["en-US", "th-TH"] {
            let r = SFSpeechRecognizer(locale: Locale(identifier: id))
            print("HEAR \(id) available \(r?.isAvailable ?? false) onDevice \(r?.supportsOnDeviceRecognition ?? false)")
        }
        let files = ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).filter { $0.hasSuffix(".wav") }.sorted()
        let kind = UserDefaults.standard.string(forKey: "HearKind") ?? "call"
        // long: the long recordings over and over, to catch one that stops.
        let long = files.filter { $0.contains("dictation") || $0.contains("weekend") }
        for f in kind == "long" ? (0..<6).flatMap({ _ in long }) : files {
            let thai = f.hasPrefix("th") || f.hasPrefix("mix")
            await one(dir.appendingPathComponent(f), ["th-TH", "en-US"], first: thai ? "th-TH" : "en-US", kind, kind != "box")
        }
        // Thai heard as a search and as dictation, alone.
        for f in files where f.hasPrefix("th") || f.hasPrefix("mix") {
            _ = f
            _ = f
        }
        print("NEWER \(NewerSpeech.shared.kind?.rawValue ?? "-") \(NewerSpeech.shared.state)"); print("HEAR DONE")
        exit(0)
    }

    @discardableResult
    static func one(_ url: URL, _ langs: [String], first: String, _ kind: String, _ talk: Bool) async -> String? {
        guard let file = try? AVAudioFile(forReading: url),
              let all = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
              (try? file.read(into: all)) != nil, let data = all.floatChannelData?[0] else { print("HEAR cannot read \(url.path)"); return nil }
        let t0 = Date()
        func at() -> String { String(format: "%5.2f", -t0.timeIntervalSinceNow) }
        print("CLIP \(url.lastPathComponent) \(kind):\(langs.joined(separator: "+")):\(first) \(String(format: "%.1f", Double(file.length) / file.processingFormat.sampleRate))s")
        let ears = SpeechEars(SpeechEars.recognizers(langs), first: first, talk: talk)
        if ears.isEmpty { print("  no recognizer available"); return nil }
        ears.start {}
        let tap = ears.tapBlock()
        let n = 2400
        let rate = file.processingFormat.sampleRate
        let total = Int(all.frameLength) + Int(rate * 2.6)
        var i = 0
        let when = AVAudioTime(hostTime: mach_absolute_time())
        while i < total {
            let b = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(n))!
            b.frameLength = AVAudioFrameCount(n)
            for k in 0..<n { b.floatChannelData![0][k] = i + k < Int(all.frameLength) ? data[i + k] : Float.random(in: -0.001...0.001) }
            tap(b, when)
            i += n
            let due = Double(i) / rate + t0.timeIntervalSinceReferenceDate - Date().timeIntervalSinceReferenceDate
            if due > 0 { try? await Task.sleep(for: .seconds(due)) }
        }
        print("  \(at()) END rescued=\(ears.rescued) voice=\(String(format: "%.1f", ears.voice)) quiet=\(ears.quietFor.map { String(format: "%.1f", $0) } ?? "-")")
        ears.endAudio()
        for _ in 0..<45 where !ears.allDone { try? await Task.sleep(for: .milliseconds(100)) }
        print("  \(at()) DONE \(ears.allDone)")
        for e in ears.ears { print("  HEARD \(e.locale) c=\(e.confidence.map { String(format: "%.2f", $0) } ?? "-") done=\(e.tried) | \(e.text)") }
        let b = ears.best(preferred: first)
        print("R|\(kind)|\(url.deletingPathExtension().lastPathComponent)|\(ears.ears.first { $0.locale == b?.locale }?.confidence.map { String(format: "%.2f", $0) } ?? "0")|\(([b?.text ?? ""] + (SpeechEars.doubt?.others ?? [])).joined(separator: " ## "))")
        print("  BEST(\(first)) \(b?.locale ?? "-") | \(b?.text ?? "")")
        ears.cancel()
        try? await Task.sleep(for: .milliseconds(400))
        return b?.locale
    }
}
#endif
