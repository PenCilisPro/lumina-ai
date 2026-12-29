// Copied from ios/Lumina/Core/AttachmentStore.swift (PR 9, ios-quiet-standard) for Lumina Bot.
// Keep the two in step when one changes.

import Foundation
import UIKit
import PDFKit
import UniformTypeIdentifiers

/// Reading photos, PDFs and text files, like js/attach.js: the same
/// limits, the same payload the model gets, and the full photo / file
/// text kept on this device (only the small record syncs).
enum AttachmentStore {
    static let maxFiles = 6
    static let maxImages = 4
    static let imageSide: CGFloat = 1536
    static let thumbSide: CGFloat = 320
    static let maxImageInput = 25 * 1024 * 1024
    static let maxPdfInput = 30 * 1024 * 1024
    static let maxPdfPages = 1500
    static let maxTextInput = 8 * 1024 * 1024
    /// A file's text: what the biggest model could hold, about.
    static let maxTextBytes = 3_500_000

    /// The file picker's types: PDFs, text and source code, images.
    static let fileTypes: [UTType] = [.pdf, .image, .plainText, .text, .sourceCode, .json, .xml, .commaSeparatedText, .yaml, .html, .data]

    private static let dir: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let d = base.appendingPathComponent("files", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()

    private static func url(_ id: String) -> URL {
        dir.appendingPathComponent(id.replacingOccurrences(of: "/", with: "_"))
    }

    // MARK: - Payload storage

    /// Full JPEG for an image; UTF-8 text for a PDF or text file.
    static func payload(_ id: String) -> Data? { try? Data(contentsOf: url(id)) }

    static func text(_ id: String) -> String? { payload(id).flatMap { String(data: $0, encoding: .utf8) } }

    static func store(_ data: Data, for id: String) {
        try? data.write(to: url(id), options: [.atomic, .completeFileProtection])
    }

    static func remove(_ ids: [String]) {
        for id in ids { try? FileManager.default.removeItem(at: url(id)) }
    }

    static func removeAll() {
        try? FileManager.default.removeItem(at: dir)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    static func ids(in messages: [ChatMessage]) -> [String] {
        messages.flatMap { ($0.attachments ?? []).map(\.id) }
    }

    // MARK: - Reading

    struct ReadError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    static func image(from data: Data, name: String = "photo.jpg") throws -> Attachment {
        guard data.count <= maxImageInput else {
            throw ReadError(message: String(localized: "This image is over 25 MB. Try a smaller one."))
        }
        guard let ui = UIImage(data: data),
              let full = scaled(ui, maxSide: imageSide)?.jpegData(compressionQuality: 0.85) else {
            throw ReadError(message: String(localized: "Couldn't read that image."))
        }
        var a = Attachment(id: newID(), kind: .image, name: name, thumb: thumbURL(ui))
        a.w = Int(ui.size.width)
        a.h = Int(ui.size.height)
        store(full, for: a.id)
        return a
    }

    static func file(at url: URL) throws -> Attachment {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let name = url.lastPathComponent
        let type = UTType(filenameExtension: url.pathExtension)

        if type?.conforms(to: .pdf) == true || url.pathExtension.lowercased() == "pdf" {
            return try pdf(at: url, name: name)
        }
        let data = try Data(contentsOf: url)
        if type?.conforms(to: .image) == true {
            return try image(from: data, name: name)
        }
        return try textFile(data, name: name)
    }

    private static func pdf(at url: URL, name: String) throws -> Attachment {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size <= maxPdfInput else {
            throw ReadError(message: String(localized: "This PDF is over 30 MB. Try a smaller one."))
        }
        guard let doc = PDFDocument(url: url) else {
            throw ReadError(message: String(localized: "Couldn't open this PDF. It may be damaged or password-protected."))
        }
        let pages = doc.pageCount
        var text = ""
        for i in 0..<min(pages, maxPdfPages) {
            if let s = doc.page(at: i)?.string { text += s + "\n\n" }
            if text.utf8.count > maxTextBytes { break }
        }
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            throw ReadError(message: String(localized: "This PDF has no text Lumina can read (it may be scanned images)."))
        }
        var thumb = ""
        if let page = doc.page(at: 0) {
            thumb = thumbURL(page.thumbnail(of: CGSize(width: thumbSide, height: thumbSide), for: .mediaBox))
        }
        var a = Attachment(id: newID(), kind: .pdf, name: name, thumb: thumb)
        a.pages = pages
        a.truncated = text.utf8.count > maxTextBytes || pages > maxPdfPages
        keep(text, for: &a)
        return a
    }

    private static func textFile(_ data: Data, name: String) throws -> Attachment {
        guard data.count <= maxTextInput else {
            throw ReadError(message: String(localized: "This file is over 8 MB. Paste the part you need instead."))
        }
        guard let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1),
              !text.contains("\u{0}") else {
            throw ReadError(message: String(localized: "Lumina can read photos, PDFs and text or code files."))
        }
        var a = Attachment(id: newID(), kind: .text, name: name, thumb: "")
        a.lines = text.components(separatedBy: "\n").count
        a.truncated = text.utf8.count > maxTextBytes
        keep(text, for: &a)
        return a
    }

    /// Stores a file's text, up to the limit, with what it takes of the window.
    private static func keep(_ text: String, for a: inout Attachment) {
        let part = text.utf8.count > maxTextBytes ? String(decoding: text.utf8.prefix(maxTextBytes), as: UTF8.self) : text
        a.tokens = ContextWindow.tokens(part)
        store(Data(part.utf8), for: a.id)
    }

    static func scaled(_ image: UIImage, maxSide: CGFloat) -> UIImage? {
        let longest = max(image.size.width, image.size.height)
        guard longest > 0 else { return nil }
        let scale = min(1, maxSide / longest)
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    static func thumbURL(_ image: UIImage) -> String {
        guard let small = scaled(image, maxSide: thumbSide),
              let data = small.jpegData(compressionQuality: 0.72) else { return "" }
        return "data:image/jpeg;base64," + data.base64EncodedString()
    }

    // MARK: - What the model gets (js/attach.js buildMessages)

    /// OpenAI-style messages: file text inlined (`room` tokens in all,
    /// newest first), only the latest photo message's images sent as
    /// images, earlier ones mentioned by name.
    static func buildMessages(_ history: [ChatMessage], room: Int = 15_000) -> [[String: Any]] {
        let lastImageMsg = history.last { $0.role == .user && !$0.images.isEmpty }?.id

        var budget = room
        var docText: [String: String] = [:]
        for m in history.reversed() {
            for a in m.attachments ?? [] where a.kind != .image && budget > 0 {
                if let t = text(a.id) {
                    let part = ContextWindow.cut(t, to: budget)
                    docText[a.id] = part
                    budget -= ContextWindow.tokens(part)
                }
            }
        }

        return history.map { m -> [String: Any] in
            let role = m.role == .assistant ? "assistant" : "user"
            let atts = m.attachments ?? []
            if role != "user" || atts.isEmpty { return ["role": role, "content": m.content] }

            var notes: [String] = []
            var images: [[String: Any]] = []
            for a in atts {
                switch a.kind {
                case .pdf:
                    if let t = docText[a.id] {
                        notes.append("[Attached PDF: \(a.name), \(a.detail)]\n" + t)
                    } else {
                        notes.append("[Attached PDF: \(a.name) — its text is no longer available on this device]")
                    }
                case .text:
                    if let t = docText[a.id] {
                        let lang = URL(fileURLWithPath: a.name).pathExtension.lowercased()
                        notes.append("[Attached file: \(a.name)\(a.truncated == true ? " (truncated)" : "")]\n```\(lang)\n\(t)\n```")
                    } else {
                        notes.append("[Attached file: \(a.name) — its contents are no longer available on this device]")
                    }
                case .image:
                    if m.id == lastImageMsg {
                        if let data = payload(a.id) {
                            images.append(["type": "image_url",
                                           "image_url": ["url": "data:image/jpeg;base64," + data.base64EncodedString()]])
                        } else if let thumb = a.thumbData {
                            // Synced from another device: only the thumbnail is here.
                            images.append(["type": "image_url",
                                           "image_url": ["url": "data:image/jpeg;base64," + thumb.base64EncodedString()]])
                        } else {
                            notes.append("[Image \(a.name) is no longer available on this device]")
                        }
                    } else {
                        notes.append("[Earlier image: \(a.name)]")
                    }
                }
            }
            let body = m.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? (images.isEmpty ? "Take a look at the attached file." : "Take a look at this.")
                : m.content
            let text = (notes.isEmpty ? "" : notes.joined(separator: "\n\n") + "\n\n") + body
            if images.isEmpty { return ["role": "user", "content": text] }
            var parts: [[String: Any]] = [["type": "text", "text": text]]
            parts.append(contentsOf: images)
            return ["role": "user", "content": parts]
        }
    }

    /// "Read 1 image with Lumina Vision · Read menu.pdf (3 pages)"
    static func describeReaders(_ message: ChatMessage?, payload: [[String: Any]]) -> String? {
        guard let message, message.hasAttachments else { return nil }
        let content = payload.last?["content"] as? [[String: Any]]
        let images: [[String: Any]] = content?.filter { ($0["type"] as? String) == "image_url" } ?? []
        let sent: Int = images.count
        var bits: [String] = []
        if sent > 0 { bits.append("Read \(sent) \(sent == 1 ? "image" : "images") with Lumina Vision") }
        for a in message.files { bits.append("Read \(a.name) (\(a.detail))") }
        return bits.isEmpty ? nil : bits.joined(separator: " · ")
    }
}
