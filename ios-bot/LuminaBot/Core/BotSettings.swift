import Foundation
import Observation

/// Lumina Bot's settings, saved in UserDefaults.
/// Defaults: Midnight (pure black) with Lumina's blue-to-violet accent,
/// Lumina Flash (fast, and the free plan's one model), low thinking effort (until
/// you move the slider) so the companion answers like a text, a daily check-in at 09:00.
@MainActor
@Observable
final class BotSettings {
    var theme: String { didSet { save("theme", theme); Theme.apply(theme: theme, accent: accent) } }
    var accent: String { didSet { save("accent", accent); Theme.apply(theme: theme, accent: accent) } }
    /// A model id from LuminaModel.all.
    var model: String { didSet { save("model", model) } }
    /// The thinking slider in the + menu.
    var effort: Effort { didSet { save("effort", effort.rawValue) } }
    /// A BotSkill key from the + sheet, or "" for none.
    var skill: String { didSet { save("skill", skill) } }
    /// Send `connectors: true`, so the server can use the user's connectors.
    var useConnectors: Bool { didSet { save("useConnectors", useConnectors) } }
    /// The daily check-in (Core/DailyCheckIn.swift): your companion texts you first, once a day.
    var checkInOn: Bool { didSet { save("checkInOn", checkInOn) } }
    /// Minutes after midnight.
    var checkInMinutes: Int { didSet { save("checkInMinutes", checkInMinutes) } }
    /// The languages talking listens for, at most three at once (empty:
    /// the phone's own languages plus English). Whichever you speak, even
    /// mixed, it follows.
    var autoLanguages: [String] { didSet { save("autoLanguages", autoLanguages) } }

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

    /// What talking and the composer's mic listen in now, the language to
    /// favour first.
    var listeningLanguages: [String] {
        SpeechLanguages.listening(saved: autoLanguages, preferred: resolvedCallLanguage, auto: true)
    }

    /// The language to favour (and dictation listens in). Talking listens
    /// for this and English or Thai together: Thai first when Thai is one of
    /// the phone's languages (Settings > General > Language & Region),
    /// otherwise the phone's own language.
    var resolvedCallLanguage: String {
        // Screenshot mode: the Thai call screens.
        if DemoMode.screen == "call-thai" || DemoMode.screen == "group-call" { return "th-TH" }
        if Locale.preferredLanguages.contains(where: { $0.lowercased().hasPrefix("th") }) { return "th-TH" }
        if !autoLanguages.isEmpty { return autoLanguages[0] }
        return SpeechLanguages.locale(for: Locale.current.identifier(.bcp47)) ?? Locale.current.identifier(.bcp47)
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
        effort = DemoMode.screen == "attach-thinking" ? .high : DemoMode.screen == "attach-thinking-max" ? .xhigh
            : (d.string(forKey: "set.effort").flatMap(Effort.init) ?? .low)
        skill = DemoMode.isOn ? "study" : (d.string(forKey: "set.skill") ?? "")
        useConnectors = DemoMode.isOn ? true : (d.object(forKey: "set.useConnectors") as? Bool ?? false)
        // Before the daily check-in there were two fixed nudges, a morning brief and an
        // evening check-in. The daily check-in replaces both: it's on if
        // either was, at the morning time if that was on.
        let oldMorning = d.object(forKey: "set.morningOn") as? Bool
        let oldEvening = d.object(forKey: "set.eveningOn") as? Bool
        checkInOn = d.object(forKey: "set.checkInOn") as? Bool
            ?? ((oldMorning ?? true) || (oldEvening ?? true))
        checkInMinutes = d.object(forKey: "set.checkInMinutes") as? Int
            ?? ((oldMorning ?? true) ? (d.object(forKey: "set.morningMinutes") as? Int ?? 9 * 60)
                : (oldEvening == true ? (d.object(forKey: "set.eveningMinutes") as? Int ?? 21 * 60) : 9 * 60))
        voiceSpeed = d.object(forKey: "set.voiceSpeed") as? Double ?? 1.0
        voiceVolume = d.object(forKey: "set.voiceVolume") as? Double ?? 1.0
        callSounds = d.object(forKey: "set.callSounds") as? Bool ?? true
        ringtone = d.string(forKey: "set.ringtone") ?? Ringtone.all[0].id
        replySound = d.object(forKey: "set.replySound") as? Bool ?? false
        haptics = d.object(forKey: "set.haptics") as? Bool ?? true
        autoLanguages = d.stringArray(forKey: "set.autoLanguages") ?? []
        Theme.apply(theme: theme, accent: accent)
    }

    var modelInfo: LuminaModel { LuminaModel.all.first { $0.id == model } ?? LuminaModel.named("Lumina Comet 1.0") }

    /// How hard to think about a reply: the slider's level in chats. On a call
    /// always low, because you're waiting to hear the answer.
    func effort(onCall: Bool) -> Effort { onCall ? .low : effort }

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

    /// When the next check-in comes, for the Home card. nil when it's off.
    func nextCheckIn(after now: Date = Date()) -> Date? {
        guard checkInOn else { return nil }
        return DailyCheckIn.nextSlot(minutes: checkInMinutes, after: now)
    }
}
