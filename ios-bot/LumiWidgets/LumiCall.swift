import ActivityKit
import AppIntents
import Foundation

// Shared by the app and the widget extension: what a call's Live Activity
// carries, and the intents behind "Hey Siri, talk to Lumi", the Control
// Center button, and the Mute and End buttons on the Dynamic Island.

/// A call shown on the Dynamic Island and the Lock Screen.
struct LumiCallAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var status: LumiCallStatus
        /// When the call started, for the running call time.
        var startedAt: Date
        /// What the companion said last (cut short), or what you're saying.
        var lastLine: String
        var muted: Bool
        /// How loud, 0 to 4: sets the sound-wave bars.
        var level: Int
    }

    /// The companion's (or group's) name.
    var name: String
    /// The companion's colours, so the mascot matches the call.
    var colorA: UInt32
    var colorB: UInt32
    /// The companion's face style (index into `FaceStyle.all`).
    var face: Int
    /// The companion's body (`BodyShape.id`); nil is the blob, or Lumi's moon.
    var shape: String? = nil
}

enum LumiCallStatus: String, Codable, Hashable {
    case calling, listening, thinking, talking

    var label: String {
        switch self {
        case .calling: return String(localized: "Calling")
        case .listening: return String(localized: "Listening")
        case .thinking: return String(localized: "Thinking")
        case .talking: return String(localized: "Talking")
        }
    }

    var mood: Mood {
        switch self {
        case .calling: return .idle
        case .listening: return .listening
        case .thinking: return .thinking
        case .talking: return .talking
        }
    }
}

/// How an intent reaches the call screen. Intents run in the app's process
/// (`openAppWhenRun`, `LiveActivityIntent`), so a notification is enough.
enum LumiCallBridge {
    static let startCall = Notification.Name("luminabot.startCall")
    static let endCall = Notification.Name("luminabot.endCall")
    static let toggleMute = Notification.Name("luminabot.toggleMute")
    /// A "talk to Lumi" that arrived before the screen was listening (cold start).
    @MainActor static var pendingStart = false
}

/// "Hey Siri, talk to Lumi in Lumina Bot", the Action Button and the
/// Control Center button: opens the app straight into a call with Lumi.
struct StartLumiCallIntent: AppIntent {
    static let title: LocalizedStringResource = "Talk to Lumi"
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        LumiCallBridge.pendingStart = true
        NotificationCenter.default.post(name: LumiCallBridge.startCall, object: nil)
        return .result()
    }
}

/// The End button on the Dynamic Island and the Lock Screen.
struct EndLumiCallIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "End call"

    @MainActor
    func perform() async throws -> some IntentResult {
        NotificationCenter.default.post(name: LumiCallBridge.endCall, object: nil)
        return .result()
    }
}

/// The Mute button on the expanded Dynamic Island.
struct ToggleLumiMuteIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Mute or unmute"

    @MainActor
    func perform() async throws -> some IntentResult {
        NotificationCenter.default.post(name: LumiCallBridge.toggleMute, object: nil)
        return .result()
    }
}
