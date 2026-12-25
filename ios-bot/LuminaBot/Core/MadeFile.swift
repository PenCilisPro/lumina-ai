import Foundation

/// A file a companion made. Only its text is kept, with the message (in
/// companion-chats.json, so it's there after a restart and goes when the chat
/// is cleared). The file itself is made from it when it's opened or shared:
/// Word, Excel and PowerPoint by DocsJS, a PDF by DocPDF.
/// The main app's is ios/Lumina/Core/MadeFile.swift.
struct MadeFile: Codable, Identifiable, Equatable {
    /// office: Word, Excel and PowerPoint.
    enum Kind: String, Codable { case pdf, text, office }

    /// What the card says about it (js/bot-files.js).
    struct Info: Codable, Equatable {
        var slides: Int? = nil
        var sheets: Int? = nil
        var rows: Int? = nil
        var words: Int? = nil
        var lines: Int? = nil
        /// Formulas that don't work out.
        var problems: [String]? = nil
    }

    var id: String = newID()
    var name: String
    var kind: Kind
    /// Markdown for a document, the file itself for text.
    var source: String
    /// Files from before Word and Excel say their pages.
    var pages: Int? = nil
    var info: Info? = nil
    /// A new version of one made earlier in the chat.
    var again: Bool? = nil

    /// Why a file couldn't be made, in the companion's words.
    enum Problem: Error, Equatable {
        case drawing, cutOff, stopped
        /// From the document writer, in English and Thai.
        case said(String, String)

        func words(thai: Bool) -> String {
            switch self {
            case .drawing: return thai ? "ทำออกมาไม่สำเร็จ ลองบอกอีกทีนะ" : "It wouldn't come together. Ask me again."
            case .cutOff: return thai ? "เขียนยังไม่ทันจบก็โดนตัด ลองขอแบบสั้นลงนะ" : "It got cut off before the end, so try asking for a shorter one."
            case .stopped: return thai ? "หยุดไว้ก่อนเขียนเสร็จ" : "You stopped me before it was finished."
            case .said(let english, let thaiWords): return thai ? thaiWords : english
            }
        }
    }

    private init(name: String, kind: Kind, source: String, info: Info?) {
        self.name = name
        self.kind = kind
        self.source = source
        self.info = info
    }

    /// Checks what the model wrote and makes the file. The types it can make,
    /// and what a made-up one becomes, are decided in js/bot-files.js.
    static func make(name raw: String, content: String, said: String = "", past: [MadeFile] = []) throws -> MadeFile {
        guard let made = DocsJS.make(name: raw, content: content, said: said, past: past) else { throw Problem.drawing }
        guard let f = made.file else {
            throw made.why.flatMap { $0.count == 2 ? Problem.said($0[0], $0[1]) : nil } ?? Problem.drawing
        }
        return MadeFile(f, source: content)
    }

    private init(_ f: DocsJS.Made.File, source: String) {
        self.init(name: f.name, kind: f.kind == "pdf" ? .pdf : ["docx", "xlsx", "pptx"].contains(f.kind) ? .office : .text,
                  source: f.source ?? source, info: f.info)
    }

    /// "Make it green" when the reply brought no file: the newest document
    /// of the last few messages, in the look they asked for.
    static func restyled(said: String, near: [MadeFile]) -> MadeFile? {
        DocsJS.restyled(said: said, near: near).map { MadeFile($0, source: "") }
    }

    /// The same PDF with another look, font or color. A new id, so nothing
    /// shows the copy drawn before.
    func dressed(_ key: String, _ value: String) -> MadeFile {
        var f = self
        f.source = DocsJS.restyle(source, key, value)
        f.id = newID()
        return f
    }

    /// A plain file name: no folders, nothing hidden or invisible, always an extension.
    static func clean(_ raw: String) -> String {
        var n = (raw as NSString).lastPathComponent
            .components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>").union(.controlCharacters).union(.newlines)).joined()
            .trimmingCharacters(in: .whitespaces)
        while n.hasPrefix(".") { n.removeFirst() }
        let ext = (n as NSString).pathExtension
        let good = !ext.isEmpty && ext.count <= 10 && ext.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
        let base = String((good ? (n as NSString).deletingPathExtension : n).prefix(60)).trimmingCharacters(in: .whitespaces)
        return (base.isEmpty ? "file" : base) + "." + (good ? ext : "txt")
    }

    var ext: String { (name as NSString).pathExtension.lowercased() }

    /// "Word · 240 words", "Excel · 12 rows"
    var meta: String {
        if kind == .pdf, info == nil {
            let n = pages ?? 1
            return "PDF · " + (n == 1 ? String(localized: "1 page") : String(localized: "\(n) pages"))
        }
        let known = info ?? Info(lines: source.trimmingCharacters(in: .newlines).components(separatedBy: "\n").count)
        let json = (try? JSONEncoder().encode(known)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        let what = DocsJS.meta(kind: ext, info: json) ?? ext.uppercased()
        return again == true ? String(localized: "Updated") + " · " + what : what
    }

    /// How it looks, for reading it in the app and for drawing the PDF.
    var html: String? { DocsJS.html(kind: ext, source: source, name: name) }

    // MARK: - The file itself

    private static var root: URL { FileManager.default.temporaryDirectory.appendingPathComponent("made", isDirectory: true) }
    private var folder: URL { Self.root.appendingPathComponent(Self.clean(id + ".d"), isDirectory: true) }

    /// What goes in the file. A CSV and a plain text file start with the mark
    /// that says UTF-8: without it Excel and Quick Look can show Thai as
    /// nonsense.
    @MainActor
    private func data() async -> Data? {
        switch kind {
        case .office: return DocsJS.bytes(kind: ext, source: source, name: name)
        case .pdf:
            if let html, let drawn = await DocPDF.draw(html) { return drawn }
            let plain = PDFMaker.make(markdown: source)
            return plain.pages > 0 ? plain.data : nil
        case .text:
            let words = ["csv", "tsv"].contains(ext) ? DocsJS.csv(source) : source
            return Data((["csv", "tsv", "txt"].contains(ext) && !words.hasPrefix("\u{FEFF}") ? "\u{FEFF}" : "").utf8) + Data(words.utf8)
        }
    }

    /// The file on disk, for opening and sharing; written again if iOS has
    /// cleared it.
    @MainActor
    func url() async -> URL? {
        let u = folder.appendingPathComponent(Self.clean(name))
        if FileManager.default.fileExists(atPath: u.path) { return u }
        guard let d = await data() else { return nil }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try d.write(to: u, options: [.atomic, .completeFileProtection])
        } catch { return nil }
        return u
    }

    /// The chat was cleared: the copies made for opening go too.
    static func forget(_ files: [MadeFile]) {
        for f in files { try? FileManager.default.removeItem(at: f.folder) }
    }
}
