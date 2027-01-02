// Copied from ios/Lumina/Core/LuminaAPI.swift for Lumina Bot.
// Keep the two in step when one changes.

import Foundation

enum StreamEvent {
    case text(String)
    case reasoning(String)
    /// Server progress, e.g. "searching_web", "search_done", "upstream_error".
    case status(String)
    /// The same server progress with everything it said, for the activity
    /// rows (what was searched and found, which connector was used).
    case activity(String, [String: Any])
    /// A piece of a function call (only when `tools` were sent): the first
    /// piece for an index has its id and name, the rest add to `arguments`.
    case toolCall(index: Int, id: String?, name: String?, arguments: String)
}

/// Talks to the Lumina backend: the same /api/chat, /api/usage and
/// /api/tasks endpoints the website uses (OpenAI-compatible SSE).
enum LuminaAPI {

    static func usage(token: String) async throws -> UsageInfo {
        let data = try await request("GET", "api/usage", token: token)
        return try JSONDecoder().decode(UsageInfo.self, from: data)
    }

    /// A JSON call to the backend; throws APIError with the server's message.
    @discardableResult
    static func request(_ method: String, _ path: String, query: [String: String] = [:],
                        body: [String: Any]? = nil, token: String?, timeout: TimeInterval = 60) async throws -> Data {
        var comps = URLComponents(url: LuminaConfig.backendURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { comps.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var req = URLRequest(url: comps.url!)
        req.httpMethod = method
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.timeoutInterval = timeout
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body { req.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let data: Data, response: URLResponse
        do { (data, response) = try await URLSession.shared.data(for: req) }
        catch { ErrorReporter.requestFailed(path, error: error); throw error }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let err = APIError.from(status: status, data: data)
            ErrorReporter.requestFailed(path, error: err)
            throw err
        }
        return data
    }

    static func json(_ data: Data) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    /// A long chat goes packed: the website takes 4.5 MB at most, and text
    /// packs to a fraction (server/shared.js readBody).
    static let packedHeader = "X-Lumina-Packed"
    static func pack(_ body: Data) -> (data: Data, isPacked: Bool) {
        guard body.count > 1_000_000, let small = try? (body as NSData).compressed(using: .zlib) as Data else { return (body, false) }
        return (small, true)
    }

    /// POST /api/chat, streamed. `messages` already holds the system prompt.
    static func streamChat(messages: [[String: Any]], model: String, effort: Effort,
                           webSearch: Bool = false, deepThink: Bool = false, connectors: Bool = false, plain: Bool = false,
                           memory: ChatMemory = .off,
                           search: WebSearchOptions? = nil,
                           tools: [[String: Any]]? = nil, chatTools: Bool = false,
                           maxTokens: Int = LuminaConfig.maxTokens,
                           reply: ReplyTicket? = nil, jobs: Any? = nil,
                           token: String) -> AsyncThrowingStream<StreamEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    var req = URLRequest(url: LuminaConfig.backendURL.appendingPathComponent("api/chat"))
                    req.httpMethod = "POST"
                    // NVIDIA free-tier queues can hold a request for a minute or more.
                    req.timeoutInterval = 180
                    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                    req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                    var body: [String: Any] = [
                        "model": model,
                        "messages": messages,
                        "stream": true,
                        "temperature": 0.7,
                        "max_tokens": maxTokens,
                        "reasoning_effort": effort.rawValue
                    ]
                    if webSearch { body["web_search"] = true }
                    // Only the words asked for: no search, no pages, steadier.
                    if plain { body["web_search"] = false; body["read_pages"] = false; body["temperature"] = 0.2 }
                    // Lumina Bot only: what to search for, and short answers
                    // ("chat") or spoken ones with no links ("voice").
                    if webSearch, let search {
                        if let q = search.query, !q.isEmpty { body["search_query"] = String(q.prefix(300)) }
                        body["search_style"] = search.style
                    }
                    if deepThink { body["deep_think"] = true }
                    if connectors { body["connectors"] = true }
                    // Memory across chats (MemoryStore): the server adds the
                    // saved facts unless the account turned memory off.
                    if tools == nil || chatTools, let m = memory.bodyValue { body["memory"] = m }
                    // Lumina Code on your VM (RunnerClient): the tools go to the
                    // model as function calling, like the desktop agent.
                    // `chatTools`: an ordinary chat that also has tools this app
                    // runs itself (ChatAgent), so persona and memory stay on.
                    if let tools, !tools.isEmpty { body[chatTools ? "chat_tools" : "agent"] = true; body["tools"] = tools }
                    // This app draws questions and a checklist (Jobs.swift); the
                    // server decides if it's time for one (server/jobs.js).
                    if let jobs { body["jobs"] = jobs }
                    // The server owns this reply (ServerReplies).
                    if let reply { body["reply"] = reply.body }
                    let packed = pack(try JSONSerialization.data(withJSONObject: body))
                    req.httpBody = packed.data
                    if packed.isPacked { req.setValue("1", forHTTPHeaderField: packedHeader) }

                    let (bytes, response) = try await URLSession.shared.bytes(for: req)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    if reply != nil {
                        let owned = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "X-Lumina-Reply") != nil
                        if owned { continuation.yield(.status("reply_owned")) }
                        else if status == 200 { continuation.yield(.status("reply_plain")) }
                    }
                    guard (200..<300).contains(status) else {
                        var data = Data()
                        for try await byte in bytes {
                            data.append(byte)
                            if data.count > 64_000 { break }
                        }
                        throw APIError.from(status: status, data: data)
                    }

                    var gotText = false
                    for try await line in bytes.lines {
                        guard line.hasPrefix("data:") else { continue }
                        let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                        if payload == "[DONE]", reply != nil { continuation.yield(.status("reply_end")) }
                        if payload.isEmpty || payload == "[DONE]" { continue }
                        guard let data = payload.data(using: .utf8),
                              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { continue }

                        if let s = json["lumina_status"] as? String {
                            if s == "upstream_error" { ErrorReporter.upstreamError(model: model) }
                            continuation.yield(.status(s))
                            continuation.yield(.activity(s, json))
                        }
                        if let err = json["error"] as? [String: Any], let msg = err["message"] as? String, !gotText {
                            throw APIError(status: 0, message: msg, code: err["code"] as? String, plan: err["plan"] as? String)
                        }
                        if let choices = json["choices"] as? [[String: Any]],
                           choices.first?["finish_reason"] as? String == "stop" { continuation.yield(.status("said_stop")) }
                        // Out of room: what it was writing isn't finished.
                        if let choices = json["choices"] as? [[String: Any]],
                           choices.first?["finish_reason"] as? String == "length" { continuation.yield(.status("length")) }
                        if let choices = json["choices"] as? [[String: Any]],
                           let delta = choices.first?["delta"] as? [String: Any] {
                            if let r = delta["reasoning_content"] as? String, !r.isEmpty {
                                continuation.yield(.reasoning(r))
                            }
                            if let c = delta["content"] as? String, !c.isEmpty {
                                gotText = true
                                continuation.yield(.text(c))
                            }
                            if let calls = delta["tool_calls"] as? [[String: Any]] {
                                gotText = true
                                for (k, c) in calls.enumerated() {
                                    let fn = c["function"] as? [String: Any]
                                    var args = (fn?["arguments"] as? String) ?? ""
                                    if let obj = fn?["arguments"] as? [String: Any],
                                       let d = try? JSONSerialization.data(withJSONObject: obj) {
                                        args = String(decoding: d, as: UTF8.self)
                                    }
                                    continuation.yield(.toolCall(index: (c["index"] as? Int) ?? k,
                                                                 id: c["id"] as? String,
                                                                 name: fn?["name"] as? String,
                                                                 arguments: args))
                                }
                            }
                        }
                    }
                    continuation.finish()
                } catch {
                    if !Task.isCancelled { ErrorReporter.requestFailed("chat \(model)", error: error) }
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

/// How Lumina Bot wants a web search run (the server's search_query and
/// search_style). The main app doesn't send these.
struct WebSearchOptions {
    var query: String? = nil
    /// "chat" or "voice".
    var style: String = "chat"
}

/// One streamed reply, shared by Chat, Lumina Code and Lumina Bot:
/// collects text and reasoning, times the thinking, and reports
/// progress at most ~20 times a second.
struct ReplyResult {
    var text = ""
    var reasoning = ""
    var thinkMs: Int? = nil
    var upstreamError = false
    /// The server saved something new to memory from this message.
    var memoryUpdated = false
    var error: Error? = nil
    var cancelled = false
    /// Replies the server owns (ServerReplies): the text is the server's
    /// copy; it was cut short; or there was no connection to send it.
    var fromServer = false
    var cut = false
    var waiting = false
    /// Lumina Bot only: the model said it was done, rather than running out
    /// of room, so a file with no end marker is still whole.
    var saidStop = false
}

enum ReplyRunner {
    #if DEBUG
    /// The thinking level each made-up reply was asked with.
    @MainActor static var asked: [Effort] = []
    @MainActor static var scripted: (([[String: Any]], _ connectors: Bool, _ search: Bool, _ memory: ChatMemory) async -> ReplyResult)? = nil
    #endif

    @MainActor
    static func run(messages: [[String: Any]], model: String, effort: Effort,
                    webSearch: Bool = false, deepThink: Bool = false, connectors: Bool = false, plain: Bool = false,
                    memory: ChatMemory = .off, search: WebSearchOptions? = nil, maxTokens: Int = LuminaConfig.maxTokens,
                    reply: ReplyTicket? = nil, jobs: Any? = nil, auth: AuthService,
                    onStatus: @escaping (String) -> Void = { _ in },
                    onActivity: @escaping (String, [String: Any]) -> Void = { _, _ in },
                    onProgress: @escaping (ReplyResult) -> Void) async -> ReplyResult {
        #if DEBUG
        // Screenshot mode: made-up replies for the between-tasks checks, so the
        // app's own code runs without the network.
        if let scripted { asked.append(effort); return await scripted(messages, connectors, webSearch, memory) }
        #endif
        var r = ReplyResult()
        var thinkStart: Date? = nil
        var lastFlush = Date.distantPast
        do {
            let token = try await auth.validAccessToken()
            let stream = LuminaAPI.streamChat(messages: messages, model: model, effort: effort,
                                              webSearch: webSearch, deepThink: deepThink, connectors: connectors, plain: plain,
                                              memory: memory, search: search, maxTokens: maxTokens, reply: reply, jobs: jobs, token: token)
            for try await event in stream {
                switch event {
                case .text(let t):
                    if r.text.isEmpty, let s = thinkStart { r.thinkMs = Int(Date().timeIntervalSince(s) * 1000) }
                    r.text += t
                case .reasoning(let t):
                    if r.reasoning.isEmpty { thinkStart = Date() }
                    r.reasoning += t
                case .status(let s):
                    if s == "upstream_error" { r.upstreamError = true }
                    if s == "memory_updated" { r.memoryUpdated = true }
                    if s == "length" { r.cut = true }
                    if s == "said_stop" { r.saidStop = true }
                    onStatus(s)
                case .activity(let s, let info):
                    onActivity(s, info)
                case .toolCall:
                    break   // only sent with tools; RunnerAgent handles those
                }
                if Date().timeIntervalSince(lastFlush) > 0.05 {
                    lastFlush = Date()
                    onProgress(r)
                }
            }
        } catch is CancellationError {
            r.cancelled = true
        } catch let e as URLError where e.code == .cancelled {
            r.cancelled = true
        } catch {
            if Task.isCancelled { r.cancelled = true } else { r.error = error }
        }
        if Task.isCancelled { r.cancelled = true }
        if !r.reasoning.isEmpty, r.thinkMs == nil, let s = thinkStart {
            r.thinkMs = Int(Date().timeIntervalSince(s) * 1000)
        }
        return r
    }
}
