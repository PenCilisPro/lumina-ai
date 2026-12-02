import Foundation

/// The website's changelog (changelog.html), read into native sections.
/// Loaded from the website so it is always current; the copy bundled
/// with the app (Resources/changelog.html) is used offline.
struct Release: Identifiable {
    struct Section: Identifiable {
        let id = UUID()
        let title: String
        /// Markdown-ish bullet text (**bold**, `code`).
        let items: [String]
    }
    let id: String
    let title: String
    let date: String
    let sections: [Section]
}

enum Changelog {
    static func load() async -> [Release] {
        let url = LuminaConfig.backendURL.appendingPathComponent("changelog.html")
        var req = URLRequest(url: url)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.timeoutInterval = 15
        if let result = try? await URLSession.shared.data(for: req),
           (result.1 as? HTTPURLResponse)?.statusCode == 200,
           let html = String(data: result.0, encoding: .utf8) {
            let r = parse(html)
            if !r.isEmpty { return r }
        }
        return bundled()
    }

    static func bundled() -> [Release] {
        guard let url = Bundle.main.url(forResource: "changelog", withExtension: "html"),
              let html = try? String(contentsOf: url, encoding: .utf8) else { return [] }
        return parse(html)
    }

    static func parse(_ html: String) -> [Release] {
        var out: [Release] = []
        for article in matches(#"<article[^>]*id="([^"]*)"[^>]*>([\s\S]*?)</article>"#, in: html) {
            guard article.count >= 3 else { continue }
            let id = article[1], body = article[2]
            let title = clean(matches(#"<h2[^>]*>([\s\S]*?)</h2>"#, in: body).first?[1] ?? "")
            let date = clean(matches(#"<time[^>]*>([\s\S]*?)</time>"#, in: body).first?[1] ?? "")
            var sections: [Release.Section] = []
            // Each <h3> followed by its <ul>.
            for s in matches(#"<h3[^>]*>([\s\S]*?)</h3>\s*<ul[^>]*>([\s\S]*?)</ul>"#, in: body) {
                let items = matches(#"<li[^>]*>([\s\S]*?)</li>"#, in: s[2]).map { inline($0[1]) }
                sections.append(Release.Section(title: clean(s[1]), items: items))
            }
            if sections.isEmpty {
                let items = matches(#"<li[^>]*>([\s\S]*?)</li>"#, in: body).map { inline($0[1]) }
                if !items.isEmpty { sections.append(Release.Section(title: "", items: items)) }
            }
            if !title.isEmpty { out.append(Release(id: id, title: title, date: date, sections: sections)) }
        }
        return out
    }

    private static func matches(_ pattern: String, in s: String) -> [[String]] {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = s as NSString
        return re.matches(in: s, range: NSRange(location: 0, length: ns.length)).map { m in
            (0..<m.numberOfRanges).map { i in
                let r = m.range(at: i)
                return r.location == NSNotFound ? "" : ns.substring(with: r)
            }
        }
    }

    /// Keeps bold and code as Markdown, drops other tags.
    private static func inline(_ s: String) -> String {
        var t = s
        t = t.replacingOccurrences(of: #"<(strong|b)>([\s\S]*?)</(strong|b)>"#, with: "**$2**", options: .regularExpression)
        t = t.replacingOccurrences(of: #"<code>([\s\S]*?)</code>"#, with: "`$1`", options: .regularExpression)
        t = t.replacingOccurrences(of: #"<(em|i)>([\s\S]*?)</(em|i)>"#, with: "_$2_", options: .regularExpression)
        return clean(t)
    }

    private static func clean(_ s: String) -> String {
        var t = s.replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
        let entities = ["&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&nbsp;": " ", "&rarr;": "→", "&middot;": "·", "&mdash;": "—", "&ndash;": "–"]
        for (k, v) in entities { t = t.replacingOccurrences(of: k, with: v) }
        return t.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    }
}
