import SwiftUI
import UIKit

/// Renders the subset of Markdown chat replies use: fenced code blocks,
/// headings, bullet lists and inline styles (bold, italic, code, links).
struct MarkdownText: View {
    let source: String
    init(_ source: String) { self.source = source }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(Self.blocks(source).enumerated()), id: \.offset) { _, block in
                switch block {
                case .text(let t):
                    Text(Self.attributed(t))
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                case .code(let language, let code):
                    CodeBlockView(language: language, code: code)
                case .table(let rows):
                    TableBlock(rows: rows)
                case .rule:
                    Rectangle().fill(Theme.edge).frame(height: 1).padding(.vertical, 4)
                }
            }
        }
    }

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

    static func attributed(_ t: String) -> AttributedString {
        let lines = t.components(separatedBy: "\n").map { line -> String in
            if let r = line.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
                return "**" + String(line[r.upperBound...]) + "**"
            }
            if let r = line.range(of: #"^\s*>\s?"#, options: .regularExpression) {
                return "▎ _" + String(line[r.upperBound...]) + "_"
            }
            if let r = line.range(of: #"^\s*[-*+]\s+"#, options: .regularExpression) {
                let indent = String(line.prefix { $0 == " " })
                return indent + "• " + String(line[r.upperBound...])
            }
            return line
        }
        let markdown = lines.joined(separator: "\n")
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: markdown, options: options)) ?? AttributedString(t)
    }
}

struct CodeBlockView: View {
    let language: String
    let code: String
    @State private var copied = 0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    /// iPhone's Reduce Motion, or Lumina's own switch in Settings.
    private var reduceMotion: Bool { systemReduceMotion || AppSettings.shared.reduceMotion }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(verbatim: (language.isEmpty ? "code" : language).uppercased())
                    .font(.system(size: 12, design: .monospaced))
                    .tracking(1)
                    .foregroundStyle(Theme.textSecondary)
                Spacer()
                Button {
                    UIPasteboard.general.string = code
                    withAnimation(Motion.pick(Motion.swap, reduceMotion: reduceMotion)) { copied += 1 }
                } label: {
                    ZStack {
                        Icon(copied > 0 ? "checkmark" : "doc.on.doc", size: 17)
                            .id(copied > 0)
                            .transition(.iconSwap(reduceMotion: reduceMotion))
                    }
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(copied > 0 ? Theme.accent : Theme.textSecondary)
                .accessibilityLabel(copied > 0 ? "Copied" : "Copy code")
                .task {
                    // Screen recordings (ios/scripts/animations.sh): copy once.
                    guard DemoMode.screen == "anim-copy" else { return }
                    try? await Task.sleep(for: .seconds(7.5))
                    withAnimation(Motion.pick(Motion.swap, reduceMotion: reduceMotion)) { copied += 1 }
                }
                .task(id: copied) {
                    guard copied > 0 else { return }
                    try? await Task.sleep(for: .seconds(1.5))
                    withAnimation(Motion.pick(Motion.swap, reduceMotion: reduceMotion)) { copied = 0 }
                }
            }
            .padding(.horizontal, 15)
            .frame(height: 38)
            .background(Color.white.opacity(0.03))
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.edge).frame(height: 1) }

            ScrollView(.horizontal, showsIndicators: false) {
                Text(code)
                    .font(.system(size: 14 * AppSettings.shared.textScale, design: .monospaced))
                    .lineSpacing(4)
                    .foregroundStyle(Theme.text)
                    .textSelection(.enabled)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 16)
            }
            .background(Theme.codeBackground)
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.edge, lineWidth: 1))
        .haptic(.success, trigger: copied)
    }
}

/// A Markdown table, scrollable sideways on narrow screens.
struct TableBlock: View {
    let rows: [[String]]

    var body: some View {
        let columns = rows.map(\.count).max() ?? 0
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                    GridRow {
                        ForEach(0..<columns, id: \.self) { c in
                            Text(MarkdownText.attributed(c < row.count ? row[c] : ""))
                                .font(.system(size: 14 * AppSettings.shared.textScale, weight: r == 0 ? .semibold : .regular))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .frame(minWidth: 70, alignment: .leading)
                                .background(r == 0 ? Theme.elevated : Color.clear)
                        }
                    }
                    if r < rows.count - 1 {
                        Rectangle().fill(Theme.edge).frame(height: 1).gridCellUnsizedAxes(.horizontal)
                    }
                }
            }
        }
        .card(radius: 12)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
