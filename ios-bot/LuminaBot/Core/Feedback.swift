import UIKit
import AudioToolbox

/// Taps and small sounds, following Settings > Sound. Read straight from
/// UserDefaults so any view can use them without the settings object.
enum Feedback {
    private static var d: UserDefaults { .standard }
    private static func on(_ key: String, default value: Bool) -> Bool {
        d.object(forKey: "set." + key) as? Bool ?? value
    }

    static var hapticsOn: Bool { on("haptics", default: true) }

    /// A tap you feel, when haptics are on.
    static func tap(_ style: UIImpactFeedbackGenerator.FeedbackStyle = .light) {
        guard hapticsOn else { return }
        UIImpactFeedbackGenerator(style: style).impactOccurred()
    }

    /// A call connected or ended. System sounds 1113 and 1114 are the
    /// short start and stop tones iPhone uses for recording.
    static func callTone(start: Bool) {
        guard on("callSounds", default: true), !DemoMode.isOn else { return }
        AudioServicesPlaySystemSound(start ? 1113 : 1114)
    }

    /// A reply arrived in a chat (1003 is the soft "received" tick).
    static func replyArrived() {
        guard on("replySound", default: false), !DemoMode.isOn else { return }
        AudioServicesPlaySystemSound(1003)
    }
}
