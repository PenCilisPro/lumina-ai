import Foundation

/// Bots made in the old Bot tab, before Lumina Bot became its own app.
/// They lived only on this device (Application Support/bots.json) and the
/// new app can't read another app's files, so they stay here until the
/// person deletes them from Settings › Data controls or deletes the account.
enum LegacyBotData {
    private struct Saved: Decodable { var messages: [ChatMessage] }

    private static var fileURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("bots.json")
    }

    static var exists: Bool { !DemoMode.isOn && FileManager.default.fileExists(atPath: fileURL.path) }

    static func erase() {
        if let data = try? Data(contentsOf: fileURL),
           let saved = try? JSONDecoder().decode([Saved].self, from: data) {
            for b in saved { AttachmentStore.remove(AttachmentStore.ids(in: b.messages)) }
        }
        try? FileManager.default.removeItem(at: fileURL)
        UserDefaults.standard.removeObject(forKey: "bot.active")
    }
}
