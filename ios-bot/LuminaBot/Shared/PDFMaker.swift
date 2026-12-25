// Copied from ios/Lumina for Lumina Bot: PDFMaker from Core/MadeFile.swift,
// and the block reader from Views/MarkdownText.swift.
// Keep them in step when one changes (test/ios-shared.test.js checks).

import Foundation
import UIKit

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

/// Splits Markdown into text, code, tables and rules. The chat itself shows
/// plain text; only files use this.
enum MarkdownText {
    enum Block {
        case text(String)
        case code(String, String)
        case table([[String]])
        case rule
    }

    private static func cells(_ line: String) -> [String] {
        var t = line.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("|") { t.removeFirst() }
        if t.hasSuffix("|") { t.removeLast() }
        return t.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }

    private static func isTableSeparator(_ line: String) -> Bool {
        line.range(of: #"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$"#, options: .regularExpression) != nil
    }

    static func blocks(_ s: String) -> [Block] {
        var out: [Block] = []
        var text: [String] = []
        var code: [String]?
        var language = ""

        func flushText() {
            let joined = text.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !joined.isEmpty { out.append(.text(joined)) }
            text = []
        }

        let lines = s.components(separatedBy: "\n")
        var i = 0
        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            defer { i += 1 }
            if code == nil, trimmed.contains("|"), i + 1 < lines.count, isTableSeparator(lines[i + 1]) {
                flushText()
                var rows = [cells(line)]
                i += 2
                while i < lines.count, lines[i].contains("|"), !lines[i].trimmingCharacters(in: .whitespaces).isEmpty {
                    rows.append(cells(lines[i]))
                    i += 1
                }
                i -= 1
                out.append(.table(rows))
                continue
            }
            if code == nil, trimmed.range(of: #"^(-{3,}|\*{3,}|_{3,})$"#, options: .regularExpression) != nil {
                flushText()
                out.append(.rule)
                continue
            }
            if trimmed.hasPrefix("```") {
                if let c = code {
                    out.append(.code(language, c.joined(separator: "\n")))
                    code = nil
                } else {
                    flushText()
                    language = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                    code = []
                }
            } else if code != nil {
                code?.append(line)
            } else {
                text.append(line)
            }
        }
        // A fence still open (reply streaming) shows as code so far.
        if let c = code { out.append(.code(language, c.joined(separator: "\n"))) }
        flushText()
        return out
    }
}
