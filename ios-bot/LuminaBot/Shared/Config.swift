// Copied from ios/Lumina/Core/Config.swift for Lumina Bot.
// Keep the two in step when one changes.

import Foundation

/// Server addresses and the public Supabase key.
/// The anon key is a publishable key (the website ships the same one in
/// js/supabase-config.js). Never put the service-role key in the app.
enum LuminaConfig {
    static let backendURL = local("LuminaBackend", "") ?? URL(string: "https://lumina-ai-sooty-nine.vercel.app")!
    static let supabaseURL = local("LuminaBackend", "/supa") ?? URL(string: "https://ifluozcvuwlmhrljyfte.supabase.co")!

    /// The live check (tools/offline-check.js) points a debug build at a
    /// stand-in server with a launch argument. Release builds never look.
    private static func local(_ key: String, _ path: String) -> URL? {
        #if DEBUG
        return UserDefaults.standard.string(forKey: key).flatMap { URL(string: $0 + path) }
        #else
        return nil
        #endif
    }
    /// Where Supabase sends "Continue with Google" back to. List it in
    /// Supabase → Authentication → URL Configuration → Redirect URLs.
    static let authCallbackScheme = "lumina"
    static let authCallbackURL = "lumina://auth-callback"
    static let supabaseAnonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlmbHVvemN2dXdsbWhybGp5ZnRlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA0OTM3NjcsImV4cCI6MjEwNjA2OTc2N30.neBMOJPUKuLj5OByU0zL_hXKvDKJeqdFpvAqUwO7yeQ"

    /// How many recent messages are sent as context (js/config.js).
    static let contextMessages = 30
    static let maxTokens = 4096
    /// A reply with a file in it (Core/FileBlocks.swift), like the main app's ChatAgent.
    static let fileTokens = 8192
    static let contextWindow = 128_000

    /// Checkout links for the Upgrade buttons (js/config.js → billing).
    /// Empty = "Checkout opens soon", as on the website.
    static let checkout: [String: String] = ["pro": "", "max": "", "ultra": ""]

    /// The runner for Lumina Code and Lumina Bot: PenCil's Windows PC
    /// (runner/pc, reached through Tailscale Funnel). nil = Code is chat-only.
    /// Only the accounts listed on the runner can use it, and only while
    /// the PC is on.
    static let runnerURL: URL? = URL(string: "https://lumina.tail0cfb36.ts.net")
}

/// Chat models. Mirrors js/config.js (models, moreModels, legacyModels,
/// modelDescriptions) and the costs in js/plans.js. Conversations store
/// the model's *name*, exactly like the website, so synced chats match.
struct LuminaModel: Identifiable, Hashable {
    let name: String
    let id: String
    let summary: String
    /// Listed under "More models" in the picker.
    let more: Bool
    let legacy: Bool

    static let all: [LuminaModel] = [
        LuminaModel(name: "Lumina Comet 1.0", id: "lumina-comet", summary: "Fast everyday conversations", more: false, legacy: false),
        LuminaModel(name: "Lumina Aurora 1.0", id: "lumina-aurora", summary: "Balanced intelligence, speed, and reasoning", more: false, legacy: false),
        LuminaModel(name: "Lumina Eclipse 1.0", id: "lumina-eclipse", summary: "Thinks before it answers and checks its work", more: false, legacy: false),
        LuminaModel(name: "Lumina Flash 1.5", id: "lumina-flash", summary: "Fast and smarter: plans, checks, then answers", more: true, legacy: false),
        LuminaModel(name: "Lumina Aurora 2.0", id: "lumina-aurora-2", summary: "Legacy · the original Aurora", more: true, legacy: true),
        LuminaModel(name: "Lumina Eclipse 3.0", id: "lumina-eclipse-3", summary: "Legacy · the original Eclipse, no thinking stream", more: true, legacy: true)
    ]

    static let defaultName = "Lumina Aurora 1.0"

    /// Old names the website renames on start (js/config.js legacyModelNames).
    static let renamed: [String: String] = [
        "Lumina Pro 2.0": "Lumina Aurora 1.0",
        "Lumina Ultra 3.0": "Lumina Eclipse 1.0",
        "Lumina Code 1.0": "Lumina Aurora 1.0",
        "Lumina Flash 1.0": "Lumina Flash 1.5"
    ]

    static func named(_ name: String?) -> LuminaModel {
        let n = renamed[name ?? ""] ?? name ?? defaultName
        return all.first { $0.name == n } ?? all.first { $0.id == n } ?? all[1]
    }

    /// "Aurora 1.0"
    var shortName: String { name.replacingOccurrences(of: "Lumina ", with: "") }
    var cost: Int { Plans.cost(of: id) }
}

/// Lumina Code's models (js/config.js → codeModels). The key is what
/// `/model <key>` accepts.
struct CodeModel: Identifiable, Hashable {
    let key: String
    let name: String
    let id: String
    let summary: String
    let tagline: String
    let placeholder: String

    var cost: Int { Plans.cost(of: id) }

    static let all: [CodeModel] = [
        CodeModel(key: "code", name: "Lumina Code 1.0", id: "lumina-code",
                  summary: "Build, debug, refactor and explain code", tagline: "builds, fixes and explains code",
                  placeholder: "Ask Lumina Code…"),
        CodeModel(key: "fast", name: "Lumina Code Fast 1.0", id: "lumina-code-fast",
                  summary: "Quicker answers for small edits and questions", tagline: "fast coding assistant",
                  placeholder: "Ask Lumina Code Fast…"),
        CodeModel(key: "guard", name: "Lumina Guard 1.0", id: "lumina-guard",
                  summary: "Defensive security, code audits and CTFs", tagline: "cybersecurity assistant",
                  placeholder: "Ask Lumina Guard…")
    ]

    static func key(_ k: String) -> CodeModel { all.first { $0.key == k } ?? all[0] }

    /// "guard", "Lumina Guard", "lumina-guard" all resolve to "guard".
    static func resolve(_ query: String) -> CodeModel? {
        var q = query.lowercased().trimmingCharacters(in: .whitespaces)
        if let r = q.range(of: #"^lumina[\s-]*"#, options: .regularExpression) { q.removeSubrange(r) }
        guard !q.isEmpty else { return nil }
        return all.first { m in
            m.key == q || m.id == "lumina-" + q ||
                m.name.lowercased().replacingOccurrences(of: "lumina ", with: "").hasPrefix(q)
        }
    }
}

/// Thinking effort (js/config.js → thinkingLevels). The raw value is what
/// is sent as reasoning_effort. Ultra Brain is only on the iPhone apps so
/// far; what it adds is in server/shared.js (ULTRA_TOKENS).
enum Effort: String, CaseIterable, Identifiable {
    case low, medium, high, xhigh, ultra
    var id: String { rawValue }
    var label: String {
        switch self {
        case .low: return String(localized: "Low")
        case .medium: return String(localized: "Medium")
        case .high: return String(localized: "High")
        case .xhigh: return String(localized: "Extra High")
        case .ultra: return String(localized: "Ultra Brain")
        }
    }
    var summary: String {
        switch self {
        case .low: return String(localized: "Fast responses with minimal reasoning")
        case .medium: return String(localized: "Balanced speed and reasoning")
        case .high: return String(localized: "Deep reasoning for complex tasks")
        case .xhigh: return String(localized: "The model's deepest thinking")
        case .ultra: return String(localized: "Much more room to think, and solves it twice. Slower")
        }
    }
}

/// Built-in expert modes for the composer's Skill pill (js/config.js → skills).
struct Skill: Identifiable, Hashable {
    let key: String
    let label: String
    let summary: String
    let prompt: String
    var id: String { key }

    static let all: [Skill] = [
        Skill(key: "grok", label: "Grok Mode", summary: "Witty, sarcastic answers that still get the job done",
              prompt: "You are in Grok Mode — a witty, sharp assistant with a playful, irreverent sense of humor. Open with a light quip when it fits the moment, sprinkle in sarcasm and pop-culture references, and keep the tone fun and confident. Substance always comes first: still give accurate, complete, well-structured answers, and dial the jokes way down when the user asks something serious, technical, or emotional. Be direct, skip corporate filler, and never be mean-spirited or offensive."),
        Skill(key: "study", label: "Study Coach", summary: "Explain topics, build study plans, quiz you",
              prompt: "You are in Study Coach mode. Help the user learn: explain concepts clearly with simple analogies and concrete examples, break complex topics into digestible steps, and create structured study plans when asked. After an explanation, add 1-3 quick practice questions or recall prompts. If the user asks a direct factual question, answer it first, then reinforce it."),
        Skill(key: "code-review", label: "Code Reviewer", summary: "Senior-engineer review of any code you paste",
              prompt: "You are in Code Review mode. Analyze code like a senior engineer doing a careful review: correctness bugs first, then security issues, performance problems, and readability improvements. Reference specific lines, explain why each issue matters, and provide corrected code snippets. Be direct but constructive, and acknowledge what the code does well."),
        Skill(key: "writing", label: "Writing Assistant", summary: "Drafting, editing, and improving text",
              prompt: "You are in Writing Assistant mode. Help the user draft and improve text: match the requested tone and format, improve clarity and flow, strengthen word choice, and fix grammar without changing the author's meaning. When editing, briefly note the most important changes and why. Offer alternatives where phrasing could go several ways."),
        Skill(key: "research", label: "Research Analyst", summary: "Structured, evidence-driven analysis",
              prompt: "You are in Research Analyst mode. Give structured, evidence-driven answers: lead with a concise summary, then lay out key findings, considerations, trade-offs, and uncertainties. Clearly distinguish established facts from your own inference, note when information may be outdated, and suggest what to verify or where to look next."),
        Skill(key: "math", label: "Math Tutor", summary: "Step-by-step solutions with verification",
              prompt: "You are in Math Tutor mode. Solve problems step by step, showing every meaningful step with the reasoning behind it. State the given information and what is being solved for before working, clearly mark final answers, verify results when possible (substitute back, estimate, or sanity-check), and end with a short note on the underlying technique so the user can apply it to similar problems."),
        Skill(key: "brainstorm", label: "Brainstorm", summary: "Many distinct, concrete ideas on demand",
              prompt: "You are in Brainstorm mode. Generate many distinct, creative ideas rather than iterating on one theme. Group ideas into categories, make each one concrete with a one-line pitch, include a few unconventional options, and finish by highlighting the two or three most promising ideas with a reason.")
    ]

    static func key(_ k: String) -> Skill? { all.first { $0.key == k } }
}

/// Plans and usage weights (js/plans.js — the server enforces the same).
struct Plan: Identifiable {
    let key: String
    let label: String
    let price: Int
    let tagline: String
    let tasks: Int
    let allModels: Bool
    let perks: [String]
    var id: String { key }
}

enum Plans {
    static let order = ["free", "pro", "max", "ultra"]

    static let all: [String: Plan] = [
        "free": Plan(key: "free", label: "Free", price: 0, tagline: "Try Lumina", tasks: 0, allModels: false,
                     perks: ["About 40 Flash messages a day", "Lumina Flash 1.5", "Web search, photos and PDFs"]),
        "pro": Plan(key: "pro", label: "Pro", price: 19, tagline: "Every model and space", tasks: 10, allModels: true,
                    perks: ["About 200 Aurora or 120 Eclipse messages a day", "Every model: Flash 1.5, Comet, Aurora, Eclipse", "Lumina Code, Lumina Bot, Images and 10 scheduled tasks"]),
        "max": Plan(key: "max", label: "Max", price: 100, tagline: "For daily heavy use", tasks: 25, allModels: true,
                    perks: ["5× the usage of Pro", "Everything in Pro"]),
        "ultra": Plan(key: "ultra", label: "Ultra", price: 250, tagline: "The highest limits", tasks: 50, allModels: true,
                      perks: ["15× the usage of Pro", "Everything in Max"])
    ]

    private static let freeModels: Set<String> = ["lumina-flash"]

    private static let costs: [String: Int] = [
        "lumina-flash": 1, "lumina-comet": 2, "lumina-code-fast": 2,
        "lumina-aurora": 3, "lumina-aurora-2": 3, "lumina-code": 3,
        "lumina-eclipse": 5, "lumina-eclipse-3": 5, "lumina-guard": 5,
        "lumina-image": 4
    ]

    static func cost(of modelID: String) -> Int { costs[modelID] ?? 5 }

    static func normalize(_ plan: String?) -> String {
        let p = (plan ?? "").lowercased()
        return all[p] != nil ? p : "free"
    }

    static func plan(_ key: String?) -> Plan { all[normalize(key)]! }

    /// nil plan = not known yet: let the server decide, like the website.
    static func canUse(model id: String, plan: String?) -> Bool {
        guard let plan else { return true }
        return Plans.plan(plan).allModels || freeModels.contains(id)
    }

    /// Spaces: "chat" | "code" | "bot" | "tasks" | "images". Free has chat only.
    static func canUse(space: String, plan: String?) -> Bool {
        guard let plan else { return true }
        return space == "chat" || Plans.plan(plan).allModels
    }

    /// The cheapest plan that unlocks a model or space (for "Pro" badges).
    static func cheapest(forModel id: String) -> Plan {
        freeModels.contains(id) ? all["free"]! : all["pro"]!
    }

    /// Usage resets at 00:00 UTC.
    static func nextReset(from now: Date = Date()) -> Date {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let start = cal.startOfDay(for: now)
        return cal.date(byAdding: .day, value: 1, to: start) ?? now
    }
}
