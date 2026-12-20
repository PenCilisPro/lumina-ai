import Foundation
import Observation

/// Lumina Bot's settings, saved in UserDefaults.
/// Defaults: Midnight (pure black) with Lumina's blue-to-violet accent,
/// Lumina Flash (fast, and the free plan's one model), low thinking effort so the
/// companion answers like a text, morning brief 08:00, evening check-in 21:00.
@MainActor
@Observable
final class BotSettings {
    var theme: String { didSet { save("theme", theme); Theme.apply(theme: theme, accent: accent) } }
    var accent: String { didSet { save("accent", accent); Theme.apply(theme: theme, accent: accent) } }
    /// A model id from LuminaModel.all.
    var model: String { didSet { save("model", model) } }
    /// A BotSkill key from the + sheet, or "" for none.
    var skill: String { didSet { save("skill", skill) } }
    /// Send `connectors: true`, so the server can use the user's connectors.
    var useConnectors: Bool { didSet { save("useConnectors", useConnectors) } }
    var morningOn: Bool { didSet { save("morningOn", morningOn) } }
    /// Minutes after midnight.
    var morningMinutes: Int { didSet { save("morningMinutes", morningMinutes) } }
    var eveningOn: Bool { didSet { save("eveningOn", eveningOn) } }
    var eveningMinutes: Int { didSet { save("eveningMinutes", eveningMinutes) } }
    /// What you speak on calls: "auto" (the phone's languages), "en-US" or "th-TH".
    var callLanguage: String { didSet { save("callLanguage", callLanguage) } }

    // Sound
    /// How fast companions talk on calls, 0.7 to 1.3 (1 is normal).
    var voiceSpeed: Double { didSet { save("voiceSpeed", voiceSpeed) } }
    /// How loud companions talk on calls, 0.2 to 1, on top of the phone's volume.
    var voiceVolume: Double { didSet { save("voiceVolume", voiceVolume) } }
    /// A tone when a call connects and when it ends.
    var callSounds: Bool { didSet { save("callSounds", callSounds) } }
    /// The Ringtone that plays while a call connects (with call sounds on).
    var ringtone: String { didSet { save("ringtone", ringtone) } }
    /// A soft sound when a reply arrives in a chat.
    var replySound: Bool { didSet { save("replySound", replySound) } }
    /// Taps you feel: holding a message, swiping to reply, your turn on a call.
    var haptics: Bool { didSet { save("haptics", haptics) } }
    /// A heads-up ten minutes before timed calendar events.
    var nudgesOn: Bool { didSet { save("nudgesOn", nudgesOn) } }

    static let callLanguages: [(id: String, name: String)] = [
        ("auto", "Automatic"), ("en-US", "English"), ("th-TH", "ไทย (Thai)")
    ]

    /// The language calls listen for. Automatic picks Thai when Thai is one
    /// of the phone's languages (Settings > General > Language & Region),
    /// otherwise the phone's own language.
    var resolvedCallLanguage: String {
        if callLanguage != "auto" { return callLanguage }
        if Locale.preferredLanguages.contains(where: { $0.lowercased().hasPrefix("th") }) { return "th-TH" }
        return Locale.current.identifier(.bcp47)
    }

    var isThaiCall: Bool { resolvedCallLanguage.hasPrefix("th") }

    static let themes: [(id: String, name: String)] = [
        ("midnight", "Midnight"), ("lumina-dark", "Dark"), ("light", "Light")
    ]

    /// The models the companion can run on (no legacy ones).
    static var models: [LuminaModel] { LuminaModel.all.filter { !$0.legacy } }

    private let d = UserDefaults.standard

    init() {
        let d = UserDefaults.standard
        theme = d.string(forKey: "set.theme") ?? "midnight"
        accent = d.string(forKey: "set.accent") ?? "blue"
        model = d.string(forKey: "set.model") ?? "lumina-flash"
        skill = DemoMode.isOn ? "study" : (d.string(forKey: "set.skill") ?? "")
        useConnectors = DemoMode.isOn ? true : (d.object(forKey: "set.useConnectors") as? Bool ?? false)
        morningOn = d.object(forKey: "set.morningOn") as? Bool ?? true
        morningMinutes = d.object(forKey: "set.morningMinutes") as? Int ?? 8 * 60
        eveningOn = d.object(forKey: "set.eveningOn") as? Bool ?? true
        eveningMinutes = d.object(forKey: "set.eveningMinutes") as? Int ?? 21 * 60
        voiceSpeed = d.object(forKey: "set.voiceSpeed") as? Double ?? 1.0
        voiceVolume = d.object(forKey: "set.voiceVolume") as? Double ?? 1.0
        callSounds = d.object(forKey: "set.callSounds") as? Bool ?? true
        ringtone = d.string(forKey: "set.ringtone") ?? Ringtone.all[0].id
        replySound = d.object(forKey: "set.replySound") as? Bool ?? false
        haptics = d.object(forKey: "set.haptics") as? Bool ?? true
        nudgesOn = d.object(forKey: "set.nudgesOn") as? Bool ?? true
        callLanguage = DemoMode.screen == "call-thai" || DemoMode.screen == "group-call" ? "th-TH"
            : (d.string(forKey: "set.callLanguage") ?? "auto")
        Theme.apply(theme: theme, accent: accent)
    }

    var modelInfo: LuminaModel { LuminaModel.all.first { $0.id == model } ?? LuminaModel.named("Lumina Comet 1.0") }

    private func save(_ key: String, _ value: Any) {
        guard !DemoMode.isOn else { return }
        d.set(value, forKey: "set." + key)
    }

    /// "08:00" in the phone's clock style.
    static func timeText(_ minutes: Int) -> String {
        var parts = DateComponents()
        parts.hour = minutes / 60
        parts.minute = minutes % 60
        let date = Calendar.current.date(from: parts) ?? Date()
        return date.formatted(date: .omitted, time: .shortened)
    }

    /// When the next check-in fires, for the Home card. nil when both are off.
    func nextCheckIn(after now: Date = Date()) -> (kind: String, date: Date)? {
        let cal = Calendar.current
        var best: (String, Date)? = nil
        for (kind, on, minutes) in [("morning", morningOn, morningMinutes), ("evening", eveningOn, eveningMinutes)] where on {
            var parts = DateComponents()
            parts.hour = minutes / 60
            parts.minute = minutes % 60
            guard let next = cal.nextDate(after: now, matching: parts, matchingPolicy: .nextTime) else { continue }
            if best == nil || next < best!.1 { best = (kind, next) }
        }
        return best.map { (kind: $0.0, date: $0.1) }
    }
}
