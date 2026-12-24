import Foundation
import JavaScriptCore

/// The document writer that the desktop app and the website use (js/docs.js,
/// js/docs-sheet.js, js/docs-files.js, js/bot-files.js), run here with
/// JavaScriptCore, so a Word file is the same one everywhere. Resources/ has
/// copies (as .txt, or Xcode would try to compile them); test/docs.test.js
/// fails when they differ from the originals.
///
/// It only turns text into files: it has no network, no files and no page.
enum DocsJS {
    private static let context: JSContext? = {
        guard let c = JSContext() else { return nil }
        c.exceptionHandler = { c, e in
            NSLog("Lumina documents: %@", e?.toString() ?? "")
            c?.exception = nil
        }
        c.evaluateScript(setup)
        for name in ["docs.js", "docs-sheet.js", "docs-files.js", "bot-files.js"] {
            guard let url = Bundle.main.url(forResource: name, withExtension: "txt"),
                  let code = try? String(contentsOf: url, encoding: .utf8) else {
                NSLog("Lumina documents: %@ is missing", name)
                return nil
            }
            c.evaluateScript(code, withSourceURL: url)
        }
        c.evaluateScript(calls)
        return c
    }()

    private static let setup = """
        var window = this, LM = { ui: {}, botCore: { tr: function (s, v) {
          return s.replace(/\\{(\\w+)\\}/g, function (all, k) { return v && v[k] !== undefined ? v[k] : all; }); } } };
        """
    /// Answers cross over as text; null when something went wrong inside.
    private static let calls = """
        var lumina = {
          prompt: function () { return LM.botFiles.PROMPT; },
          wanted: function (s) { return LM.botFiles.wanted(s) ? "yes" : ""; },
          claims: function (s) { return LM.botFiles.claims(s) ? "yes" : ""; },
          clean: function (s) { return LM.botFiles.clean(s); },
          make: function (name, content) { return JSON.stringify(LM.botFiles.make(name, content)); },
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
        }
        var file: File?
        var why: [String]?
    }

    static func make(name: String, content: String) -> Made? {
        guard let json = call("make", [name, content])?.toString() else { return nil }
        return try? JSONDecoder().decode(Made.self, from: Data(json.utf8))
    }

    /// A Word, Excel or PowerPoint file.
    static func bytes(kind: String, source: String, name: String) -> Data? {
        guard let c = context, let v = call("bytes", [kind, source, name]), let ctx = c.jsGlobalContextRef,
              let object = JSValueToObject(ctx, v.jsValueRef, nil) else { return nil }
        let n = JSObjectGetTypedArrayByteLength(ctx, object, nil)
        guard n > 0, let p = JSObjectGetTypedArrayBytesPtr(ctx, object, nil) else { return nil }
        return Data(bytes: p, count: n)
    }
}
