import Foundation

/// A file a companion made. Only its text is kept, with the message (in
/// companion-chats.json, so it's there after a restart and goes when the chat
/// is cleared). A PDF is drawn from it when it's opened or shared.
/// The main app's is ios/Lumina/Core/MadeFile.swift.
struct MadeFile: Codable, Identifiable, Equatable {
    enum Kind: String, Codable { case pdf, text }

    var id: String = newID()
    var name: String
    var kind: Kind
    /// Markdown for a PDF, the file itself for text.
    var source: String
    var pages: Int? = nil

    /// Why a file couldn't be made, in the companion's words.
    enum Problem: Error, Equatable {
        case empty, tooLong, drawing, cutOff, stopped
        case type(String)

        func words(thai: Bool) -> String {
            switch self {
            case .empty: return thai ? "ไฟล์ออกมาว่างเปล่า ลองบอกอีกทีนะ" : "It came out empty, ask me again."
            case .tooLong: return thai ? "ยาวเกินไปสำหรับไฟล์เดียว" : "It's too long for one file."
            case .drawing: return thai ? "วาด PDF ไม่ได้ ลองใหม่อีกที หรือเอาเป็นไฟล์ข้อความก็ได้" : "The PDF wouldn't draw. Ask me again, or for a text file."
            case .cutOff: return thai ? "เขียนยังไม่ทันจบก็โดนตัด ลองขอแบบสั้นลงนะ" : "It got cut off before the end, so try asking for a shorter one."
            case .stopped: return thai ? "หยุดไว้ก่อนเขียนเสร็จ" : "You stopped me before it was finished."
            case .type(let ext): return thai ? "ยังทำไฟล์ .\(ext) ไม่ได้ เอาเป็น PDF หรือ CSV แทนได้นะ"
                                             : "I can't do .\(ext) files yet. A PDF or a CSV works."
            }
        }
    }

    static let maxSource = 200_000
    /// Asked for often, but this app can't write them.
    private static let binary: Set<String> = ["docx", "doc", "xlsx", "xls", "pptx", "ppt", "pages", "numbers", "key", "rtf", "epub",
                                              "zip", "rar", "png", "jpg", "jpeg", "gif", "webp", "heic", "mp3", "mp4", "mov",
                                              "wav", "exe", "dmg", "apk", "ipa"]
    /// What it writes. Anything else gets .txt added, so a name a model made
    /// up never becomes something iOS or a computer would install or run.
    private static let text: Set<String> = ["txt", "md", "markdown", "csv", "tsv", "html", "htm", "json", "xml", "yaml", "yml", "toml",
                                            "ini", "log", "srt", "vtt", "tex", "svg", "css", "js", "jsx", "ts", "tsx", "py", "swift",
                                            "sql", "java", "kt", "c", "h", "cpp", "cs", "go", "rs", "rb", "php", "lua", "luau", "r", "sh"]

    private init(name: String, kind: Kind, source: String) {
        self.name = name
        self.kind = kind
        self.source = source
    }

    /// Checks what the model wrote and makes the file.
    @MainActor
    static func make(name raw: String, content: String) throws -> MadeFile {
        var name = clean(raw)
        let ext = (name as NSString).pathExtension.lowercased()
        if binary.contains(ext) { throw Problem.type(ext) }
        guard !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw Problem.empty }
        guard content.count <= maxSource else { throw Problem.tooLong }
        if ext != "pdf", !text.contains(ext) { name += ".txt" }
        var file = MadeFile(name: name, kind: ext == "pdf" ? .pdf : .text, source: content)
        if file.kind == .pdf {
            let drawn = PDFMaker.make(markdown: content)
            guard drawn.pages > 0 else { throw Problem.drawing }
            file.pages = drawn.pages
            try? file.write(drawn.data)
        }
        return file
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

    /// "PDF · 3 pages", "CSV · 12 lines"
    var meta: String {
        if kind == .pdf {
            let n = pages ?? 1
            return "PDF · " + (n == 1 ? String(localized: "1 page") : String(localized: "\(n) pages"))
        }
        let n = source.trimmingCharacters(in: .newlines).components(separatedBy: "\n").count
        return ext.uppercased() + " · " + (n == 1 ? String(localized: "1 line") : String(localized: "\(n) lines"))
    }

    // MARK: - The file itself

    private static var root: URL { FileManager.default.temporaryDirectory.appendingPathComponent("made", isDirectory: true) }
    private var folder: URL { Self.root.appendingPathComponent(Self.clean(id + ".d"), isDirectory: true) }

    /// What goes in the file. A CSV and a plain text file start with the mark
    /// that says UTF-8: without it Excel and Quick Look can show Thai as
    /// nonsense.
    @MainActor
    var data: Data {
        if kind == .pdf { return PDFMaker.make(markdown: source).data }
        return Data((["csv", "tsv", "txt"].contains(ext) && !source.hasPrefix("\u{FEFF}") ? "\u{FEFF}" : "").utf8) + Data(source.utf8)
    }

    private func write(_ data: Data) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try data.write(to: folder.appendingPathComponent(Self.clean(name)), options: [.atomic, .completeFileProtection])
    }

    /// The file on disk, for opening and sharing; written again if iOS has
    /// cleared it.
    @MainActor
    func url() -> URL? {
        let u = folder.appendingPathComponent(Self.clean(name))
        if FileManager.default.fileExists(atPath: u.path) { return u }
        do { try write(data) } catch { return nil }
        return u
    }

    /// The chat was cleared: the copies made for opening go too.
    static func forget(_ files: [MadeFile]) {
        for f in files { try? FileManager.default.removeItem(at: f.folder) }
    }
}
