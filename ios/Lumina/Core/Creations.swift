import Foundation

/// Lumina Creations: what Lumina made for you, gathered in one place, like
/// artifacts. Nothing new is stored for it: pages, code and documents are
/// read out of Lumina's replies in your chats and Lumina Code sessions
/// (which already sync between devices), and images come from the Images
/// library on this device. Deleting the chat deletes its creations.
struct Creation: Identifiable, Equatable {
    enum Kind: String, CaseIterable, Identifiable {
        case page, code, document, image
        var id: Self { self }
    }

    /// Where it came from, so "Open chat" can go back to it.
    enum Source: Equatable {
        case chat(String)
        case code(String)
        case images
    }

    var id: String
    var kind: Kind
    var title: String
    /// "JavaScript · 9 lines", "In: Plan a trip", …
    var detail: String
    var date: Date
    var source: Source
    /// The page's HTML, the code, or the document's Markdown. Empty for images.
    var body: String = ""
    var language: String = ""
    var imageID: String? = nil
}

enum CreationsIndex {
    /// Code shorter than this is an example in an answer, not something made.
    static let minCodeLines = 6
    /// A reply counts as a document when it's this long and has headings.
    static let minDocumentWords = 180

    static func build(chats: [Conversation], sessions: [Conversation], images: [GeneratedImage]) -> [Creation] {
        var out: [Creation] = []
        for c in chats { collect(c, source: .chat(c.id), into: &out) }
        for s in sessions { collect(s, source: .code(s.id), into: &out) }
        for img in images {
            out.append(Creation(id: "img-" + img.id, kind: .image, title: img.prompt,
                                detail: img.aspect, date: img.created, source: .images, imageID: img.id))
        }
        return out.sorted { $0.date > $1.date }
    }

    private static func collect(_ conv: Conversation, source: Creation.Source, into out: inout [Creation]) {
        for m in conv.messages where m.role == .assistant {
            let date = Date(millis: m.createdAt)
            // Files made in the chat (images are in the Images library already).
            for f in m.made ?? [] where f.kind != .image {
                let ext = (f.name as NSString).pathExtension.lowercased()
                let page = isPage(language: ext, code: f.source)
                let document = f.kind == .pdf || ["md", "txt"].contains(ext)
                out.append(Creation(id: "made-" + f.id, kind: page ? .page : document ? .document : .code,
                                    title: f.name, detail: f.meta, date: date, source: source,
                                    body: f.source, language: ext))
            }
            let said = Jobs.read(m.content).text      // no questions or checklists
            guard !said.isEmpty else { continue }
            var n = 0
            var prose: [String] = []
            for block in MarkdownText.blocks(said) {
                switch block {
                case .code(let language, let code):
                    n += 1
                    if let item = codeCreation(language: language, code: code, conv: conv, date: date,
                                               id: "\(m.id)-\(n)", source: source) {
                        out.append(item)
                    }
                case .text(let t):
                    prose.append(t)
                default:
                    break
                }
            }
            if let doc = documentCreation(said, prose: prose, conv: conv, date: date,
                                          id: m.id + "-doc", source: source) {
                out.append(doc)
            }
        }
    }

    // MARK: pages and code

    static func isPage(language: String, code: String) -> Bool {
        let l = language.lowercased()
        if l == "html" || l == "htm" || l == "svg" { return true }
        let head = code.prefix(400).lowercased()
        return head.contains("<!doctype html") || head.contains("<html")
    }

    private static func codeCreation(language: String, code: String, conv: Conversation, date: Date,
                                     id: String, source: Creation.Source) -> Creation? {
        let text = code.trimmingCharacters(in: .newlines)
        let lines = text.components(separatedBy: "\n").count
        if isPage(language: language, code: text) {
            guard lines >= 3 else { return nil }
            let title = htmlTitle(text) ?? conv.displayTitle
            return Creation(id: id, kind: .page, title: title,
                            detail: String(localized: "Page · \(lines) lines"),
                            date: date, source: source, body: text, language: language.isEmpty ? "html" : language)
        }
        guard lines >= minCodeLines else { return nil }
        let name = languageName(language)
        return Creation(id: id, kind: .code, title: conv.displayTitle,
                        detail: name + " · " + String(localized: "\(lines) lines"),
                        date: date, source: source, body: text, language: language)
    }

    static func htmlTitle(_ html: String) -> String? {
        guard let open = html.range(of: "<title>", options: .caseInsensitive),
              let close = html.range(of: "</title>", options: .caseInsensitive, range: open.upperBound..<html.endIndex)
        else { return nil }
        let t = html[open.upperBound..<close.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : String(t)
    }

    static func languageName(_ l: String) -> String {
        let names = ["js": "JavaScript", "javascript": "JavaScript", "jsx": "JSX", "ts": "TypeScript",
                     "typescript": "TypeScript", "tsx": "TSX", "py": "Python", "python": "Python",
                     "swift": "Swift", "rust": "Rust", "rs": "Rust", "go": "Go", "java": "Java",
                     "kotlin": "Kotlin", "c": "C", "cpp": "C++", "c++": "C++", "cs": "C#", "csharp": "C#",
                     "rb": "Ruby", "ruby": "Ruby", "php": "PHP", "css": "CSS", "scss": "SCSS",
                     "sql": "SQL", "sh": "Shell", "bash": "Bash", "zsh": "Shell", "json": "JSON",
                     "yaml": "YAML", "yml": "YAML", "lua": "Lua", "luau": "Luau", "md": "Markdown",
                     "markdown": "Markdown", "xml": "XML", "dart": "Dart"]
        let key = l.lowercased()
        if let n = names[key] { return n }
        return key.isEmpty ? String(localized: "Code") : key.prefix(1).uppercased() + key.dropFirst()
    }

    // MARK: documents

    /// A long reply with headings reads as a document (a plan, a report,
    /// notes), not as a chat answer.
    private static func documentCreation(_ markdown: String, prose: [String], conv: Conversation, date: Date,
                                         id: String, source: Creation.Source) -> Creation? {
        let text = prose.joined(separator: "\n")
        let headings = text.components(separatedBy: "\n").filter {
            $0.range(of: #"^\s{0,3}#{1,4}\s+\S"#, options: .regularExpression) != nil
        }
        guard headings.count >= 2 else { return nil }
        let words = text.split(whereSeparator: { $0 == " " || $0 == "\n" }).count
        guard words >= minDocumentWords else { return nil }
        let first = headings[0].replacingOccurrences(of: #"^\s*#+\s*"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: "*", with: "")
            .trimmingCharacters(in: .whitespaces)
        return Creation(id: id, kind: .document, title: first.isEmpty ? conv.displayTitle : first,
                        detail: String(localized: "Document · \(words) words"),
                        date: date, source: source, body: markdown)
    }
}
