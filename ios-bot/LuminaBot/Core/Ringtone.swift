import AVFoundation
import Foundation

/// Lumina Bot's own ringing sounds, made in code from a few soft bell
/// notes, so none of them copy Apple's. One plays while a call connects.
@MainActor
final class Ringtone {
    static let shared = Ringtone()

    /// A note: pitch in Hz, when it starts and how long it rings, in seconds.
    struct Note { let hz: Double; let at: Double; let length: Double }

    struct Tone: Identifiable {
        let id: String
        let name: String
        let notes: [Note]
        /// One ring, gap included; it repeats while the call connects.
        let period: Double
        /// How fast each note fades: higher is a shorter, plucked sound.
        let decay: Double
    }

    static let all: [Tone] = [
        Tone(id: "moonbeam", name: "Moonbeam",
             notes: [Note(hz: 659.25, at: 0, length: 1.1), Note(hz: 987.77, at: 0.22, length: 1.3)],
             period: 2.4, decay: 3.2),
        Tone(id: "pebble", name: "Pebble",
             notes: [Note(hz: 783.99, at: 0, length: 0.4), Note(hz: 1046.5, at: 0.13, length: 0.4),
                     Note(hz: 1318.5, at: 0.26, length: 0.6)],
             period: 1.8, decay: 7),
        Tone(id: "glass", name: "Glass",
             notes: [Note(hz: 880, at: 0, length: 1.4), Note(hz: 1318.5, at: 0.02, length: 1.4),
                     Note(hz: 1174.7, at: 0.6, length: 1.4), Note(hz: 1760, at: 0.62, length: 1.4)],
             period: 2.8, decay: 2.6),
        Tone(id: "firefly", name: "Firefly",
             notes: [Note(hz: 1174.7, at: 0, length: 0.25), Note(hz: 1174.7, at: 0.18, length: 0.25),
                     Note(hz: 1567.98, at: 0.36, length: 0.7)],
             period: 2.0, decay: 6),
        Tone(id: "line", name: "Phone line",
             notes: [Note(hz: 440, at: 0, length: 0.45), Note(hz: 480, at: 0, length: 0.45),
                     Note(hz: 440, at: 0.65, length: 0.45), Note(hz: 480, at: 0.65, length: 0.45)],
             period: 3.0, decay: 0),
    ]

    static func tone(_ id: String) -> Tone { all.first { $0.id == id } ?? all[0] }

    private var player: AVAudioPlayer?
    private var cache: [String: Data] = [:]

    /// Ring once (a preview in Settings) or until `stop()` (a call connecting).
    func play(_ id: String, loop: Bool) {
        let t = Self.tone(id)
        let data = cache[t.id] ?? Self.wav(t)
        cache[t.id] = data
        player?.stop()
        player = try? AVAudioPlayer(data: data)
        player?.numberOfLoops = loop ? -1 : 0
        player?.volume = 1
        player?.prepareToPlay()
        player?.play()
    }

    func stop() {
        guard let p = player else { return }
        player = nil
        p.setVolume(0, fadeDuration: 0.2)
        Task {
            try? await Task.sleep(for: .milliseconds(250))
            p.stop()
        }
    }

    /// The ring as a small WAV in memory: mono, 16-bit, 22.05 kHz.
    nonisolated static func wav(_ t: Tone) -> Data {
        let rate = 22_050.0
        let count = Int(t.period * rate)
        var samples = [Double](repeating: 0, count: count)
        for n in t.notes {
            let start = Int(n.at * rate)
            let len = min(Int(n.length * rate), count - start)
            guard len > 0 else { continue }
            for i in 0..<len {
                let x = Double(i) / rate
                // A 6 ms fade in and out so nothing clicks; bells fade away,
                // the plain line tone holds steady.
                let edge = min(1, x / 0.006, (n.length - x) / 0.006)
                let env = t.decay > 0 ? exp(-x * t.decay) : 1
                let w = 2 * Double.pi * n.hz * x
                // A touch of the octave above makes it sound like a bell, not a beep.
                let tone = t.decay > 0 ? sin(w) + 0.28 * sin(2 * w) + 0.08 * sin(3 * w) : sin(w)
                samples[start + i] += tone * env * max(0, edge)
            }
        }
        let peak = samples.map { abs($0) }.max() ?? 1
        let gain = peak > 0 ? 0.85 / peak : 0
        var pcm = Data(capacity: count * 2)
        for s in samples {
            var v = Int16(max(-1, min(1, s * gain)) * Double(Int16.max)).littleEndian
            withUnsafeBytes(of: &v) { pcm.append(contentsOf: $0) }
        }
        var out = Data()
        func u32(_ v: UInt32) { var x = v.littleEndian; withUnsafeBytes(of: &x) { out.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { var x = v.littleEndian; withUnsafeBytes(of: &x) { out.append(contentsOf: $0) } }
        out.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + pcm.count))
        out.append(contentsOf: Array("WAVE".utf8))
        out.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1)
        u32(UInt32(rate)); u32(UInt32(rate) * 2); u16(2); u16(16)
        out.append(contentsOf: Array("data".utf8)); u32(UInt32(pcm.count))
        out.append(pcm)
        return out
    }
}
