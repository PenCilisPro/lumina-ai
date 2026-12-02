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
                }
            }
        }
    }

    enum Block {
        case text(String)
        case code(String, String)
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

        for line in s.components(separatedBy: "\n") {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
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
                    copied += 1
                } label: {
                    Text(copied > 0 ? LocalizedStringKey("Copied") : LocalizedStringKey("Copy"))
                        .font(.system(size: 14))
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.textSecondary)
            }
            .padding(.horizontal, 15)
            .frame(height: 38)
            .background(Color.white.opacity(0.03))
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.edge).frame(height: 1) }

            ScrollView(.horizontal, showsIndicators: false) {
                Text(code)
                    .font(.system(size: 14, design: .monospaced))
                    .lineSpacing(4)
                    .foregroundStyle(Theme.text)
                    .textSelection(.enabled)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 16)
            }
            .background(Theme.codeBackground)
        }
        .background(Color(hex: 0x171717), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.edge, lineWidth: 1))
        .sensoryFeedback(.success, trigger: copied)
    }
}
