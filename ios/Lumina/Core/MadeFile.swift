import Foundation
import PDFKit
import UIKit

/// A file Lumina made in a chat. Only its text is kept, with the message:
/// a PDF is drawn (DocWriter, DocPDF) from it when it's opened, so the file works on every
/// iPhone the chat syncs to and goes away when the chat is deleted. An
/// image is kept in the Images library; this only points to it.
struct MadeFile: Codable, Identifiable, Equatable {
    enum Kind: String, Codable { case pdf, text, image }

    var id: String = newID()
    var name: String
    var kind: Kind
    /// Markdown for a PDF, the file itself for text, the prompt for an image.
    var source: String
    var pages: Int? = nil
    var imageID: String? = nil

    static let maxSource = 200_000
    /// Asked for often, but these aren't text: this app can't write them.
    private static let binary: Set<String> = ["docx", "doc", "xlsx", "xls", "pptx", "ppt", "zip", "png", "jpg", "jpeg",
                                              "gif", "webp", "heic", "mp3", "mp4", "mov", "wav", "exe", "dmg", "apk", "ipa"]

    struct Problem: LocalizedError {
        let errorDescription: String?
    }

    init(name: String, kind: Kind, source: String) {
        self.name = name
        self.kind = kind
        self.source = source
    }

    init(image: GeneratedImage) {
        self.init(name: image.file, kind: .image, source: image.prompt)
        imageID = image.id
    }

    /// Checks what the model asked for and makes the file. `said` and `past`
    /// (the message, and the chat's files so far) decide how a PDF looks.
    @MainActor
    static func make(name raw: String, content: String, said: String = "", past: [MadeFile] = []) async throws -> MadeFile {
        let name = clean(raw)
        let ext = (name as NSString).pathExtension.lowercased()
        guard !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw Problem(errorDescription: String(localized: "The file had nothing in it."))
        }
        guard content.count <= maxSource else {
            throw Problem(errorDescription: String(localized: "The file is too long."))
        }
        if binary.contains(ext) {
            throw Problem(errorDescription: String(localized: "Lumina can't make .\(ext) files here yet. A PDF or CSV works."))
        }
        var file = MadeFile(name: name, kind: ext == "pdf" ? .pdf : .text, source: content)
        if file.kind == .pdf {
            file.source = DocWriter.settle(content, name: name, said: said, past: past)
            let drawn = await file.draw()
            guard drawn.pages > 0 else {
                throw Problem(errorDescription: String(localized: "The PDF couldn't be drawn."))
            }
            file.pages = drawn.pages
            try? file.write(drawn.data)
        }
        return file
    }

    /// A plain file name: no folders, nothing hidden, always an extension.
    static func clean(_ raw: String) -> String {
        var n = (raw as NSString).lastPathComponent
            .components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>").union(.controlCharacters).union(.newlines)).joined()
            .trimmingCharacters(in: .whitespaces)
        while n.hasPrefix(".") { n.removeFirst() }
        let ext = (n as NSString).pathExtension
        let good = !ext.isEmpty && ext.count <= 10 && ext.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
        let base = String((good ? (n as NSString).deletingPathExtension : n).prefix(80))
        return (base.isEmpty ? "file" : base) + "." + (good ? ext : "txt")
    }

    /// "PDF · 3 pages", "CSV · 12 lines", "Image"
    var meta: String {
        switch kind {
        case .image:
            return String(localized: "Image")
        case .pdf:
            let n = pages ?? 1
            return "PDF · " + (n == 1 ? String(localized: "1 page") : String(localized: "\(n) pages"))
        case .text:
            let n = source.components(separatedBy: "\n").count
            return (name as NSString).pathExtension.uppercased() + " · "
                + (n == 1 ? String(localized: "1 line") : String(localized: "\(n) lines"))
        }
    }

    // MARK: - The file itself

    private var folder: URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("made", isDirectory: true)
            .appendingPathComponent(MadeFile.clean(id + ".d"), isDirectory: true)
    }

    private func write(_ data: Data) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try data.write(to: folder.appendingPathComponent(MadeFile.clean(name)), options: [.atomic, .completeFileProtection])
    }

    @MainActor
    private func draw() async -> (data: Data, pages: Int) {
        if let page = DocWriter.html(source, name: name), let data = await DocPDF.draw(page) {
            return (data, PDFDocument(data: data)?.pageCount ?? 1)
        }
        return PDFMaker.make(markdown: source)
    }

    /// The file on disk, for opening and sharing; written again if iOS has
    /// cleared it. Images: `ImagesStore.fileURL`.
    @MainActor
    func url() async -> URL? {
        guard kind != .image else { return nil }
        let u = folder.appendingPathComponent(MadeFile.clean(name))
        if FileManager.default.fileExists(atPath: u.path) { return u }
        let data = kind == .pdf ? await draw().data : Data(source.utf8)
        do { try write(data) } catch { return nil }
        return u
    }
}

/// Draws Markdown as an A4 PDF.
@MainActor
enum PDFMaker {
    static let maxPages = 200

    private final class Renderer: UIPrintPageRenderer {
        override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 595.2, height: 841.8) }
        override var printableRect: CGRect { paperRect.insetBy(dx: 50, dy: 54) }
    }

    static func make(markdown: String) -> (data: Data, pages: Int) {
        let r = Renderer()
        r.addPrintFormatter(UIMarkupTextPrintFormatter(markupText: html(markdown)), startingAtPageAt: 0)
        let pages = min(r.numberOfPages, maxPages)
        guard pages > 0 else { return (Data(), 0) }
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, r.paperRect, nil)
        r.prepare(forDrawingPages: NSRange(location: 0, length: pages))
        for i in 0..<pages {
            UIGraphicsBeginPDFPage()
            r.drawPage(at: i, in: UIGraphicsGetPDFContextBounds())
        }
        UIGraphicsEndPDFContext()
        return (data as Data, pages)
    }

    // MARK: Markdown to HTML

    private static let css = """
    body { font-family: -apple-system, "Helvetica Neue", sans-serif; font-size: 11.5pt; line-height: 1.5; color: #1a1a1a; }
    h1 { font-size: 22pt; line-height: 1.25; margin: 0 0 10pt; } h2 { font-size: 15pt; margin: 18pt 0 6pt; }
    h3, h4 { font-size: 12.5pt; margin: 14pt 0 4pt; } p { margin: 0 0 8pt; }
    ul, ol { margin: 0 0 8pt; padding-left: 20pt; } li { margin: 0 0 3pt; }
    table { border-collapse: collapse; width: 100%; margin: 4pt 0 12pt; font-size: 10.5pt; }
    th, td { border: 0.5pt solid #bbbbbb; padding: 5pt 7pt; text-align: left; vertical-align: top; } th { background: #f0f1f4; }
    pre { background: #f4f5f7; padding: 8pt; font-size: 9.5pt; white-space: pre-wrap; } code { font-family: Menlo, monospace; font-size: 0.92em; }
    blockquote { margin: 0 0 8pt; padding-left: 10pt; border-left: 2pt solid #c9ccd3; color: #555555; }
    hr { border: 0; border-top: 0.5pt solid #bbbbbb; margin: 12pt 0; } a { color: #2563eb; }
    """

    static func html(_ markdown: String) -> String {
        var out = ""
        for block in MarkdownText.blocks(markdown) {
            switch block {
            case .text(let t): out += text(t)
            case .code(_, let c):
                let code: String = escape(c)
                out += "<pre><code>\(code)</code></pre>"
            case .rule: out += "<hr>"
            case .table(let rows):
                out += "<table>"
                for (i, row) in rows.enumerated() {
                    let tag: String = i == 0 ? "th" : "td"
                    let cells: [String] = row.map { (cell: String) -> String in
                        let inner: String = inline(cell)
                        return "<\(tag)>\(inner)</\(tag)>"
                    }
                    out += "<tr>\(cells.joined())</tr>"
                }
                out += "</table>"
            }
        }
        return "<html><head><meta charset=\"utf-8\"><style>\(css)</style></head><body>\(out)</body></html>"
    }

    private static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }

    private static func inline(_ s: String) -> String {
        var t = escape(s)
        for (pattern, with) in [
            (#"`([^`]+)`"#, "<code>$1</code>"),
            (#"\*\*(.+?)\*\*"#, "<b>$1</b>"),
            (#"(?<![\*\w])\*([^\*\s][^\*]*?)\*(?!\w)"#, "<i>$1</i>"),
            (#"\[([^\]]+)\]\((https?://[^)\s]+)\)"#, "<a href=\"$2\">$1</a>")
        ] {
            t = t.replacingOccurrences(of: pattern, with: with, options: .regularExpression)
        }
        return t
    }

    /// Headings, lists, quotes and paragraphs, line by line.
    private static func text(_ s: String) -> String {
        var out = ""
        var list: String? = nil
        var para: [String] = []
        func endPara() { if !para.isEmpty { out += "<p>" + para.joined(separator: "<br>") + "</p>"; para = [] } }
        func endList() { if let l = list { out += "</\(l)>"; list = nil } }
        func item(_ tag: String, _ body: String) {
            endPara()
            if list != tag { endList(); out += "<\(tag)>"; list = tag }
            out += "<li>" + inline(body) + "</li>"
        }
        for raw in s.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { endPara(); continue }
            if let m = line.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
                endPara(); endList()
                let n = min(4, line[m].filter { $0 == "#" }.count)
                out += "<h\(n)>" + inline(String(line[m.upperBound...])) + "</h\(n)>"
            } else if let m = line.range(of: #"^[-*•]\s+"#, options: .regularExpression) {
                item("ul", String(line[m.upperBound...]))
            } else if let m = line.range(of: #"^\d+[.)]\s+"#, options: .regularExpression) {
                item("ol", String(line[m.upperBound...]))
            } else if line.hasPrefix(">") {
                endPara(); endList()
                out += "<blockquote>" + inline(String(line.dropFirst()).trimmingCharacters(in: .whitespaces)) + "</blockquote>"
            } else {
                endList()
                para.append(inline(line))
            }
        }
        endPara(); endList()
        return out
    }
}
