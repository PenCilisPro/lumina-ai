import Foundation
import JavaScriptCore

/// The document writer that the website, the desktop app and Lumina Bot use
/// (js/docs.js, js/docs-style.js, js/docs-sheet.js, js/docs-files.js), run
/// here with JavaScriptCore for PDFs: the page they're drawn from, with its
/// look, fonts and colors. Resources/ has copies (as .txt, or Xcode would try
/// to compile them); test/docs.test.js fails when they differ.
///
/// It only turns text into a page: it has no network, and no files but the
/// document fonts (Resources/DocFonts).
enum DocWriter {
    private static let context: JSContext? = {
        guard let c = JSContext() else { return nil }
        c.exceptionHandler = { c, e in
            NSLog("Lumina documents: %@", e?.toString() ?? "")
            c?.exception = nil
        }
        c.evaluateScript("var window = this, LM = {};")
        for name in ["docs.js", "docs-style.js", "docs-sheet.js", "docs-files.js"] {
            guard let url = Bundle.main.url(forResource: name, withExtension: "txt"),
                  let code = try? String(contentsOf: url, encoding: .utf8) else {
                NSLog("Lumina documents: %@ is missing", name)
                return nil
            }
            c.evaluateScript(code, withSourceURL: url)
        }
        let font: @convention(block) (String) -> String = { file in
            guard file.range(of: #"^[a-z]+-(regular|bold)-(latin|ext|thai)\.woff2$"#, options: .regularExpression) != nil,
                  let url = Bundle.main.url(forResource: String(file.dropLast(6)), withExtension: "woff2"),
                  let data = try? Data(contentsOf: url) else { return "" }
            return data.base64EncodedString()
        }
        c.setObject(font, forKeyedSubscript: "readFont" as NSString)
        c.evaluateScript(calls)
        return c
    }()

    private static let calls = """
        LM.docs.readFont = readFont;
        var lumina = {
          settle: function (source, name, said, before, others) {
            return LM.docs.style.settle(source, { name: name, kind: "pdf", said: said, before: before, others: JSON.parse(others) });
          },
          html: function (source, name) { return LM.docs.html("pdf", source, { name: name }); }
        };
        """

    private static func call(_ name: String, _ args: [Any]) -> String? {
        guard let v = context?.objectForKeyedSubscript("lumina")?.invokeMethod(name, withArguments: args),
              !v.isUndefined, !v.isNull else { return nil }
        return v.toString()
    }

    /// The document with the line that keeps its look: what was asked for,
    /// or how it looked before, or one that suits it.
    /// `past`: the chat's files, oldest first.
    static func settle(_ source: String, name: String, said: String, past: [MadeFile]) -> String {
        let pdfs = past.filter { $0.kind == .pdf }
        let others = pdfs.filter { $0.name != name }.suffix(3).map(\.source)
        let json = (try? JSONEncoder().encode(Array(others))).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
        return call("settle", [source, name, said, pdfs.last { $0.name == name }?.source ?? "", json]) ?? source
    }

    static func html(_ source: String, name: String) -> String? { call("html", [source, name]) }

    /// What the model is told about it, in the make_file tool.
    static let styles = "A PDF can say how it looks on its first line, before the title, like: Style: look=magazine, font=handwritten, color=teal+coral. look: clean, bold, report, magazine, playful, elegant, minimal or notes. font: official, easy, modern, geometric, bold, rounded, tech, serif, slab, luxury, handwritten or calligraphy (title=… for a different one on the headings). color: up to three by name or #hex, or rainbow. size: small or large. Add that line only when they ask for a look, font or color; without it a fitting one is picked. There are no other fonts: use the closest and say which. When you change a PDF, make it again under the same name and leave the line as it is, unless the look is what they want changed."
}
