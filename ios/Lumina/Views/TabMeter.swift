#if DEBUG
import SwiftUI
import QuartzCore

/// Which variant this launch is, from launch arguments.
enum Measure {
    static var oldBar: Bool { UserDefaults.standard.bool(forKey: "OldBar") }
    static var slide: Bool { UserDefaults.standard.bool(forKey: "Slide") }
    static var rounds: Int { max(UserDefaults.standard.integer(forKey: "Rounds"), 1) }
    static var pause: Int { max(UserDefaults.standard.integer(forKey: "Pause"), 100) }
}

/// Frame gaps in the 0.7 s after each tab switch: when a frame could be
/// drawn again, and how often the main thread missed one after that.
@MainActor final class TabMeter: NSObject {
    private var stamps: [CFTimeInterval] = []
    private var lines: [String] = []
    private var link: CADisplayLink?

    override init() {
        super.init()
        link = CADisplayLink(target: self, selector: #selector(tick))
        link?.add(to: .main, forMode: .common)
    }

    @objc private func tick() { stamps.append(CACurrentMediaTime()) }

    func measure(_ name: String, _ change: () -> Void) async {
        stamps = []
        try? await Task.sleep(for: .milliseconds(100))
        let before = stamps.last ?? CACurrentMediaTime()
        stamps = [before]
        let start = CACurrentMediaTime()
        change()
        try? await Task.sleep(for: .milliseconds(700))
        let t = stamps
        let gaps = zip(t.dropFirst(), t).map { ($0 - $1) * 1000 }
        let first = t.dropFirst().first.map { ($0 - start) * 1000 } ?? -1
        let worst = gaps.max() ?? -1
        let missed = gaps.reduce(0) { $0 + max(Int(($1 / 16.7).rounded()) - 1, 0) }
        lines.append(String(format: "%@ first=%.1f worst=%.1f missed=%d frames=%d", name, first, worst, missed, gaps.count))
    }

    func save() {
        let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("tabs.txt")
        try? (lines.joined(separator: "\n") + "\n").write(to: url, atomically: true, encoding: .utf8)
    }
}

/// The old bar or the new one, whichever this launch asked for.
struct Measured<Old: View, New: View>: View {
    let old: Old
    let new: New
    var body: some View {
        if Measure.oldBar { old } else { new }
    }
}
#endif
