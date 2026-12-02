import Foundation

/// An error with a message that can be shown to the user as-is.
struct APIError: LocalizedError {
    let status: Int
    let message: String
    /// Server error code, e.g. "sign_in", "usage_limit", "plan_required".
    let code: String?

    var errorDescription: String? { message }

    static func message(_ text: String) -> APIError {
        APIError(status: 0, message: text, code: nil)
    }

    /// Builds an error from a JSON body in either the Lumina format
    /// `{ "error": { "message", "code" } }` or the Supabase formats
    /// `{ "error_description" }`, `{ "msg", "error_code" }`.
    static func from(status: Int, data: Data) -> APIError {
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if let err = json["error"] as? [String: Any], let msg = err["message"] as? String {
            return APIError(status: status, message: msg, code: err["code"] as? String)
        }
        let msg = (json["error_description"] as? String)
            ?? (json["msg"] as? String)
            ?? (json["message"] as? String)
            ?? fallback(for: status)
        return APIError(status: status, message: msg, code: json["error_code"] as? String)
    }

    private static func fallback(for status: Int) -> String {
        switch status {
        case 401: return String(localized: "Your session expired. Please sign in again.")
        case 429: return String(localized: "Too many requests. Please wait a moment and try again.")
        case 500...599: return String(localized: "Lumina's server had a problem (\(status)). Please try again.")
        default: return String(localized: "Something went wrong (\(status)).")
        }
    }

    /// Readable text for any error, including network failures.
    static func describe(_ error: Error) -> String {
        if let e = error as? APIError { return e.message }
        if let e = error as? URLError {
            switch e.code {
            case .notConnectedToInternet, .networkConnectionLost:
                return String(localized: "You're offline. Check your connection and try again.")
            case .timedOut:
                return String(localized: "Lumina took too long to respond. Please try again.")
            default:
                return String(localized: "Couldn't reach Lumina. Please try again.")
            }
        }
        return error.localizedDescription
    }
}
