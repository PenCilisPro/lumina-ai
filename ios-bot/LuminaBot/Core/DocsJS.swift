import Foundation
import JavaScriptCore

/// The document writer that the desktop app and the website use (js/docs.js,
/// js/docs-style.js, js/docs-sheet.js, js/docs-files.js, js/bot-files.js), run here with
/// JavaScriptCore, so a Word file is the same one everywhere. Resources/ has
/// copies (as .txt, or Xcode would try to compile them); test/docs.test.js
/// fails when they differ from the originals.
///
/// It only turns text into files: it has no network, no page, and no files
/// but the document fonts (Resources/DocFonts), which it puts in a PDF.
enum DocsJS {
    private static let context: JSContext? = {
        guard let c = JSContext() else { return nil }
        c.exceptionHandler = { c, e in
            NSLog("Lumina documents: %@", e?.toString() ?? "")
            c?.exception = nil
        }
        c.evaluateScript(setup)
        for name in ["docs.js", "docs-style.js", "docs-sheet.js", "docs-files.js", "bot-files.js"] {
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

    private static let setup = """
        var window = this, LM = { ui: {}, botCore: { tr: function (s, v) {
          return s.replace(/\\{(\\w+)\\}/g, function (all, k) { return v && v[k] !== undefined ? v[k] : all; }); } } };
        """
    /// Answers cross over as text; null when something went wrong inside.
    private static let calls = """
        LM.docs.readFont = readFont;
        var lumina = {
          prompt: function () { return LM.botFiles.PROMPT; },
          wanted: function (s) { return LM.botFiles.wanted(s) ? "yes" : ""; },
          claims: function (s) { return LM.botFiles.claims(s) ? "yes" : ""; },
          clean: function (s) { return LM.botFiles.clean(s); },
          make: function (name, content, said, past) { return JSON.stringify(LM.botFiles.make(name, content, { said: said, past: JSON.parse(past || "[]") })); },
          restyled: function (said, near) { var r = LM.botFiles.restyled(said, JSON.parse(near)); return r && JSON.stringify(r); },
          restyle: function (source, key, value) { var f = { source: source }; LM.botFiles.restyle(f, key, value); return f.source; },
          style: function (source) { return JSON.stringify(LM.botFiles.dress({ source: source })); },
          menu: function () { return JSON.stringify(LM.botFiles.menu()); },
          meta: function (kind, info) { return LM.botFiles.meta({ kind: kind, info: JSON.parse(info) }); },
          html: function (kind, source, name) { return LM.docs.html(kind, source, { name: name }); },
          csv: function (source) { return LM.docs.safeCsv(source); },
          bytes: function (kind, source, name) { return LM.docs.make(kind, source, { name: name }).data.slice(); }
        };
        """

    private static func call(_ name: String, _ args: [Any] = []) -> JSValue? {
        guard let v = context?.objectForKeyedSubscript("lumina")?.invokeMethod(name, withArguments: args),
              !v.isUndefined, !v.isNull else { return nil }
        return v
    }

    static let prompt: String = call("prompt")?.toString() ?? ""
    static func wanted(_ s: String) -> Bool { call("wanted", [s])?.toString() == "yes" }
    static func claims(_ s: String) -> Bool { call("claims", [s])?.toString() == "yes" }
    static func clean(_ s: String) -> String { call("clean", [s])?.toString() ?? MadeFile.clean(s) }
    static func meta(kind: String, info: String) -> String? { call("meta", [kind, info])?.toString() }
    static func html(kind: String, source: String, name: String) -> String? { call("html", [kind, source, name])?.toString() }
    static func csv(_ source: String) -> String { call("csv", [source])?.toString() ?? source }

    /// What came of one file: its details, or why it couldn't be made, in
    /// English and in Thai.
    struct Made: Decodable {
        struct File: Decodable {
            var name: String
            var kind: String
            var info: MadeFile.Info?
            /// With the line that keeps a document's look.
            var source: String?
        }
        var file: File?
        var why: [String]?
    }

    /// `said`: the message that asked. `past`: the chat's files, oldest first.
    static func make(name: String, content: String, said: String = "", past: [MadeFile] = []) -> Made? {
        guard let json = call("make", [name, content, said, list(past)])?.toString() else { return nil }
        return try? JSONDecoder().decode(Made.self, from: Data(json.utf8))
    }

    /// "Make it green" needs no model: the newest document in its new look, or nil.
    static func restyled(said: String, near: [MadeFile]) -> Made.File? {
        guard !near.isEmpty, let json = call("restyled", [said, list(near)])?.toString() else { return nil }
        return (try? JSONDecoder().decode(Made.self, from: Data(json.utf8)))?.file
    }

    private static func list(_ files: [MadeFile]) -> String {
        let all = files.map { ["name": $0.name, "source": $0.source] }
        return (try? JSONEncoder().encode(all)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
    }

    // MARK: A PDF's look, changed by hand (Views/MadeFileCard.swift)

    /// What can be picked: [name in the document, name to show, a color's hex].
    struct Menu: Decodable {
        var looks: [[String]] = []
        var fonts: [[String]] = []
        var colors: [[String]] = []
    }
    static let menu: Menu = (call("menu")?.toString()).flatMap { try? JSONDecoder().decode(Menu.self, from: Data($0.utf8)) } ?? Menu()

    /// Its look, font and color now.
    static func style(of source: String) -> [String: String] {
        guard let json = call("style", [source])?.toString() else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: Data(json.utf8))) ?? [:]
    }
    static func restyle(_ source: String, _ key: String, _ value: String) -> String { call("restyle", [source, key, value])?.toString() ?? source }

    /// A Word, Excel or PowerPoint file.
    static func bytes(kind: String, source: String, name: String) -> Data? {
        guard let c = context, let v = call("bytes", [kind, source, name]), let ctx = c.jsGlobalContextRef,
              let object = JSValueToObject(ctx, v.jsValueRef, nil) else { return nil }
        let n = JSObjectGetTypedArrayByteLength(ctx, object, nil)
        guard n > 0, let p = JSObjectGetTypedArrayBytesPtr(ctx, object, nil) else { return nil }
        return Data(bytes: p, count: n)
    }
}
