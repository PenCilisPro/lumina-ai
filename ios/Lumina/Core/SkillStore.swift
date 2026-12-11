import Foundation
import Observation

/// A skill: a saved set of instructions (a SKILL.md: optional "---" front
/// matter with name and description, then the instructions). Same shape
/// as js/skills.js. While one is on in Lumina Code, its instructions go to
/// the model as a system message.
struct InstalledSkill: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    var description: String
    var prompt: String
    var source: String
    var added: Double
    var builtin: Bool? = nil

    var isBuiltin: Bool { builtin == true }
}

/// A skill in the marketplace (js/market.js SKILLS): Lumina's own carry
/// their instructions; the others are SKILL.md files from a fixed commit
/// on GitHub, downloaded when installed.
struct MarketSkill: Decodable, Identifiable, Hashable {
    let id: String
    let cat: String
    let by: String
    let color: String
    let label: String
    let desc: String
    let prompt: String?
    let url: String?
}

struct SkillCategory: Decodable, Identifiable, Hashable {
    let id: String
    let label: String
}

/// Skills, as on the desktop and web app (js/skills.js, js/market.js):
/// built-in ones that can't be removed, plus ones you install from the
/// marketplace, a link, a file, or text you paste. They're kept on this
/// device. Lumina uses the instructions only; scripts are never run.
@MainActor
@Observable
final class SkillStore {
    static let maxSkills = 50
    static let maxPrompt = 40_000
    static let maxFetch = 400_000

    private(set) var installed: [InstalledSkill] = []
    private(set) var builtins: [InstalledSkill] = []
    private(set) var market: [MarketSkill] = []
    private(set) var categories: [SkillCategory] = []
    /// Marketplace ids being installed.
    private(set) var busy: Set<String> = []

    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("skills.json")
    }()

    private struct Catalog: Decodable {
        struct Builtin: Decodable { let id, name, description, prompt: String }
        let builtin: [Builtin]
        let categories: [SkillCategory]
        let market: [MarketSkill]
    }

    init() {
        if let url = Bundle.main.url(forResource: "skills-catalog", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let c = try? JSONDecoder().decode(Catalog.self, from: data) {
            builtins = c.builtin.map {
                InstalledSkill(id: $0.id, name: $0.name, description: $0.description, prompt: $0.prompt,
                               source: "built in", added: 0, builtin: true)
            }
            market = c.market
            categories = c.categories
        }
        if DemoMode.isOn {
            installed = Self.demo(market)
        } else if let data = try? Data(contentsOf: fileURL),
                  let saved = try? JSONDecoder().decode([InstalledSkill].self, from: data) {
            installed = saved
        }
    }

    var all: [InstalledSkill] { builtins + installed }

    func get(_ id: String) -> InstalledSkill? {
        guard !id.isEmpty else { return nil }
        return all.first { $0.id == id }
    }

    /// The installed copy of a marketplace skill, if any.
    func installedCopy(of m: MarketSkill) -> InstalledSkill? {
        let src = m.url ?? "market:" + m.id
        return installed.first { $0.source == src }
    }

    /// What goes into the system prompt (js/skills.js promptFor).
    static func prompt(for s: InstalledSkill) -> String {
        "The user turned on the skill \"\(s.name)\". While it is on, follow its instructions:\n\n" + s.prompt
    }

    // MARK: - Installing

    struct Draft {
        var name: String
        var description: String
        var prompt: String
        var source: String
    }

    func install(_ m: MarketSkill) async throws -> InstalledSkill {
        guard !busy.contains(m.id) else { throw SkillError("Already installing.") }
        busy.insert(m.id)
        defer { busy.remove(m.id) }
        if let url = m.url {
            var d = try await Self.draft(fromLink: url)
            d.source = url
            return try add(d)
        }
        return try add(Draft(name: m.label, description: m.desc, prompt: m.prompt ?? "", source: "market:" + m.id))
    }

    /// Saves a draft (js/skills.js add): installing the same link again
    /// updates it.
    @discardableResult
    func add(_ d: Draft) throws -> InstalledSkill {
        let name = String(d.name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        let prompt = d.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { throw SkillError(String(localized: "Give the skill a name.")) }
        guard !prompt.isEmpty else { throw SkillError(String(localized: "The skill has no instructions.")) }
        guard prompt.count <= Self.maxPrompt else {
            throw SkillError(String(localized: "The instructions are \(prompt.count) characters; the limit is \(Self.maxPrompt). Trim them or split them into two skills."))
        }
        let source = String(d.source.prefix(300))
        let updatable = source.hasPrefix("https:") || source.hasPrefix("market:")
        let same: InstalledSkill? = updatable ? installed.first(where: { $0.source == source }) : nil
        let id: String
        if let same {
            id = same.id
        } else {
            guard installed.count < Self.maxSkills else { throw SkillError(String(localized: "You can install up to \(Self.maxSkills) skills.")) }
            let base = Self.slug(name)
            var candidate = base
            var n = 2
            while all.contains(where: { $0.id == candidate }) { candidate = base + "-\(n)"; n += 1 }
            id = candidate
        }
        let skill = InstalledSkill(id: id, name: name,
                                   description: String(d.description.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200)),
                                   prompt: prompt, source: source,
                                   added: same?.added ?? Date().timeIntervalSince1970 * 1000)
        if same != nil {
            installed = installed.map { $0.id == id ? skill : $0 }
        } else {
            installed.append(skill)
        }
        save()
        return skill
    }

    func remove(_ id: String) {
        installed.removeAll { $0.id == id }
        save()
    }

    private func save() {
        guard !DemoMode.isOn else { return }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(installed) { try? data.write(to: fileURL, options: .atomic) }
    }

    // MARK: - Reading a SKILL.md

    static func slug(_ s: String) -> String {
        let lower = s.lowercased()
        var out = ""
        var dash = false
        for ch in lower {
            if ch.isASCII && (ch.isLetter || ch.isNumber) { out.append(ch); dash = false }
            else if !dash && !out.isEmpty { out.append("-"); dash = true }
        }
        while out.hasSuffix("-") { out.removeLast() }
        let cut = String(out.prefix(40))
        return cut.isEmpty ? "skill" : cut
    }

    /// SKILL.md text → name, description and instructions (js/skills.js parse).
    static func parse(_ raw: String, fallbackName: String = "") -> Draft {
        var text = raw.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        var meta: [String: String] = [:]
        var body = text
        if let r = text.range(of: #"^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)"#, options: .regularExpression) {
            let block = String(text[r])
            body = String(text[r.upperBound...])
            var lines = block.components(separatedBy: "\n")
            lines.removeFirst()
            while let last = lines.last, last.trimmingCharacters(in: .whitespaces).isEmpty || last.hasPrefix("---") { lines.removeLast() }
            var i = 0
            while i < lines.count {
                let line = lines[i]
                guard let colon = line.firstIndex(of: ":"),
                      line[..<colon].range(of: #"^[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil else { i += 1; continue }
                let key = line[..<colon].lowercased()
                var val = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                if val.range(of: #"^[|>][+-]?$"#, options: .regularExpression) != nil {
                    var parts: [String] = []
                    while i + 1 < lines.count, lines[i + 1].isEmpty || lines[i + 1].first?.isWhitespace == true {
                        i += 1
                        parts.append(lines[i].trimmingCharacters(in: .whitespaces))
                    }
                    val = parts.joined(separator: val.hasPrefix(">") ? " " : "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                } else if val.count > 1, (val.hasPrefix("\"") && val.hasSuffix("\"")) || (val.hasPrefix("'") && val.hasSuffix("'")) {
                    val = String(val.dropFirst().dropLast())
                } else {
                    while i + 1 < lines.count, lines[i + 1].first?.isWhitespace == true,
                          !lines[i + 1].trimmingCharacters(in: .whitespaces).isEmpty {
                        i += 1
                        val += " " + lines[i].trimmingCharacters(in: .whitespaces)
                    }
                }
                meta[key] = val
                i += 1
            }
        }
        body = body.trimmingCharacters(in: .whitespacesAndNewlines)
        var name = meta["name"] ?? ""
        if name.isEmpty {
            if let h = body.components(separatedBy: "\n").first(where: { $0.hasPrefix("# ") }) {
                name = h.dropFirst(2).trimmingCharacters(in: .whitespaces)
            } else {
                name = fallbackName
            }
        }
        var desc = meta["description"] ?? ""
        if desc.isEmpty {
            let paras = body.components(separatedBy: "\n\n").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            if let p = paras.first(where: { !$0.isEmpty && !$0.hasPrefix("#") }) {
                desc = p.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            }
        }
        return Draft(name: String(name.prefix(60)), description: String(desc.prefix(200)), prompt: body, source: "")
    }

    /// The address that really serves the SKILL.md (js/skills.js resolveUrl):
    /// GitHub repo, folder and file links become raw.githubusercontent.com.
    static func resolve(_ raw: String) throws -> URL {
        guard let u = URL(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)), let host = u.host?.lowercased() else {
            throw SkillError(String(localized: "That isn't a valid link."))
        }
        guard u.scheme?.lowercased() == "https" else { throw SkillError(String(localized: "The link must start with https://.")) }
        if host == "github.com" || host == "www.github.com" {
            let p = u.path.split(separator: "/").map(String.init)
            let bad = SkillError(String(localized: "Paste a link to a repository, folder or SKILL.md on GitHub."))
            guard p.count >= 2 else { throw bad }
            let owner = p[0]
            let repo = p[1].hasSuffix(".git") ? String(p[1].dropLast(4)) : p[1]
            var ref = "HEAD"
            var rest: [String] = []
            if ["blob", "tree", "raw"].contains(p.count > 2 ? p[2] : ""), p.count >= 4 {
                ref = p[3]
                rest = Array(p.dropFirst(4))
            } else if p.count > 2 {
                throw bad
            }
            if rest.last.map({ $0.range(of: #"\.(md|markdown|txt)$"#, options: [.regularExpression, .caseInsensitive]) == nil }) ?? true {
                rest.append("SKILL.md")
            }
            let enc = rest.map { $0.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? $0 }
            guard let out = URL(string: "https://raw.githubusercontent.com/\(owner)/\(repo)/\(ref)/" + enc.joined(separator: "/")) else { throw bad }
            return out
        }
        return u
    }

    static func draft(fromLink raw: String) async throws -> Draft {
        let url = try resolve(raw)
        var req = URLRequest(url: url)
        req.timeoutInterval = 30
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch {
            throw SkillError(String(localized: "Couldn't download that. Try a GitHub link, or save the file and choose it instead."))
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { throw SkillError(String(localized: "No SKILL.md found at that link.")) }
        guard (200..<300).contains(status) else { throw SkillError(String(localized: "The server answered \(status).")) }
        guard data.count <= maxFetch else { throw SkillError(String(localized: "That file is too large to be a skill.")) }
        let text = String(decoding: data, as: UTF8.self)
        if text.range(of: #"^\s*<(!doctype|html)"#, options: [.regularExpression, .caseInsensitive]) != nil {
            throw SkillError(String(localized: "That link is a web page, not a SKILL.md. Use the file's raw link or a GitHub link."))
        }
        let seg = url.path.split(separator: "/").map(String.init)
        var folder = ""
        if seg.count > 1, seg.last?.lowercased() == "skill.md" { folder = seg[seg.count - 2] }
        else if let last = seg.last { folder = (last as NSString).deletingPathExtension }
        if folder == "HEAD", seg.count > 1 { folder = seg[1] }
        var d = parse(text, fallbackName: folder)
        d.source = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return d
    }

    /// A SKILL.md, .md or .txt chosen in Files.
    static func draft(fromFile url: URL) throws -> Draft {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf: url)
        if data.starts(with: [0x50, 0x4B]) {
            throw SkillError(String(localized: "Zip packages can't be opened on iPhone yet. Unzip it in Files and choose the SKILL.md inside."))
        }
        guard data.count <= maxFetch else { throw SkillError(String(localized: "That file is too large to be a skill.")) }
        let base = url.deletingPathExtension().lastPathComponent
        let fallback = base.lowercased() == "skill" ? url.deletingLastPathComponent().lastPathComponent : base
        var d = parse(String(decoding: data, as: UTF8.self), fallbackName: fallback)
        d.source = "file: " + url.lastPathComponent
        return d
    }

    private static func demo(_ market: [MarketSkill]) -> [InstalledSkill] {
        var out: [InstalledSkill] = []
        if let m = market.first(where: { $0.id == "frontend-design" }), let u = m.url {
            out.append(InstalledSkill(id: "frontend-design", name: "frontend-design",
                                      description: "Create distinctive, production-grade frontend interfaces with high design quality.",
                                      prompt: "(demo)", source: u, added: 0))
        }
        if let m = market.first(where: { $0.id == "code-review" }) {
            out.append(InstalledSkill(id: "code-reviewer", name: m.label, description: m.desc,
                                      prompt: m.prompt ?? "", source: "market:" + m.id, added: 0))
        }
        return out
    }
}

struct SkillError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
