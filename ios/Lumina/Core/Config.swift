import Foundation

/// Server addresses and the public Supabase key.
/// The anon key is a publishable key (the website ships the same one in
/// js/supabase-config.js). Never put the service-role key in the app.
enum LuminaConfig {
    static let backendURL = URL(string: "https://lumina-ai-sooty-nine.vercel.app")!
    static let supabaseURL = URL(string: "https://ifluozcvuwlmhrljyfte.supabase.co")!
    static let supabaseAnonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlmbHVvemN2dXdsbWhybGp5ZnRlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA0OTM3NjcsImV4cCI6MjEwNjA2OTc2N30.neBMOJPUKuLj5OByU0zL_hXKvDKJeqdFpvAqUwO7yeQ"

    /// How many recent messages are sent as context (matches the website).
    static let contextMessages = 30
    static let maxTokens = 4096
    static let maxImages = 4
}

/// Chat models. Mirrors js/config.js and js/plans.js on the website.
struct LuminaModel: Identifiable, Hashable {
    let id: String
    let name: String
    let summary: String
    /// Included in the Free plan; the others need Pro or higher.
    let onFreePlan: Bool

    static let all: [LuminaModel] = [
        LuminaModel(id: "lumina-comet", name: "Lumina Comet 1.0", summary: "Fast everyday conversations", onFreePlan: true),
        LuminaModel(id: "lumina-aurora", name: "Lumina Aurora 1.0", summary: "Balanced intelligence, speed, and reasoning", onFreePlan: false),
        LuminaModel(id: "lumina-eclipse", name: "Lumina Eclipse 1.0", summary: "Thinks before it answers", onFreePlan: false),
        LuminaModel(id: "lumina-flash", name: "Lumina Flash 1.5", summary: "Fast and smarter: plans, checks, then answers", onFreePlan: true)
    ]

    static func named(_ id: String) -> LuminaModel {
        all.first { $0.id == id } ?? all[0]
    }

    func isAvailable(on plan: String?) -> Bool {
        guard let plan else { return true }   // plan unknown yet: let the server decide
        return onFreePlan || plan != "free"
    }
}

enum Effort: String, CaseIterable, Identifiable {
    case low, medium, high, xhigh
    var id: String { rawValue }
    var label: String {
        switch self {
        case .low: return String(localized: "Low")
        case .medium: return String(localized: "Medium")
        case .high: return String(localized: "High")
        case .xhigh: return String(localized: "Extra High")
        }
    }
}
