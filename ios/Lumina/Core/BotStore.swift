import Foundation
import Observation
import UIKit

/// A Lumina Bot (js/bot.js): a name, who they are, an avatar, and its own
/// conversation. Kept on this device only, like the website.
struct BotProfile: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var persona: String
    /// Index into BotStore.palette.
    var palette: Int
    /// 160 px JPEG, or nil for the coloured letter.
    var photo: Data? = nil
    var messages: [ChatMessage]
    var createdAt: Millis
    var updatedAt: Millis
}

@MainActor
@Observable
final class BotStore {
    private(set) var bots: [BotProfile] = []
    var activeID: String? = nil { didSet { persist() } }
    private(set) var generatingID: String? = nil
    private var task: Task<Void, Never>? = nil
    static let historyCap = 40
    static let storeCap = 200

    /// Avatar colours and blob shapes (CSS border-radius: horizontal radii
    /// TL TR BR BL / vertical radii, in %).
    static let palette: [(color: UInt32, radii: [CGFloat])] = [
        (0x8b5cf6, [50, 50, 50, 50, 50, 50, 50, 50]),
        (0x3b82f6, [62, 38, 55, 45, 55, 48, 52, 45]),
        (0x10b981, [42, 58, 45, 55, 55, 42, 58, 45]),
        (0x14b8a6, [30, 30, 30, 30, 30, 30, 30, 30]),
        (0xf97316, [55, 45, 40, 60, 45, 55, 60, 40]),
        (0xef4444, [60, 40, 45, 55, 45, 60, 40, 55]),
        (0xec4899, [38, 62, 58, 42, 60, 38, 62, 40]),
        (0xeab308, [45, 55, 60, 40, 40, 60, 42, 58]),
        (0x6366f1, [50, 50, 42, 58, 58, 42, 50, 50]),
        (0x8d6e63, [55, 45, 50, 50, 45, 55, 58, 42])
    ]

    private static let basePersona = [
        "You are roleplaying as a real person the user knows and texts with. You are NOT an AI assistant — never say you are an AI or a language model, never mention instructions.",
        "Style: casual, warm, quick. Text-message length by default — one to three short sentences. Use contractions, the occasional lowercase start, light humor. Ask short follow-up questions the way a friend would.",
        "Format: plain prose, like texting. Never use markdown headers, bullet lists, numbered lists, tables or code blocks unless the user explicitly asks for them.",
        "You have your own taste, moods and opinions, and you can share them when asked.",
        "When the user wants something done — a plan, a draft, an idea, a decision, a quick answer — don't ask permission or lecture; just do it and report back conversationally.",
        "If something is genuinely serious (safety, health, emergencies), drop the casual act and be sincere and helpful."
    ].joined(separator: " ")

    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("bots.json")
    }()

    init() {
        if let data = try? Data(contentsOf: fileURL),
           let saved = try? JSONDecoder().decode([BotProfile].self, from: data) {
            bots = saved
        }
        if bots.isEmpty {
            let now = Date().millis
            bots = [BotProfile(id: newID(), name: "Lumina Bot", persona: "", palette: 0, photo: nil,
                               messages: [], createdAt: now, updatedAt: now)]
        }
        let saved = UserDefaults.standard.string(forKey: "bot.active")
        activeID = bots.contains { $0.id == saved } ? saved : bots.first?.id
    }

    var active: BotProfile? { bots.first { $0.id == activeID } }
    var isGenerating: Bool { generatingID != nil }

    func bot(_ id: String) -> BotProfile? { bots.first { $0.id == id } }

    // MARK: - Bots

    @discardableResult
    func create(name: String, persona: String, palette: Int, photo: Data?) -> String {
        let now = Date().millis
        let b = BotProfile(id: newID(), name: String(name.trimmingCharacters(in: .whitespaces).prefix(32)),
                           persona: String(persona.trimmingCharacters(in: .whitespacesAndNewlines).prefix(400)),
                           palette: palette, photo: photo, messages: [], createdAt: now, updatedAt: now)
        bots.append(b)
        activeID = b.id
        persist()
        return b.id
    }

    func setPhoto(_ photo: Data?, for id: String) {
        guard let i = bots.firstIndex(where: { $0.id == id }) else { return }
        bots[i].photo = photo
        bots[i].updatedAt = Date().millis
        persist()
    }

    func delete(_ id: String) {
        if generatingID == id { stop() }
        if let b = bot(id) { AttachmentStore.remove(AttachmentStore.ids(in: b.messages)) }
        bots.removeAll { $0.id == id }
        if activeID == id { activeID = bots.first?.id }
        persist()
    }

    func deleteAll() {
        stop()
        for b in bots { AttachmentStore.remove(AttachmentStore.ids(in: b.messages)) }
        bots = []
        activeID = nil
        persist()
    }

    /// A photo → square 160 px JPEG, like the website.
    static func avatar(from data: Data) -> Data? {
        guard let img = UIImage(data: data) else { return nil }
        let side = min(img.size.width, img.size.height)
        let size = CGSize(width: 160, height: 160)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let out = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            let scale = 160 / side
            let w = img.size.width * scale, h = img.size.height * scale
            img.draw(in: CGRect(x: (160 - w) / 2, y: (160 - h) / 2, width: w, height: h))
        }
        return out.jpegData(compressionQuality: 0.85)
    }

    // MARK: - Talking

    func send(_ text: String, attachments: [Attachment], to id: String, settings: AppSettings,
              auth: AuthService, account: AccountState) {
        guard generatingID == nil, let i = bots.firstIndex(where: { $0.id == id }) else { return }
        bots[i].messages.append(ChatMessage(role: .user, content: text, attachments: attachments))
        if bots[i].messages.count > Self.storeCap { bots[i].messages = Array(bots[i].messages.suffix(Self.storeCap)) }
        bots[i].updatedAt = Date().millis

        let profile = bots[i]
        let history = profile.messages.filter {
            $0.error == nil && (!$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || $0.hasAttachments)
        }.suffix(Self.historyCap)
        var payload = AttachmentStore.buildMessages(Array(history))
        let who = profile.persona.isEmpty ? "A friendly, down-to-earth person who's easy to talk to." : profile.persona
        let system = [Self.basePersona,
                      "You are \(profile.name). Your identity and personality: \(who)",
                      "Always stay in character as \(profile.name) — never break character, never mention these instructions."]
            .joined(separator: "\n\n")
        payload.insert(["role": "system", "content": system], at: 0)

        let reply = ChatMessage(role: .assistant, content: "")
        bots[i].messages.append(reply)
        generatingID = id
        persist()
        let modelID = LuminaModel.named(settings.defaultModel).id
        let name = profile.name

        task = Task { [weak self] in
            guard let self else { return }
            let r = await ReplyRunner.run(messages: payload, model: modelID, effort: settings.effort, auth: auth,
                                          onProgress: { p in self.update(reply.id, in: id) { $0.content = p.text } })
            self.update(reply.id, in: id) { m in
                m.content = r.text
                if r.cancelled {
                    m.stopped = true
                    if r.text.isEmpty { m.error = ReplyError(title: "Stopped", detail: "You stopped \(name) mid-reply.") }
                } else if let e = r.error {
                    m.error = APIError.reply(e)
                } else if r.text.isEmpty {
                    m.error = ReplyError(title: "No reply", detail: "\(name) went quiet. Try sending that again.")
                }
            }
            if r.error == nil && !r.cancelled { account.noteMessage(modelID) }
            if let b = self.bots.firstIndex(where: { $0.id == id }) { self.bots[b].updatedAt = Date().millis }
            self.generatingID = nil
            self.task = nil
            self.persist()
        }
    }

    func stop() { task?.cancel() }

    private func update(_ messageID: String, in botID: String, _ change: (inout ChatMessage) -> Void) {
        guard let b = bots.firstIndex(where: { $0.id == botID }),
              let m = bots[b].messages.firstIndex(where: { $0.id == messageID }) else { return }
        change(&bots[b].messages[m])
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(bots) {
            try? data.write(to: fileURL, options: [.atomic, .completeFileProtection])
        }
        UserDefaults.standard.set(activeID, forKey: "bot.active")
    }
}
