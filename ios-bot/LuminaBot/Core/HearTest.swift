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
        // The first turn of a call that starts in the wrong language.
        for f in files { SpeechEars.forget(); await one(dir.appendingPathComponent(f), ["th-TH", "en-US"], first: f.hasPrefix("th") || f.hasPrefix("mix") ? "en-US" : "th-TH", "cold") }
        // A call that goes on: starts with what was heard last.
        SpeechEars.forget()
        var last = "th-TH"
        for f in files { last = await one(dir.appendingPathComponent(f), ["th-TH", "en-US"], first: last, "going") ?? last }
        // Each language alone, to see how sure it is.
        for f in files where f.hasPrefix("th") || f.hasPrefix("mix") {
            await one(dir.appendingPathComponent(f), ["en-US"], first: "en-US", "alone")
            await one(dir.appendingPathComponent(f), ["th-TH"], first: "th-TH", "alone")
        }
        print("HEAR DONE")
        exit(0)
    }

    @discardableResult
    static func one(_ url: URL, _ langs: [String], first: String, _ kind: String) async -> String? {
        guard let file = try? AVAudioFile(forReading: url),
              let all = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
              (try? file.read(into: all)) != nil, let data = all.floatChannelData?[0] else { print("HEAR cannot read \(url.path)"); return nil }
        let t0 = Date()
        func at() -> String { String(format: "%5.2f", -t0.timeIntervalSinceNow) }
        print("CLIP \(url.lastPathComponent) \(kind):\(langs.joined(separator: "+")):\(first) \(String(format: "%.1f", Double(file.length) / file.processingFormat.sampleRate))s")
        SpeechEars.log = { print("  \(at()) \($0)") }
        let ears = SpeechEars(SpeechEars.recognizers(langs), first: first)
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
        for _ in 0..<35 where !ears.allDone { try? await Task.sleep(for: .milliseconds(100)) }
        print("  \(at()) DONE \(ears.allDone)")
        for e in ears.ears { print("  HEARD \(e.locale) c=\(e.confidence.map { String(format: "%.2f", $0) } ?? "-") done=\(e.tried) | \(e.text)") }
        let b = ears.best(preferred: first)
        print("  BEST(\(first)) \(b?.locale ?? "-") | \(b?.text ?? "")")
        ears.cancel()
        SpeechEars.log = nil
        try? await Task.sleep(for: .milliseconds(400))
        return b?.locale
    }
}
#endif
