import AVFoundation
import Foundation

/// The one sound a call makes when it connects: three soft bell notes going
/// up, made in code, so it copies nobody's. The website's is the same
/// (js/bot-sound.js). Both iPhone apps carry this file.
@MainActor
enum CallSound {
    /// Pitch in Hz, when it starts and how long it rings, in seconds.
    private nonisolated static let notes: [(hz: Double, at: Double, length: Double)] = [
        (659.25, 0, 0.3), (987.77, 0.09, 0.32), (1318.5, 0.18, 0.4)
    ]
    nonisolated static let period = 0.58
    /// How fast each note fades.
    private nonisolated static let decay = 7.0

    private static var player: AVAudioPlayer?
    private static let sound = connected()

    /// Plays it, and comes back once it's over: the microphone opens after
    /// it, so it's never taken for something you said.
    static func playConnected() async {
        player = try? AVAudioPlayer(data: sound)
        guard player?.play() == true else { return }
        try? await Task.sleep(for: .seconds(period))
    }

    /// A small WAV in memory: mono, 16-bit, 22.05 kHz.
    nonisolated static func connected() -> Data {
        let rate = 22_050.0
        let count = Int(period * rate)
        var samples = [Double](repeating: 0, count: count)
        for n in notes {
            let start = Int(n.at * rate)
            let len = min(Int(n.length * rate), count - start)
            guard len > 0 else { continue }
            for i in 0..<len {
                let x = Double(i) / rate
                // A 6 ms fade in and out so nothing clicks; bells fade away.
                let edge = min(1, x / 0.006, (n.length - x) / 0.006)
                let env = exp(-x * decay)
                let w = 2 * Double.pi * n.hz * x
                // A touch of the octave above makes it sound like a bell, not a beep.
                let tone = sin(w) + 0.28 * sin(2 * w) + 0.08 * sin(3 * w)
                samples[start + i] += tone * env * max(0, edge)
            }
        }
        let peak = samples.map { abs($0) }.max() ?? 1
        let gain = peak > 0 ? 0.7 / peak : 0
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
