import Foundation

// Lumina Code on the user's own VM (runner/ in the repo, runner/SETUP.md).
// Mirrors js/runner.js and the web agent loop in js/agent.js. Everything
// here is off while LuminaConfig.runnerURL is nil.

struct RunnerInfo: Decodable {
    let cwd: String
    let network: String?
    let limits: Limits?
    /// Runner 1.1+: the VM has its own screen (a desktop with Chromium).
    let screen: Bool?

    struct Limits: Decodable {
        let cpus: String?
        let memory: String?
        let disk: String?
        let maxTimeoutSec: Int?
    }
}

/// What a call would do, from the runner (/v1/describe).
struct RunnerDescription {
    /// "read", "edit", "exec", "net-read" or "unknown" (desktop's risk names).
    let risk: String
    let title: String
    let detail: String
    let preview: String

    /// Reads run without asking, as on desktop.
    var needsApproval: Bool { !(risk == "read" || risk == "net-read") }
}

struct RunnerResult {
    let ok: Bool
    let output: String
    let summary: String
    /// A screenshot of the VM's screen (data: URL), from the computer tool.
    var image: String? = nil
}

/// A link to the live view of the VM's screen (runner/public/desktop.html).
struct RunnerScreen {
    let url: URL
    let width: Int
    let height: Int
}

/// The runner answered 409: the user has control of the VM's screen.
struct RunnerControlHeld: Error {}

enum RunnerClient {
    static var baseURL: URL? { LuminaConfig.runnerURL }
    static var isConfigured: Bool { baseURL != nil }

    static func info(token: String) async throws -> RunnerInfo {
        let data = try await call("GET", "v1/info", body: nil, token: token, timeout: 30)
        return try JSONDecoder().decode(RunnerInfo.self, from: data)
    }

    static func describe(name: String, args: [String: Any], token: String) async throws -> RunnerDescription {
        let data = try await call("POST", "v1/describe", body: ["call": ["name": name, "args": args] as [String: Any]], token: token, timeout: 30)
        let j = json(data)
        return RunnerDescription(risk: j["risk"] as? String ?? "unknown",
                                 title: plain(j["title"] as? String ?? ""),
                                 detail: j["detail"] as? String ?? "",
                                 preview: j["preview"] as? String ?? "")
    }

    /// Never throws: a failure comes back as a result the model can read.
    /// Cancelling the Swift task stops the command on the VM.
    /// While the user has control of the VM's screen, the call waits until
    /// they hand it back; `onControl` hears when that starts and ends.
    static func run(id: String, name: String, args: [String: Any], token: String, maxSeconds: Int = 300,
                    onControl: ((Bool) -> Void)? = nil) async -> RunnerResult {
        do {
            let wait = TimeInterval(name == "bash" ? maxSeconds + 30 : 90)
            let body: [String: Any] = ["id": id, "call": ["name": name, "args": args] as [String: Any]]
            var data = Data()
            while true {
                do {
                    data = try await withTaskCancellationHandler {
                        try await RunnerClient.call("POST", "v1/run", body: body, token: token, timeout: wait)
                    } onCancel: {
                        Task { await RunnerClient.cancel(id: id, token: token) }
                    }
                    break
                } catch is RunnerControlHeld {
                    onControl?(true)
                    repeat {
                        try await Task.sleep(nanoseconds: 2_000_000_000)
                    } while (try? await controlHeld(token: token)) ?? true
                    onControl?(false)
                }
            }
            let j = json(data)
            let ok = j["ok"] as? Bool ?? false
            let out = j["output"] as? String ?? ""
            let image = (j["image"] as? String).flatMap { $0.hasPrefix("data:image/") ? $0 : nil }
            return RunnerResult(ok: ok, output: out, summary: j["summary"] as? String ?? (ok ? "Done" : firstLine(out)), image: image)
        } catch {
            if Task.isCancelled { return RunnerResult(ok: false, output: "Stopped by the user.", summary: "Stopped") }
            let msg = "Error: " + APIError.describe(error)
            return RunnerResult(ok: false, output: msg, summary: msg)
        }
    }

    static func cancel(id: String, token: String) async {
        _ = try? await call("POST", "v1/cancel", body: ["id": id], token: token, timeout: 15)
    }

    /// A viewer link for the VM's screen; starts the desktop if it isn't up.
    static func desktop(token: String) async throws -> RunnerScreen {
        let j = json(try await call("POST", "v1/desktop", body: [:], token: token, timeout: 60))
        guard let s = j["url"] as? String, let url = URL(string: s), url.scheme == "https" || url.host == "localhost" else {
            throw APIError.message("Lumina's computer didn't send its screen.")
        }
        return RunnerScreen(url: url, width: j["width"] as? Int ?? 1280, height: j["height"] as? Int ?? 800)
    }

    /// Whether the user has control of the VM's screen (Lumina waits).
    static func controlHeld(token: String) async throws -> Bool {
        json(try await call("GET", "v1/control", body: nil, token: token, timeout: 10))["held"] as? Bool ?? false
    }

    static func reset(token: String) async throws {
        try await call("POST", "v1/reset", body: [:], token: token, timeout: 60)
    }

    @discardableResult
    private static func call(_ method: String, _ path: String, body: [String: Any]?, token: String,
                             timeout: TimeInterval) async throws -> Data {
        guard let base = baseURL else { throw APIError.message("Lumina's computer isn't set up yet.") }
        var req = URLRequest(url: base.appendingPathComponent(path))
        req.httpMethod = method
        req.timeoutInterval = timeout
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch let e as URLError where e.code == .timedOut {
            throw APIError.message("Lumina's computer didn't answer in time.")
        } catch let e as URLError where e.code != .cancelled {
            throw APIError.message("Couldn't reach Lumina's computer. Is it on?")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            if status == 409, json(data)["control"] as? Bool == true { throw RunnerControlHeld() }
            throw APIError(status: status, message: (json(data)["error"] as? String).map(plain) ?? "Lumina's computer answered \(status).", code: nil)
        }
        return data
    }

    /// The runner's own messages say "your VM"; people see "Lumina's computer".
    /// Done here so it also works with runners that haven't been updated.
    static func plain(_ text: String) -> String {
        var t = text.replacingOccurrences(of: #"\b(your|the|this) VM's\b"#, with: "Lumina's", options: [.regularExpression, .caseInsensitive])
        t = t.replacingOccurrences(of: #"\b(your|the|this) VM\b"#, with: "Lumina's computer", options: [.regularExpression, .caseInsensitive])
        return t.replacingOccurrences(of: #" \(bash\)$"#, with: "", options: .regularExpression)
    }

    private static func json(_ data: Data) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    private static func firstLine(_ s: String) -> String {
        let line = s.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? ""
        return String(line.prefix(200))
    }

    // MARK: - What the model gets

    static let toolNames = ["read_file", "write_file", "edit_file", "list_dir", "glob", "grep", "bash", "web_fetch", "computer"]

    /// OpenAI-style function definitions (the same as js/agent.js, minus
    /// GitHub and Google, which the VM doesn't have).
    static var toolSchemas: [[String: Any]] {
        func fn(_ name: String, _ desc: String, _ props: [String: Any], _ req: [String]) -> [String: Any] {
            let params: [String: Any] = ["type": "object", "properties": props, "required": req]
            let f: [String: Any] = ["name": name, "description": desc, "parameters": params]
            return ["type": "function", "function": f]
        }
        func str(_ d: String) -> [String: Any] { ["type": "string", "description": d] }
        func num(_ d: String) -> [String: Any] { ["type": "integer", "description": d] }
        return [
            fn("read_file", "Read a text file. Output shows line numbers, which are not part of the file.",
               ["path": str("File path, relative to the working directory or absolute"), "offset": num("First line to read, from 1"), "limit": num("Most lines to read")], ["path"]),
            fn("write_file", "Create a file or fully replace its contents. Prefer edit_file for changes to existing files.",
               ["path": str("File path"), "content": str("The whole new file contents")], ["path", "content"]),
            fn("edit_file", "Replace exact text in a file. Read the file first; old_string must match exactly and be unique unless replace_all.",
               ["path": str("File path"), "old_string": str("Exact text to replace"), "new_string": str("Replacement text"),
                "replace_all": ["type": "boolean", "description": "Replace every occurrence"] as [String: Any]], ["path", "old_string", "new_string"]),
            fn("list_dir", "List a folder.", ["path": str("Folder path; default the working directory")], []),
            fn("glob", "Find files by pattern, e.g. **/*.ts.", ["pattern": str("Glob pattern"), "path": str("Folder to search in")], ["pattern"]),
            fn("grep", "Search file contents with a regular expression.",
               ["pattern": str("Regular expression"), "path": str("Folder or file"), "glob": str("Only files matching this glob"),
                "ignore_case": ["type": "boolean"] as [String: Any]], ["pattern"]),
            fn("bash", "Run a shell command on the VM (git, builds, tests, package managers). Never start servers or watchers that don't exit; never run interactive commands.",
               ["command": str("The command"), "timeout": num("Seconds, default 120"), "cwd": str("Folder to run in")], ["command"]),
            fn("web_fetch", "Fetch a web page or API as text.", ["url": str("https URL")], ["url"]),
            fn("computer", "Use the VM's screen, mouse and keyboard. Take a screenshot first and after actions. Prefer files, bash and web_fetch when they can do the job.",
               ["action": ["type": "string", "enum": ["screenshot", "click", "double_click", "right_click", "move", "scroll", "type", "key", "cursor_position"]] as [String: Any],
                "x": num("X in pixels of the latest screenshot"), "y": num("Y in pixels"), "text": str("Text to type"),
                "keys": str("Keys, e.g. ctrl+l, enter"), "direction": ["type": "string", "enum": ["up", "down"]] as [String: Any],
                "amount": num("Scroll amount")], ["action"])
        ]
    }

    /// The instructions for Lumina Code on the VM (js/agent.js remotePrompt).
    static func systemPrompt(_ info: RunnerInfo) -> String {
        let l = info.limits
        let maxT = l?.maxTimeoutSec ?? 300
        let disk = l?.disk.map { ", \($0) disk" } ?? ""
        return [
            "You are Lumina Code, with tools that act on the user's own Linux VM: a sandboxed container they set up for Lumina, not the iPhone they're typing on.",
            "When you talk to the user, call it \"Lumina's computer\". Never say VM, runner, container or sandbox to them.",
            "Environment: Linux · shell: bash · working directory: \(info.cwd) (the only folder you can use; files stay between sessions) · today: \(Date().formatted(date: .complete, time: .omitted)).",
            "Internet from the VM: \(info.network == "none" ? "off (no git clone, npm install or downloads; say so if a task needs them)" : "on"). Limits: \(l?.cpus ?? "?") CPU, \(l?.memory ?? "?") memory\(disk), commands stop after \(maxT) seconds.",
            "There is no GitHub or Google tool here. git works in bash with public repos.",
            info.screen == true
                ? "The VM has its own screen: a Linux desktop with Chromium open. Use the computer tool for things that need a real browser: take a screenshot first, then click and type at pixels in it. The user may be watching it live and can take control; while they do, your calls wait. Never enter passwords or payment details: ask the user to take control for those."
                : "This VM has no screen, so the computer tool won't work here.",
            "",
            "You act on the VM only by calling the tools you have been given (function calling). Saying you will do something does nothing: call the tool in the same reply. Their results come back to you; never guess or invent results. When the task is complete, reply with a short summary and no tool call.",
            "Work in \(info.cwd) with relative paths; make a folder per project. Read before you edit. After changing code, run the project's tests or build with bash when there is one. Be careful with anything destructive (rm -rf, git push --force): only when the user clearly asked.",
            "Some calls need the user's approval on their phone. If one is denied, stop and ask the user how to proceed.",
            "The user reads this on a phone: keep text between tool calls brief. Reply in the user's language."
        ].joined(separator: "\n")
    }
}

/// One tool call the agent is about to make.
struct RunnerCall {
    let id: String
    let name: String
    let args: [String: Any]
    let argsJSON: String

    /// "bash: npm test", "read_file: src/app.js"
    var label: String {
        if name == "computer" {
            let action: String = (args["action"] as? String) ?? "screenshot"
            var at: String = ""
            if let x = args["x"] as? Int, let y = args["y"] as? Int { at = " \(x),\(y)" }
            var typed: String = ""
            if let text = args["text"] as? String {
                typed = " “\(text.prefix(40))”"
            } else if let keys = args["keys"] as? String {
                typed = " \(keys)"
            }
            return "screen: \(action)\(at)\(typed)"
        }
        let key: String
        switch name {
        case "bash": key = "command"
        case "web_fetch": key = "url"
        case "glob", "grep": key = "pattern"
        default: key = "path"
        }
        let v: String = (args[key] as? String) ?? ""
        if v.isEmpty { return name }
        let shown: String = v.count > 80 ? String(v.prefix(80)) + "…" : v
        return "\(name): \(shown)"
    }
}

/// The tool loop: the model asks for tools, the user approves anything that
/// changes the VM, the runner does it, results go back to the model, until
/// it answers with no tool call (js/agent.js runTurn).
@MainActor
enum RunnerAgent {
    static let maxSteps = 30
    static let resultCap = 12_000

    /// `messages` already holds the system prompt. `approve` is asked for
    /// every call that isn't a read; `onActivity` gets one line per call.
    /// `onAsk` and `onPlan` (Lumina Code): it can ask you questions ("" comes
    /// back when you skip them, nil when you stop) and keep a checklist that
    /// goes on from `plan`.
    static func run(messages: [[String: Any]], model: String, effort: Effort, auth: AuthService,
                    approve: @escaping (RunnerCall, RunnerDescription) async -> Bool,
                    onActivity: @escaping (String) -> Void,
                    onScreen: @escaping () -> Void = {},
                    onControl: @escaping (Bool) -> Void = { _ in },
                    plan: [JobStep] = [],
                    onAsk: (([JobQuestion]) async -> String?)? = nil,
                    onPlan: (([JobStep]) -> Void)? = nil,
                    onProgress: @escaping (ReplyResult) -> Void) async -> ReplyResult {
        var wire = messages
        /// Where screenshots sit in `wire`; only the newest keeps its picture.
        var imageTurns: [Int] = []
        var shown = ReplyResult()
        var thinkStart: Date? = nil
        var maxSeconds = 300
        var list = JobList(plan)
        var answered = false, listed = false
        let tools = RunnerClient.toolSchemas + (onPlan == nil ? [] : JobTools.schemas(ask: onAsk != nil))
        do {
            let token = try await auth.validAccessToken()
            if let info = try? await RunnerClient.info(token: token) { maxSeconds = info.limits?.maxTimeoutSec ?? 300 }
            for _ in 0..<maxSteps {
                var stepText = ""
                var partial: [Int: (id: String, name: String, args: String)] = [:]
                let before = shown.text
                shown.cut = false
                let stepToken = try await auth.validAccessToken()
                let stream = LuminaAPI.streamChat(messages: wire, model: model, effort: effort,
                                                  tools: tools, token: stepToken)
                var lastFlush = Date.distantPast
                for try await event in stream {
                    switch event {
                    case .text(let t):
                        if shown.text.isEmpty, shown.thinkMs == nil, let s = thinkStart { shown.thinkMs = Int(Date().timeIntervalSince(s) * 1000) }
                        stepText += t
                        shown.text = before + visible(stepText)
                    case .reasoning(let t):
                        if shown.reasoning.isEmpty { thinkStart = Date() }
                        shown.reasoning += t
                    case .status(let s):
                        if s == "upstream_error" { shown.upstreamError = true }
                        if s == "length" { shown.cut = true }
                    case .activity:
                        break
                    case .toolCall(let index, let id, let name, let args):
                        var c = partial[index] ?? (id: "", name: "", args: "")
                        if let id, c.id.isEmpty { c.id = id }
                        if let name { c.name += name }
                        c.args += args
                        partial[index] = c
                    }
                    if Date().timeIntervalSince(lastFlush) > 0.05 { lastFlush = Date(); onProgress(shown) }
                }

                var calls: [RunnerCall] = partial.keys.sorted().compactMap { k in
                    let c = partial[k]!
                    guard !c.name.isEmpty else { return nil }
                    return makeCall(id: c.id.isEmpty ? "call_" + newID() : c.id, name: c.name, argsJSON: c.args)
                }
                // Some models write calls as text instead of function calls.
                if calls.isEmpty { calls = textCalls(stepText) }
                shown.text = before + visible(stepText)
                if !shown.text.isEmpty && !shown.text.hasSuffix("\n\n") && !calls.isEmpty { shown.text += "\n\n" }
                onProgress(shown)
                if calls.isEmpty { answered = !shown.cut && !visible(stepText).isEmpty; break }

                let wireCalls: [[String: Any]] = calls.map { c in
                    let f: [String: Any] = ["name": c.name, "arguments": c.argsJSON]
                    return ["id": c.id, "type": "function", "function": f]
                }
                let assistantTurn: [String: Any] = ["role": "assistant", "content": visible(stepText), "tool_calls": wireCalls]
                wire.append(assistantTurn)
                var halted = false
                var latestImage: String? = nil
                for call in calls {
                    let result: String
                    if halted {
                        result = "Not run: the user denied an earlier call."
                    } else if call.name == "checklist", let onPlan {
                        result = list.set(call.args["steps"])
                        listed = !list.items.isEmpty
                        if listed { onPlan(list.items) }
                    } else if call.name == "ask_user", let onAsk {
                        let questions = JobTools.questions(call.args)
                        if questions.isEmpty {
                            result = "Error: give at least one question with its options."
                        } else {
                            let said = await onAsk(questions)
                            try Task.checkCancellation()
                            guard let said else { throw CancellationError() }
                            result = said.isEmpty ? "The user skipped the questions. Use your best judgement and don't ask again." : "The user answered:\n" + said
                        }
                    } else if !RunnerClient.toolNames.contains(call.name) {
                        result = "Unknown tool: \(call.name). This VM has: \(RunnerClient.toolNames.joined(separator: ", "))."
                        onActivity("✗ \(call.label) — unknown tool")
                    } else {
                        let token = try await auth.validAccessToken()
                        let d = (try? await RunnerClient.describe(name: call.name, args: call.args, token: token))
                            ?? RunnerDescription(risk: "unknown", title: "", detail: "", preview: "")
                        if d.needsApproval, !(await approve(call, d)) {
                            halted = true
                            result = "The user denied this tool call. Stop and wait for the user's instructions."
                            onActivity("✗ \(call.label) — denied")
                        } else {
                            try Task.checkCancellation()
                            onActivity("● \(call.label)")
                            if call.name == "computer" { onScreen() }
                            let r = await RunnerClient.run(id: newID(), name: call.name, args: call.args,
                                                           token: token, maxSeconds: maxSeconds, onControl: onControl)
                            if let img = r.image { latestImage = img }
                            list.ran(r.ok)
                            try Task.checkCancellation()
                            let out = r.output.trimmingCharacters(in: .whitespacesAndNewlines)
                            let tail = call.name == "bash" && !out.isEmpty ? "\n" + String(out.suffix(600)) : ""
                            onActivity("  ⎿ \(r.summary)" + tail)
                            result = out.isEmpty ? "(empty result)" : (out.count > resultCap ? String(out.prefix(resultCap)) + "\n… [cut]" : out)
                        }
                    }
                    let toolTurn: [String: Any] = ["role": "tool", "tool_call_id": call.id, "content": result]
                    wire.append(toolTurn)
                }
                // Tool results are text only, so a screenshot follows as a user
                // message with the picture (js/agent.js does the same).
                if let img = latestImage {
                    for i in imageTurns where i < wire.count {
                        wire[i] = ["role": "user", "content": "[An older screenshot of the VM's screen was here.]"]
                    }
                    let parts: [[String: Any]] = [
                        ["type": "text", "text": "The VM's screen after the last action:"],
                        ["type": "image_url", "image_url": ["url": img] as [String: Any]]
                    ]
                    imageTurns.append(wire.count)
                    wire.append(["role": "user", "content": parts])
                }
            }
        } catch is CancellationError {
            shown.cancelled = true
        } catch let e as URLError where e.code == .cancelled {
            shown.cancelled = true
        } catch {
            if Task.isCancelled { shown.cancelled = true } else { shown.error = error }
        }
        if Task.isCancelled { shown.cancelled = true }
        if listed, let onPlan {
            list.end(answered && !shown.cancelled && shown.error == nil)
            onPlan(list.items)
        }
        if !shown.reasoning.isEmpty, shown.thinkMs == nil, let s = thinkStart {
            shown.thinkMs = Int(Date().timeIntervalSince(s) * 1000)
        }
        shown.text = shown.text.trimmingCharacters(in: .whitespacesAndNewlines)
        return shown
    }

    static func makeCall(id: String, name: String, argsJSON: String) -> RunnerCall {
        let raw = argsJSON.trimmingCharacters(in: .whitespacesAndNewlines)
        let args = (try? JSONSerialization.jsonObject(with: Data((raw.isEmpty ? "{}" : raw).utf8))) as? [String: Any] ?? [:]
        let clean = (try? JSONSerialization.data(withJSONObject: args)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        return RunnerCall(id: id, name: name, args: args, argsJSON: clean)
    }

    /// <tool_call>{"name": …, "args": {…}}</tool_call> written as text.
    static func textCalls(_ text: String) -> [RunnerCall] {
        guard text.contains("<tool_call>"),
              let re = try? NSRegularExpression(pattern: "<tool_call>\\s*([\\s\\S]*?)\\s*</tool_call>") else { return [] }
        let ns = text as NSString
        return re.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            let body = ns.substring(with: m.range(at: 1))
            guard let o = (try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: Any],
                  let name = o["name"] as? String else { return nil }
            let a = (o["args"] ?? o["arguments"]) as? [String: Any] ?? [:]
            let json = (try? JSONSerialization.data(withJSONObject: a)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
            return makeCall(id: "call_" + newID(), name: name, argsJSON: json)
        }
    }

    /// The text without any <tool_call> blocks.
    static func visible(_ text: String) -> String {
        guard let i = text.range(of: "<tool_call>") else { return text }
        return String(text[..<i.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
