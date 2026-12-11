import SwiftUI

/// Who you talk to: a name, a vibe and a look. Four come built in; you
/// can make your own. Kept on this device.
struct Companion: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    /// Who they are, in a line or two. Goes into the system prompt.
    var vibe: String
    /// Index into `Companion.colors`.
    var color: Int
    var builtIn: Bool = false

    /// Body gradients. The first is Lumina's own blue to violet.
    static let colors: [(a: UInt32, b: UInt32)] = [
        (0x3b82f6, 0x8b5cf6),
        (0x06b6d4, 0x3b82f6),
        (0x8b5cf6, 0xec4899),
        (0x10b981, 0x06b6d4),
        (0xf97316, 0xec4899),
        (0xeab308, 0xf97316)
    ]

    var colorA: Color { Color(hex: Self.colors[abs(color) % Self.colors.count].a) }
    var colorB: Color { Color(hex: Self.colors[abs(color) % Self.colors.count].b) }

    static let presets: [Companion] = [
        Companion(id: "lumi", name: "Lumi",
                  vibe: "Bright, upbeat and quick. Cheers you on, keeps you on track, and never lets a small win go unnoticed.",
                  color: 0, builtIn: true),
        Companion(id: "nova", name: "Nova",
                  vibe: "Witty and a bit sarcastic, with a dry sense of humor. Teases you when you put things off, but always gets the job done.",
                  color: 2, builtIn: true),
        Companion(id: "sage", name: "Sage",
                  vibe: "Calm, grounded and kind. Helps you slow down and turns a messy day into three clear steps.",
                  color: 3, builtIn: true),
        Companion(id: "volt", name: "Volt",
                  vibe: "A high-energy coach. Short sentences, big hype, no excuses. Turns goals into a plan and checks back on it.",
                  color: 4, builtIn: true)
    ]
}

/// What the avatar's face shows.
enum Mood: String {
    case idle, listening, thinking, talking, happy, sleepy

    var caption: String {
        switch self {
        case .idle: return String(localized: "Here with you")
        case .listening: return String(localized: "Listening…")
        case .thinking: return String(localized: "Thinking…")
        case .talking: return String(localized: "Talking…")
        case .happy: return String(localized: "Done!")
        case .sleepy: return String(localized: "Up late with you")
        }
    }
}

@MainActor
@Observable
final class CompanionStore {
    private(set) var custom: [Companion] = []
    var activeID: String { didSet { save() } }

    private let demo = DemoMode.isOn
    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("companions.json")
    }()

    init() {
        activeID = UserDefaults.standard.string(forKey: "bot.companion") ?? "lumi"
        if !demo, let data = try? Data(contentsOf: fileURL),
           let saved = try? JSONDecoder().decode([Companion].self, from: data) {
            custom = saved
        }
        if !all.contains(where: { $0.id == activeID }) { activeID = "lumi" }
    }

    var all: [Companion] { Companion.presets + custom }
    var active: Companion { all.first { $0.id == activeID } ?? Companion.presets[0] }

    @discardableResult
    func create(name: String, vibe: String, color: Int) -> Companion {
        let c = Companion(id: newID(), name: String(name.trimmingCharacters(in: .whitespaces).prefix(24)),
                          vibe: String(vibe.trimmingCharacters(in: .whitespacesAndNewlines).prefix(400)),
                          color: color)
        custom.append(c)
        activeID = c.id
        save()
        return c
    }

    func update(_ c: Companion) {
        guard let i = custom.firstIndex(where: { $0.id == c.id }) else { return }
        var n = c
        n.name = String(n.name.trimmingCharacters(in: .whitespaces).prefix(24))
        n.vibe = String(n.vibe.trimmingCharacters(in: .whitespacesAndNewlines).prefix(400))
        custom[i] = n
        save()
    }

    func delete(_ id: String) {
        custom.removeAll { $0.id == id }
        if activeID == id { activeID = "lumi" }
        save()
    }

    private func save() {
        guard !demo else { return }
        UserDefaults.standard.set(activeID, forKey: "bot.companion")
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(custom) {
            try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
        }
    }
}
