import Foundation
import Observation

/// The website's settings (js/storage.js DEFAULTS) that still have a
/// control: theme and accent, default model, thinking effort, skill,
/// legacy models, system prompt, response length and the Lumina Code
/// model. Saved in UserDefaults.
@MainActor
@Observable
final class AppSettings {
    var theme: String { didSet { save("theme", theme); Theme.apply(theme: theme, accent: accent) } }
    var accent: String { didSet { save("accent", accent); Theme.apply(theme: theme, accent: accent) } }
    var defaultModel: String { didSet { save("defaultModel", defaultModel) } }
    var effort: Effort { didSet { save("effort", effort.rawValue) } }
    var skill: String { didSet { save("skill", skill) } }
    var showLegacyModels: Bool { didSet { save("showLegacyModels", showLegacyModels) } }
    var systemPrompt: String { didSet { save("systemPrompt", systemPrompt) } }
    /// concise | balanced | detailed
    var responseLength: String { didSet { save("responseLength", responseLength) } }
    /// Lumina Code: "code" | "fast" | "guard"
    var codeModel: String { didSet { save("codeModel", codeModel) } }
    /// The skill that's on in Lumina Code (an id from SkillStore), or "".
    var codeSkill: String { didSet { save("codeSkill", codeSkill) } }
    /// Lumina Code may read from the user's connectors.
    var codeConnectors: Bool { didSet { save("codeConnectors", codeConnectors) } }

    private let d = UserDefaults.standard

    init() {
        let d = UserDefaults.standard
        theme = d.string(forKey: "set.theme") ?? "lumina-dark"
        accent = d.string(forKey: "set.accent") ?? "blue"
        // The first app version kept the model id under "model".
        let legacy = d.string(forKey: "model").map { LuminaModel.named($0).name }
        defaultModel = LuminaModel.named(d.string(forKey: "set.defaultModel") ?? legacy).name
        effort = Effort(rawValue: d.string(forKey: "set.effort") ?? d.string(forKey: "effort") ?? "") ?? .medium
        skill = d.string(forKey: "set.skill") ?? ""
        showLegacyModels = d.bool(forKey: "set.showLegacyModels")
        systemPrompt = d.string(forKey: "set.systemPrompt") ?? ""
        responseLength = d.string(forKey: "set.responseLength") ?? "balanced"
        codeModel = d.string(forKey: "set.codeModel") ?? "code"
        codeSkill = d.string(forKey: "set.codeSkill") ?? ""
        codeConnectors = d.object(forKey: "set.codeConnectors") as? Bool ?? true
        Theme.apply(theme: theme, accent: accent)
    }

    private func save(_ key: String, _ value: Any) { d.set(value, forKey: "set." + key) }

    /// Models the picker lists: legacy ones only when the setting is on,
    /// or when the open chat already uses one.
    func pickerModels(current: String) -> [LuminaModel] {
        LuminaModel.all.filter { !$0.legacy || showLegacyModels || $0.name == current }
    }

    /// js/ai.js buildSystemPrompt.
    var systemPromptText: String {
        var parts: [String] = []
        let custom = systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        if !custom.isEmpty { parts.append(custom) }
        if let s = Skill.key(skill) { parts.append(s.prompt) }
        parts.append("Reply in the same language as the user's latest message (for example Thai to Thai). Keep code, commands and proper names as they are.")
        if responseLength == "concise" { parts.append("Keep responses concise and to the point.") }
        if responseLength == "detailed" { parts.append("Give thorough, detailed and well-structured responses.") }
        return parts.joined(separator: "\n\n")
    }

    func reset() {
        for key in ["theme", "accent", "defaultModel", "effort", "skill", "showLegacyModels", "systemPrompt", "responseLength", "codeModel", "codeSkill", "codeConnectors"] {
            d.removeObject(forKey: "set." + key)
        }
    }
}
