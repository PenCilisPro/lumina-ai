import Foundation
import MetricKit

// The same file is in ios-bot/LuminaBot/Shared/ErrorReporter.swift.
// Keep the two in step when one changes.

/// Sends crashes and failed requests to Lumina's error log: the Supabase
/// table `lumina_errors` (supabase/migrations/20261214000000_lumina_errors.sql),
/// which only the owner can read, on the website's Errors page.
///
/// What goes out: the kind of failure, a short scrubbed message (never chat
/// text, emails, tokens or long numbers), where it happened, the app's
/// version and the phone model. Until the migration runs, Supabase answers
/// 404 and nothing is kept. Off in screenshot mode (DemoMode).
///
/// - Crashes from Swift (force unwrap, fatalError, out of range...) arrive
///   through MetricKit on the next launch. MetricKit only works on a real
///   iPhone, never in the Simulator.
/// - Objective-C exceptions are caught as they happen, saved, and sent on
///   the next launch.
final class ErrorReporter: NSObject, MXMetricManagerSubscriber {
    static let shared = ErrorReporter()

    /// "ios" for Lumina, "ios-bot" for Lumina Bot.
    static let source: String =
        (Bundle.main.bundleIdentifier ?? "").lowercased().contains("bot") ? "ios-bot" : "ios"

    static let version: String = {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        return b.isEmpty ? v : "\(v) (\(b))"
    }()

    static let device: String = {
        var model = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"].map { "Simulator \($0)" } ?? ""
        if model.isEmpty {
            var info = utsname()
            uname(&info)
            model = withUnsafeBytes(of: &info.machine) { raw in
                String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
            }
        }
        let os = ProcessInfo.processInfo.operatingSystemVersion
        return "\(model) iOS \(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"
    }()

    private static let pendingKey = "lumina.errors.pendingCrash"
    private static let maxPerLaunch = 12
    private let lock = NSLock()
    private var sent = 0
    private var seen: [String: Date] = [:]

    // MARK: - Start

    /// Call once from application(_:didFinishLaunchingWithOptions:).
    static func start() {
        guard !DemoMode.isOn else { return }
        MXMetricManager.shared.add(shared)
        NSSetUncaughtExceptionHandler { exception in
            // The app is about to stop: only save it, send next launch.
            let entry: [String: String] = [
                "kind": "Crash",
                "message": "\(exception.name.rawValue): \(exception.reason ?? "")",
                "place": exception.callStackSymbols.dropFirst(1).first(where: { !$0.contains("CoreFoundation") && !$0.contains("libobjc") }) ?? "",
                "version": ErrorReporter.version
            ]
            UserDefaults.standard.set(entry, forKey: "lumina.errors.pendingCrash")
            UserDefaults.standard.synchronize()
        }
        if let saved = UserDefaults.standard.dictionary(forKey: pendingKey) as? [String: String] {
            UserDefaults.standard.removeObject(forKey: pendingKey)
            shared.send(kind: saved["kind"] ?? "Crash", message: saved["message"] ?? "",
                        place: saved["place"] ?? "", page: "previous launch",
                        version: saved["version"])
        }
    }

    // MARK: - Failed requests

    /// A backend call that failed. Only server errors (500+) and real
    /// network failures are sent; sign-in, limits and offline are normal.
    static func requestFailed(_ path: String, error: Error) {
        guard !DemoMode.isOn else { return }
        let place = cleanPath(path)
        if let api = error as? APIError {
            if api.status >= 500 {
                shared.send(kind: "RequestFailed", message: "HTTP \(api.status)\(api.code.map { " (\($0))" } ?? ""): \(api.message)", place: place)
            } else if api.status == 0, !quietCodes.contains(api.code ?? ""), !api.message.isEmpty {
                // An error the server put inside a streamed reply.
                shared.send(kind: "ReplyFailed", message: api.message, place: place)
            }
            return
        }
        if error is CancellationError { return }
        if let url = error as? URLError {
            if quietURLErrors.contains(url.code) { return }
            shared.send(kind: "NetworkError", message: "URLError \(url.code.rawValue): \(url.localizedDescription)", place: place)
            return
        }
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain, ns.code == NSURLErrorCancelled { return }
        shared.send(kind: "RequestFailed", message: "\(ns.domain) \(ns.code)", place: place)
    }

    /// The server said a streamed reply failed upstream (NVIDIA busy).
    static func upstreamError(model: String) {
        guard !DemoMode.isOn else { return }
        shared.send(kind: "ReplyFailed", message: "upstream_error from the model", place: "chat \(model)", level: "warning")
    }

    private static let quietCodes: Set<String> = ["sign_in", "usage_limit", "plan_required", "rate_limited"]
    private static let quietURLErrors: Set<URLError.Code> = [
        .cancelled, .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed,
        .internationalRoamingOff, .callIsActive, .userCancelledAuthentication
    ]

    /// "api/conversations/3f2a…" → "api/conversations/:id"
    static func cleanPath(_ path: String) -> String {
        path.split(separator: "/").map { part -> String in
            let s = String(part)
            let idLike = s.count >= 16 && s.allSatisfy { $0.isHexDigit || $0 == "-" }
            return idLike || s.allSatisfy(\.isNumber) ? ":id" : s
        }.joined(separator: "/")
    }

    // MARK: - MetricKit (real iPhone only)

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            for crash in payload.crashDiagnostics ?? [] {
                var parts: [String] = []
                if let t = crash.exceptionType { parts.append("exception \(t)") }
                if let c = crash.exceptionCode { parts.append("code \(c)") }
                if let s = crash.signal { parts.append("signal \(s)") }
                if let r = crash.terminationReason { parts.append(r) }
                send(kind: "Crash", message: parts.joined(separator: ", "),
                     place: Self.topFrame(crash.callStackTree), page: "crash report",
                     version: crash.metaData.applicationBuildVersion)
            }
            for hang in payload.hangDiagnostics ?? [] {
                send(kind: "Hang", message: "App froze for \(hang.hangDuration.description)",
                     place: Self.topFrame(hang.callStackTree), page: "crash report", level: "warning")
            }
        }
    }

    /// The first frame in the app's own code, as "Lumina +0x1a2b"; else the
    /// first frame of the crashed thread.
    static func topFrame(_ tree: MXCallStackTree) -> String {
        guard let json = (try? JSONSerialization.jsonObject(with: tree.jsonRepresentation())) as? [String: Any],
              let stacks = json["callStacks"] as? [[String: Any]] else { return "" }
        let stack = stacks.first(where: { ($0["threadAttributed"] as? Bool) == true }) ?? stacks.first
        var frames: [[String: Any]] = []
        var next = (stack?["callStackRootFrames"] as? [[String: Any]])?.first
        while let f = next, frames.count < 64 {
            frames.append(f)
            next = (f["subFrames"] as? [[String: Any]])?.first
        }
        let app = Bundle.main.object(forInfoDictionaryKey: "CFBundleExecutable") as? String ?? ""
        let pick = frames.first(where: { ($0["binaryName"] as? String) == app }) ?? frames.first
        guard let pick else { return "" }
        let name = pick["binaryName"] as? String ?? "?"
        let offset = (pick["offsetIntoBinaryTextSegment"] as? NSNumber)?.intValue ?? 0
        return "\(name) +0x\(String(offset, radix: 16))"
    }

    // MARK: - Sending

    static func scrub(_ text: String, max: Int = 300) -> String {
        var s = text
        let rules: [(String, String)] = [
            (#"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"#, "[email]"),
            (#"eyJ[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*"#, "[token]"),
            (#"(?i)(Bearer|sb_secret_|sb_publishable_|nvapi-)\s*[A-Za-z0-9._~+/=-]+"#, "[token]"),
            (#"(https?://[^\s?#"']+)[?#][^\s"']*"#, "$1"),
            (#"\d{6,}"#, "[number]"),
            (#""[^"]{24,}"|'[^']{24,}'"#, "[text]")
        ]
        for (pattern, template) in rules {
            s = s.replacingOccurrences(of: pattern, with: template, options: .regularExpression)
        }
        return String(s.prefix(max))
    }

    func send(kind: String, message: String, place: String, page: String = "",
              level: String = "error", version: String? = nil) {
        let msg = Self.scrub(message), where_ = Self.scrub(place, max: 200)
        let key = "\(kind)|\(msg)|\(where_)"
        lock.lock()
        let now = Date()
        if let last = seen[key], now.timeIntervalSince(last) < 600 { lock.unlock(); return }
        guard sent < Self.maxPerLaunch else { lock.unlock(); return }
        seen[key] = now
        sent += 1
        lock.unlock()

        var req = URLRequest(url: LuminaConfig.supabaseURL.appendingPathComponent("rest/v1/lumina_errors"))
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(LuminaConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(LuminaConfig.supabaseAnonKey)", forHTTPHeaderField: "Authorization")
        req.setValue("return=minimal", forHTTPHeaderField: "Prefer")
        let body: [String: String] = [
            "source": Self.source, "level": level, "kind": kind, "message": msg,
            "place": where_, "page": page, "version": version ?? Self.version, "device": Self.device
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }
}
