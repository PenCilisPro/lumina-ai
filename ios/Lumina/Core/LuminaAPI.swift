import Foundation

enum StreamEvent {
    case text(String)
    case reasoning(String)
    /// Server progress, e.g. "searching_web", "search_done".
    case status(String)
}

/// Talks to the Lumina backend: the same /api/chat and /api/usage
/// endpoints the website uses (OpenAI-compatible SSE streaming).
enum LuminaAPI {

    static func usage(token: String) async throws -> UsageInfo {
        var req = URLRequest(url: LuminaConfig.backendURL.appendingPathComponent("api/usage"))
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw APIError.from(status: status, data: data) }
        return try JSONDecoder().decode(UsageInfo.self, from: data)
    }

    /// Builds OpenAI-style messages from the conversation: the most recent
    /// messages, without failed replies, photos as base64 data URLs.
    static func payloadMessages(from messages: [ChatMessage]) -> [[String: Any]] {
        let usable = messages.filter { !$0.isError && !($0.role == .assistant && $0.text.isEmpty) }
        return usable.suffix(LuminaConfig.contextMessages).map { m in
            if m.images.isEmpty {
                return ["role": m.role.rawValue, "content": m.text]
            }
            var parts: [[String: Any]] = []
            if !m.text.isEmpty { parts.append(["type": "text", "text": m.text]) }
            for img in m.images {
                parts.append(["type": "image_url",
                              "image_url": ["url": "data:image/jpeg;base64," + img.base64EncodedString()]])
            }
            return ["role": m.role.rawValue, "content": parts]
        }
    }

    static func streamChat(messages: [[String: Any]], model: String, effort: Effort,
                           webSearch: Bool, token: String) -> AsyncThrowingStream<StreamEvent, Error> {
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
                        "max_tokens": LuminaConfig.maxTokens,
                        "reasoning_effort": effort.rawValue
                    ]
                    if webSearch { body["web_search"] = true }
                    req.httpBody = try JSONSerialization.data(withJSONObject: body)

                    let (bytes, response) = try await URLSession.shared.bytes(for: req)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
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
                        if payload.isEmpty || payload == "[DONE]" { continue }
                        guard let data = payload.data(using: .utf8),
                              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { continue }

                        if let s = json["lumina_status"] as? String {
                            if s == "upstream_error" && !gotText {
                                throw APIError.message(String(localized: "The model didn't respond. Please try again, or pick another model."))
                            }
                            continuation.yield(.status(s))
                        }
                        if let err = json["error"] as? [String: Any], let msg = err["message"] as? String, !gotText {
                            throw APIError.message(msg)
                        }
                        if let choices = json["choices"] as? [[String: Any]],
                           let delta = choices.first?["delta"] as? [String: Any] {
                            if let r = delta["reasoning_content"] as? String, !r.isEmpty {
                                continuation.yield(.reasoning(r))
                            }
                            if let c = delta["content"] as? String, !c.isEmpty {
                                gotText = true
                                continuation.yield(.text(c))
                            }
                        }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
