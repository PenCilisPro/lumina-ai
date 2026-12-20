import Foundation
import Observation

/// One service from the connector catalog (server/connectors.js CATALOG,
/// plus GitHub and Google). The list itself is in ConnectorCatalog.swift.
struct ConnectorInfo: Identifiable, Hashable {
    let id: String
    /// "github" | "google" | "mcp"
    let kind: String
    let label: String
    let summary: String
    /// The MCP server's address (empty for GitHub and Google).
    let url: String
    let color: String
    /// A logo in Assets.xcassets/Connectors; otherwise a coloured letter.
    let hasLogo: Bool
    /// The service doesn't let apps register themselves, so the user makes an
    /// app in its developer console first. That's done on the website.
    var needsApp = false
}

/// A server from the official MCP Registry that Lumina can connect to
/// (GET /api/connectors?registry=…; the server keeps only remote ones that
/// need no key up front).
struct RegistryServer: Decodable, Identifiable, Hashable {
    let name: String
    let label: String
    let desc: String
    let url: String
    let website: String
    let icon: String
    var id: String { url }
}

/// A connector on the user's account, as GET /api/connectors lists it.
struct ConnectedRow: Decodable, Identifiable, Hashable {
    let id: String
    let kind: String
    let label: String
    let account: String?
    let url: String?
}

/// The user's connectors. They live on the Lumina server and are shared
/// with the website and the main app: connecting one here connects it
/// everywhere. Sign-ins open in Safari and come back to the server's
/// callback page; the list reloads when the sign-in sheet closes.
@MainActor
@Observable
final class ConnectorStore {
    var loaded = false
    /// false when the server has no connector keys (GET says enabled: false).
    var serverReady = true
    var rows: [ConnectedRow] = []
    /// The id of the connector or row being changed.
    var busy: String? = nil
    var error: String? = nil
    /// A sign-in page to show in Safari.
    var signInURL: URL? = nil
    /// Whether the server has its own GitHub App and Google client. Without
    /// them, GitHub and Google are set up on the website (paste a token or
    /// your own app), which the phone can't do.
    var githubReady = false
    var googleReady = false

    /// Connectors that need something made on the website first.
    func needsSetup(_ info: ConnectorInfo) -> Bool {
        switch info.kind {
        case "github": return !githubReady
        case "google": return !googleReady
        default: return info.needsApp
        }
    }

    /// Settings → Connectors on the website, where those are set up.
    static let setupURL = URL(string: LuminaConfig.backendURL.absoluteString + "/settings.html#sec-connectors")!

    func row(for info: ConnectorInfo) -> ConnectedRow? {
        if info.kind == "mcp" { return rows.first { $0.kind == "mcp" && $0.url == info.url } }
        return rows.first { $0.kind == info.kind }
    }

    var connected: [ConnectorInfo] { ConnectorInfo.catalog.filter { row(for: $0) != nil } }
    var available: [ConnectorInfo] { ConnectorInfo.catalog.filter { row(for: $0) == nil } }

    /// MCP servers added by address on the website, which aren't in the catalog.
    var custom: [ConnectedRow] {
        rows.filter { r in r.kind == "mcp" && !ConnectorInfo.catalog.contains { $0.url == r.url } }
    }

    var count: Int { connected.count + custom.count }

    func load(auth: AuthService) async {
        if DemoMode.isOn {
            if !loaded { rows = Self.demoRows }
            loaded = true
            return
        }
        do {
            let token = try await auth.validAccessToken()
            let j = LuminaAPI.json(try await LuminaAPI.request("GET", "api/connectors", token: token))
            serverReady = j["enabled"] as? Bool ?? false
            githubReady = (j["github"] as? String) == "oauth"
            googleReady = j["google"] as? Bool ?? false
            let raw = try JSONSerialization.data(withJSONObject: j["connectors"] ?? [Any]())
            rows = (try? JSONDecoder().decode([ConnectedRow].self, from: raw)) ?? []
            error = nil
        } catch {
            self.error = APIError.describe(error)
        }
        loaded = true
    }

    func connect(_ info: ConnectorInfo, auth: AuthService) async {
        var body: [String: Any] = ["kind": info.kind]
        if info.kind == "mcp" {
            body["url"] = info.url
            body["label"] = info.label
        }
        await connect(body: body, busyID: info.id, auth: auth)
    }

    /// Any MCP server by its address: one from the registry, or one typed in.
    /// The server checks the address and finds its sign-in page itself.
    func connect(url: String, label: String, auth: AuthService) async {
        var body: [String: Any] = ["kind": "mcp", "url": url.trimmingCharacters(in: .whitespacesAndNewlines)]
        let l = label.trimmingCharacters(in: .whitespacesAndNewlines)
        if !l.isEmpty { body["label"] = String(l.prefix(60)) }
        await connect(body: body, busyID: url, auth: auth)
    }

    func isConnected(url: String) -> Bool { rows.contains { $0.kind == "mcp" && $0.url == url } }

    /// Searches the MCP Registry. -> the servers and the cursor for more.
    func searchRegistry(_ query: String, cursor: String? = nil, auth: AuthService) async throws -> ([RegistryServer], String?) {
        if DemoMode.isOn { return (Self.demoRegistry, nil) }
        let token = try await auth.validAccessToken()
        var q = ["registry": query]
        if let cursor { q["cursor"] = cursor }
        let data = try await LuminaAPI.request("GET", "api/connectors", query: q, token: token, timeout: 20)
        struct Page: Decodable { let servers: [RegistryServer]; let next: String? }
        let page = try JSONDecoder().decode(Page.self, from: data)
        return (page.servers, page.next)
    }

    private func connect(body: [String: Any], busyID: String, auth: AuthService) async {
        guard !DemoMode.isOn else { return }
        busy = busyID
        defer { busy = nil }
        do {
            let token = try await auth.validAccessToken()
            let j = LuminaAPI.json(try await LuminaAPI.request("POST", "api/connectors", body: body, token: token))
            if let s = j["url"] as? String, let u = URL(string: s), u.scheme == "https" {
                signInURL = u
            } else {
                await load(auth: auth)
            }
            error = nil
        } catch {
            self.error = APIError.describe(error)
        }
    }

    func disconnect(_ row: ConnectedRow, auth: AuthService) async {
        if DemoMode.isOn {
            rows.removeAll { $0.id == row.id }
            return
        }
        busy = row.id
        defer { busy = nil }
        do {
            let token = try await auth.validAccessToken()
            try await LuminaAPI.request("DELETE", "api/connectors", query: ["id": row.id], token: token)
            rows.removeAll { $0.id == row.id }
            error = nil
        } catch {
            self.error = APIError.describe(error)
        }
    }

    private static let demoRegistry: [RegistryServer] = [
        RegistryServer(name: "com.example/meeting-polls", label: "Meeting Polls", desc: "Create meeting polls, compare time zones and share voting links.",
                       url: "https://polls.example.com/mcp", website: "", icon: ""),
        RegistryServer(name: "com.example/recipes", label: "Recipe Finder", desc: "Search recipes by ingredient, diet and cooking time.",
                       url: "https://recipes.example.com/mcp", website: "", icon: ""),
        RegistryServer(name: "com.example/weather", label: "Weather", desc: "Forecasts and alerts for any city.",
                       url: "https://weather.example.com/mcp", website: "", icon: "")
    ]

    private static let demoRows: [ConnectedRow] = [
        ConnectedRow(id: "d1", kind: "google", label: "Google", account: "alex@example.com", url: nil),
        ConnectedRow(id: "d2", kind: "github", label: "GitHub", account: "alex-dev", url: nil),
        ConnectedRow(id: "d3", kind: "mcp", label: "Notion", account: "14 tools", url: "https://mcp.notion.com/mcp"),
        ConnectedRow(id: "d4", kind: "mcp", label: "Linear", account: "22 tools", url: "https://mcp.linear.app/mcp")
    ]
}
