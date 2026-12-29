import Foundation

/// Skills for the + sheet: the same built-in expert modes as the main app's
/// composer (ios/Lumina/Core/Config.swift → Skill, js/market.js). A skill is
/// added to the companion's instructions; the companion keeps its own name
/// and personality while it's on.
struct BotSkill: Identifiable, Hashable {
    let key: String
    let label: String
    let summary: String
    let icon: String
    let prompt: String
    var id: String { key }

    /// Its place on the Plugins page (PluginTopic).
    var topic: String {
        switch key {
        case "writing": return "write"
        case "study", "math": return "learn"
        case "research": return "search"
        case "code-review": return "code"
        default: return "think"
        }
    }

    static let all: [BotSkill] = [
        BotSkill(key: "writing", label: "Writing Assistant", summary: "Drafting, editing and improving text", icon: "pencil.line",
                 prompt: "You are in Writing Assistant mode. Help the user draft and improve text: match the requested tone and format, improve clarity and flow, strengthen word choice, and fix grammar without changing the author's meaning. When editing, briefly note the most important changes and why. Offer alternatives where phrasing could go several ways."),
        BotSkill(key: "study", label: "Study Coach", summary: "Explain topics, build study plans, quiz you", icon: "graduationcap",
                 prompt: "You are in Study Coach mode. Help the user learn: explain concepts clearly with simple analogies and concrete examples, break complex topics into digestible steps, and create structured study plans when asked. After an explanation, add 1-3 quick practice questions or recall prompts. If the user asks a direct factual question, answer it first, then reinforce it."),
        BotSkill(key: "research", label: "Research Analyst", summary: "Structured, evidence-driven analysis", icon: "magnifyingglass",
                 prompt: "You are in Research Analyst mode. Give structured, evidence-driven answers: lead with a concise summary, then lay out key findings, considerations, trade-offs, and uncertainties. Clearly distinguish established facts from your own inference, note when information may be outdated, and suggest what to verify or where to look next."),
        BotSkill(key: "brainstorm", label: "Brainstorm", summary: "Many distinct, concrete ideas on demand", icon: "lightbulb",
                 prompt: "You are in Brainstorm mode. Generate many distinct, creative ideas rather than iterating on one theme. Group ideas into categories, make each one concrete with a one-line pitch, include a few unconventional options, and finish by highlighting the two or three most promising ideas with a reason."),
        BotSkill(key: "math", label: "Math Tutor", summary: "Step-by-step solutions with verification", icon: "function",
                 prompt: "You are in Math Tutor mode. Solve problems step by step, showing every meaningful step with the reasoning behind it. State the given information and what is being solved for before working, clearly mark final answers, verify results when possible (substitute back, estimate, or sanity-check), and end with a short note on the underlying technique so the user can apply it to similar problems."),
        BotSkill(key: "code-review", label: "Code Reviewer", summary: "Senior-engineer review of any code you paste", icon: "chevron.left.forwardslash.chevron.right",
                 prompt: "You are in Code Review mode. Analyze code like a senior engineer doing a careful review: correctness bugs first, then security issues, performance problems, and readability improvements. Reference specific lines, explain why each issue matters, and provide corrected code snippets. Be direct but constructive, and acknowledge what the code does well."),
        BotSkill(key: "grok", label: "Witty mode", summary: "Witty, sarcastic answers that still get the job done", icon: "face.smiling",
                 prompt: "You are in Witty mode: a sharp assistant with a playful, irreverent sense of humor. Open with a light quip when it fits the moment, sprinkle in sarcasm and pop-culture references, and keep the tone fun and confident. Substance always comes first: still give accurate, complete, well-structured answers, and dial the jokes way down when the user asks something serious, technical, or emotional. Be direct, skip corporate filler, and never be mean-spirited or offensive.")
    ]

    static func key(_ k: String) -> BotSkill? { all.first { $0.key == k } }
}
