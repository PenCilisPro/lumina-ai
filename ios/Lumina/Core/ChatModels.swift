import Foundation

struct ChatMessage: Identifiable, Codable, Equatable {
    enum Role: String, Codable { case user, assistant }

    var id: UUID
    var role: Role
    var text: String
    /// Thinking stream from reasoning models (Eclipse).
    var reasoning: String
    /// JPEG data of attached photos (user messages only).
    var images: [Data]
    /// The request failed; `text` holds the error message.
    var isError: Bool

    init(role: Role, text: String, reasoning: String = "", images: [Data] = [], isError: Bool = false) {
        self.id = UUID()
        self.role = role
        self.text = text
        self.reasoning = reasoning
        self.images = images
        self.isError = isError
    }
}

struct Conversation: Identifiable, Codable, Equatable {
    var id: UUID
    var title: String
    var messages: [ChatMessage]
    var updatedAt: Date

    init(title: String) {
        self.id = UUID()
        self.title = title
        self.messages = []
        self.updatedAt = Date()
    }
}

struct UsageInfo: Decodable {
    let plan: String
    let used: Double?
    let limit: Double?
    let local: Bool?

    var planLabel: String {
        switch plan {
        case "pro": return "Pro"
        case "max": return "Max"
        case "ultra": return "Ultra"
        default: return "Free"
        }
    }

    /// 0...1, or nil when usage isn't tracked.
    var fraction: Double? {
        guard let used, let limit, limit > 0 else { return nil }
        return min(1, used / limit)
    }
}
