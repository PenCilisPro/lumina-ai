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
    /// Index into `FaceStyle.all`; nil (older saves) is the classic face.
    var face: Int? = nil
    /// `BodyShape.id`; nil (older saves) is the blob, or the moon for the Moon face.
    var body: String? = nil

    /// Body colours, saved by index: add new ones at the end. The first is
    /// Lumina's own blue to violet. The same colour twice is one flat colour,
    /// with no gradient and no shine.
    static let colors: [(a: UInt32, b: UInt32)] = [
        (0x3b82f6, 0x8b5cf6),
        (0x06b6d4, 0x3b82f6),
        (0x8b5cf6, 0xec4899),
        (0x10b981, 0x06b6d4),
        (0xf97316, 0xec4899),
        (0xeab308, 0xf97316),
        // Added in 1.2: 15 more, picked to stay apart from the six above.
        (0xf43f5e, 0xfb923c),
        (0xdc2626, 0x9333ea),
        (0xfb7185, 0xfde047),
        (0x84cc16, 0x22c55e),
        (0x2dd4bf, 0x84cc16),
        (0x0ea5e9, 0x1e3a8a),
        (0x6366f1, 0x06b6d4),
        (0x7c3aed, 0x1e1b4b),
        (0xc084fc, 0x60a5fa),
        (0xfdba74, 0xf472b6),
        (0xfacc15, 0xa16207),
        (0x16a34a, 0x064e3b),
        (0xd946ef, 0x6366f1),
        (0x64748b, 0x0f172a),
        (0xef4444, 0xf59e0b),
        // 21 on, Dec 25, 2026: seven more gradients.
        (0x22d3ee, 0xa78bfa),
        (0xfb7185, 0x7c3aed),
        (0x34d399, 0xfacc15),
        (0xf9a8d4, 0xfef3c7),
        (0x38bdf8, 0xf0abfc),
        (0xbe123c, 0x431407),
        (0xa3e635, 0x0ea5e9),
        // 28 on: flat colours, eight bright, eight pastel, eight dark or neutral.
        (0xe5383b, 0xe5383b),
        (0xf77f00, 0xf77f00),
        (0xffc800, 0xffc800),
        (0x2eb872, 0x2eb872),
        (0x12b5a6, 0x12b5a6),
        (0x2f80ed, 0x2f80ed),
        (0x7b4dff, 0x7b4dff),
        (0xf54fa0, 0xf54fa0),
        (0xffb3ba, 0xffb3ba),
        (0xffd3a8, 0xffd3a8),
        (0xfff0a3, 0xfff0a3),
        (0xbdecc0, 0xbdecc0),
        (0xa9e5e8, 0xa9e5e8),
        (0xb3d4ff, 0xb3d4ff),
        (0xd3c4ff, 0xd3c4ff),
        (0xffc6ec, 0xffc6ec),
        (0xffffff, 0xffffff),
        (0xc9ccd1, 0xc9ccd1),
        (0x7a808a, 0x7a808a),
        (0x1f2126, 0x1f2126),
        (0x7a4b2e, 0x7a4b2e),
        (0x1f3b73, 0x1f3b73),
        (0x1f5b43, 0x1f5b43),
        (0x7d1f3a, 0x7d1f3a)
    ]

    /// How the editor sorts them: a heading, and indexes into `colors`.
    static let colorGroups: [(name: String, colors: [Int])] = [
        ("Bright", Array(28..<36)), ("Pastel", Array(36..<44)),
        ("Dark and neutral", Array(44..<52)), ("Gradient", Array(0..<28))
    ]

    var bodyColors: BodyColors {
        let c = Self.colors[abs(color) % Self.colors.count]
        return BodyColors(c.a, c.b)
    }

    /// Their name in their own colour, unless that wouldn't show on the screen.
    var nameColor: Color {
        let c = bodyColors
        return c.light > 0.45 || c.light < 0.05 ? Theme.text : Color(hex: c.a)
    }

    static let presets: [Companion] = [
        // Lumi is the app's own character: see LumiCharacter.
        Companion(id: LumiCharacter.id, name: "Lumi", vibe: LumiCharacter.vibe,
                  color: 0, builtIn: true, face: FaceStyle.moonIndex),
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

/// A group chat: two to four companions who all answer each message you
/// send, one after another, then wait for you.
struct BotGroup: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var members: [String]

    static let maxMembers = 4
}

@MainActor
@Observable
final class CompanionStore {
    private(set) var custom: [Companion] = []
    var activeID: String { didSet { save() } }
    private(set) var groups: [BotGroup] = []
    /// Set while a group chat is open; picking a companion clears it.
    var activeGroupID: String? = nil { didSet { save() } }

    private let demo = DemoMode.isOn
    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("companions.json")
    }()

    init() {
        activeID = UserDefaults.standard.string(forKey: "bot.companion") ?? "lumi"
        if demo {
            groups = [BotGroup(id: "demo-group", name: "The crew", members: ["lumi", "nova", "volt"])]
            if DemoMode.screen.hasPrefix("group") && DemoMode.screen != "group-edit" { activeGroupID = "demo-group" }
            return
        }
        load()
    }

    /// iOS started the app while the phone is locked (a background refresh):
    /// your companions can't be read yet, so nothing is saved over them.
    private var locked = false
    @ObservationIgnored private var loading = false

    /// Read them again once the phone is unlocked.
    func loadIfLocked() { if locked { load() } }

    private func load() {
        let files = [fileURL, groupsURL].map { (url: $0, data: try? Data(contentsOf: $0)) }
        locked = files.contains { $0.data == nil && FileManager.default.fileExists(atPath: $0.url.path) }
        guard !locked else { return }
        loading = true
        defer { loading = false }
        if let data = files[0].data, let saved = try? JSONDecoder().decode([Companion].self, from: data) { custom = saved }
        if let data = files[1].data, let saved = try? JSONDecoder().decode([BotGroup].self, from: data) { groups = saved }
        activeID = UserDefaults.standard.string(forKey: "bot.companion") ?? "lumi"
        activeGroupID = UserDefaults.standard.string(forKey: "bot.group")
        if !all.contains(where: { $0.id == activeID }) { activeID = "lumi" }
        if let g = activeGroupID, !groups.contains(where: { $0.id == g }) { activeGroupID = nil }
    }

    private var groupsURL: URL { fileURL.deletingLastPathComponent().appendingPathComponent("companion-groups.json") }

    var activeGroup: BotGroup? { groups.first { $0.id == activeGroupID } }

    /// A group's companions that still exist, in its order.
    func members(of g: BotGroup) -> [Companion] {
        g.members.compactMap { id in all.first { $0.id == id } }
    }

    @discardableResult
    func createGroup(name: String, members: [String]) -> BotGroup {
        let g = BotGroup(id: newID(), name: String(name.trimmingCharacters(in: .whitespaces).prefix(30)),
                         members: Array(members.prefix(BotGroup.maxMembers)))
        groups.append(g)
        activeGroupID = g.id
        save()
        return g
    }

    func updateGroup(_ g: BotGroup) {
        guard let i = groups.firstIndex(where: { $0.id == g.id }) else { return }
        var n = g
        n.name = String(n.name.trimmingCharacters(in: .whitespaces).prefix(30))
        n.members = Array(n.members.prefix(BotGroup.maxMembers))
        groups[i] = n
        save()
    }

    func deleteGroup(_ id: String) {
        groups.removeAll { $0.id == id }
        if activeGroupID == id { activeGroupID = nil }
        save()
    }

    var all: [Companion] { Companion.presets + custom }
    var active: Companion { all.first { $0.id == activeID } ?? Companion.presets[0] }

    @discardableResult
    func create(name: String, vibe: String, color: Int, face: Int = 0, body: String? = nil) -> Companion {
        let c = Companion(id: newID(), name: String(name.trimmingCharacters(in: .whitespaces).prefix(24)),
                          vibe: String(vibe.trimmingCharacters(in: .whitespacesAndNewlines).prefix(400)),
                          color: color, face: face, body: body)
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
        // A group left with fewer than two companions goes too.
        for g in groups {
            var n = g
            n.members.removeAll { $0 == id }
            if n.members.count < 2 { deleteGroup(g.id) } else if n != g { updateGroup(n) }
        }
        save()
    }

    private func save() {
        guard !demo, !locked, !loading else { return }
        UserDefaults.standard.set(activeID, forKey: "bot.companion")
        UserDefaults.standard.set(activeGroupID, forKey: "bot.group")
        if let data = try? JSONEncoder().encode(groups) {
            try? FileManager.default.createDirectory(at: groupsURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: groupsURL, options: [.atomic, .completeFileProtection])
        }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(custom) {
            try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
        }
    }
}
