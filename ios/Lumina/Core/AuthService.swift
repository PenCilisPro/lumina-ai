import Foundation
import Observation
import AuthenticationServices
import CryptoKit
import UIKit

struct AuthSession: Codable {
    var accessToken: String
    var refreshToken: String
    var expiresAt: Date
    var email: String
    /// user_metadata.full_name / name, when the account has one.
    var name: String? = nil
}

/// Email + password and Google sign-in against Supabase Auth's REST API
/// (the same project the website uses). The session lives in the Keychain.
@MainActor
@Observable
final class AuthService {
    private(set) var session: AuthSession? = nil
    private var refreshTask: Task<AuthSession, Error>? = nil
    private static let keychainKey = "session"

    var isSignedIn: Bool { session != nil }
    var email: String { session?.email ?? "" }

    /// Supabase user id (the access token's `sub`), for chat sync.
    var userID: String? { session.flatMap { Self.subject(of: $0.accessToken) } }

    /// "Ada" from the account's name, else the part of the email before @.
    var displayName: String {
        if let n = session?.name, !n.isEmpty { return n }
        let e = email
        if let at = e.firstIndex(of: "@") { return String(e[..<at]) }
        return e.isEmpty ? "Lumina" : e
    }

    /// "Ada" from "Ada Lovelace", for "Hi Ada". Nil without a real name: the
    /// part of an email before @ isn't one.
    var firstName: String? {
        session?.name?.split(whereSeparator: \.isWhitespace).first.map(String.init)
    }

    init() {
        if DemoMode.isOn { session = DemoMode.session; return }
        #if DEBUG
        if let token = UserDefaults.standard.string(forKey: "LuminaLiveToken") {     // tools/offline-check.js
            session = AuthSession(accessToken: token, refreshToken: "live", expiresAt: .distantFuture, email: "live@example.com")
            return
        }
        #endif
        if let data = Keychain.get(Self.keychainKey),
           let saved = try? JSONDecoder().decode(AuthSession.self, from: data) {
            session = saved
        }
    }

    // MARK: - Actions

    func signIn(email: String, password: String) async throws {
        let json = try await supabase("auth/v1/token", query: ["grant_type": "password"],
                                      body: ["email": email, "password": password])
        guard let s = Self.parseSession(json) else { throw APIError.message(String(localized: "Sign-in failed. Please try again.")) }
        store(s)
    }

    /// "Continue with Google": signs in, or creates the account on first
    /// use. Google's page opens in a system sign-in sheet
    /// (ASWebAuthenticationSession), Supabase sends it back to
    /// lumina://auth-callback with a PKCE code, and the code is swapped for
    /// a session here. Throws CancellationError when the user closes the sheet.
    func signInWithGoogle() async throws {
        let verifier = Self.randomURLSafe(byteCount: 48)
        let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
        var comps = URLComponents(url: LuminaConfig.supabaseURL.appendingPathComponent("auth/v1/authorize"),
                                  resolvingAgainstBaseURL: false)!
        comps.queryItems = [
            URLQueryItem(name: "provider", value: "google"),
            URLQueryItem(name: "redirect_to", value: LuminaConfig.authCallbackURL),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "s256"),
            URLQueryItem(name: "prompt", value: "select_account")
        ]
        let callback = try await WebSignIn.run(url: comps.url!, scheme: LuminaConfig.authCallbackScheme)

        // Supabase reports errors in the query or the fragment.
        var params: [String: String] = [:]
        let parsed = URLComponents(url: callback, resolvingAgainstBaseURL: false)
        for item in parsed?.queryItems ?? [] { params[item.name] = item.value ?? "" }
        if let fragment = parsed?.fragment, let frag = URLComponents(string: "?" + fragment) {
            for item in frag.queryItems ?? [] where params[item.name] == nil { params[item.name] = item.value ?? "" }
        }
        guard let code = params["code"], !code.isEmpty else {
            let reason = params["error_description"] ?? params["error"]
            if let reason, reason.localizedCaseInsensitiveContains("provider is not enabled") {
                throw APIError.message(String(localized: "Google sign-in isn't turned on for Lumina yet. Use email and password for now."))
            }
            throw APIError.message(reason ?? String(localized: "Google sign-in did not finish. Please try again."))
        }
        let json = try await supabase("auth/v1/token", query: ["grant_type": "pkce"],
                                      body: ["auth_code": code, "code_verifier": verifier])
        guard let s = Self.parseSession(json) else { throw APIError.message(String(localized: "Sign-in failed. Please try again.")) }
        store(s)
    }

    enum SignUpResult { case signedIn, confirmByEmail, alreadyExists }

    /// Signed in right away, or the account must be confirmed by email first.
    /// An email that already has an account comes back as a user with no
    /// identities, and Supabase sends nothing.
    func signUp(email: String, password: String) async throws -> SignUpResult {
        let json = try await supabase("auth/v1/signup", body: ["email": email, "password": password])
        if let s = Self.parseSession(json) {
            store(s)
            return .signedIn
        }
        if let identities = json["identities"] as? [Any], identities.isEmpty { return .alreadyExists }
        return .confirmByEmail
    }

    /// The confirmation email, once more.
    func resendSignUp(email: String) async throws {
        _ = try await supabase("auth/v1/resend", body: ["type": "signup", "email": email])
    }

    /// The reset link opens the website, where the new password is set.
    func sendPasswordReset(email: String) async throws {
        let redirect = LuminaConfig.backendURL.appendingPathComponent("login.html").absoluteString
        _ = try await supabase("auth/v1/recover", query: ["redirect_to": redirect], body: ["email": email])
    }

    func signOut() async {
        if let token = session?.accessToken {
            _ = try? await supabase("auth/v1/logout", body: [:], bearer: token)
        }
        clear()
    }

    /// Permanently deletes the account on the server (POST /api/account/delete).
    func deleteAccount() async throws {
        let token = try await validAccessToken()
        var req = URLRequest(url: LuminaConfig.backendURL.appendingPathComponent("api/account/delete"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw APIError.from(status: status, data: data) }
        clear()
    }

    func clear() {
        session = nil
        Keychain.delete(Self.keychainKey)
    }

    // MARK: - Tokens

    /// An access token that is valid for at least another minute,
    /// refreshing it first when needed. Concurrent callers share one refresh.
    func validAccessToken() async throws -> String {
        guard let current = session else { throw APIError(status: 401, message: String(localized: "Please sign in."), code: "sign_in") }
        if current.expiresAt.timeIntervalSinceNow > 60 { return current.accessToken }

        if let running = refreshTask { return try await running.value.accessToken }
        let task = Task { () throws -> AuthSession in
            let json = try await self.supabase("auth/v1/token", query: ["grant_type": "refresh_token"],
                                               body: ["refresh_token": current.refreshToken])
            guard let s = Self.parseSession(json) else { throw APIError(status: 401, message: String(localized: "Please sign in again."), code: "sign_in") }
            return s
        }
        refreshTask = task
        defer { refreshTask = nil }
        do {
            let fresh = try await task.value
            store(fresh)
            return fresh.accessToken
        } catch let e as APIError where e.status == 400 || e.status == 401 {
            // Refresh token revoked or expired: the user must sign in again.
            clear()
            throw APIError(status: 401, message: String(localized: "Your session expired. Please sign in again."), code: "sign_in")
        }
    }

    // MARK: - Helpers

    private func store(_ s: AuthSession) {
        session = s
        if let data = try? JSONEncoder().encode(s) { Keychain.set(data, for: Self.keychainKey) }
    }

    private func supabase(_ path: String, query: [String: String] = [:], body: [String: String],
                          bearer: String? = nil) async throws -> [String: Any] {
        var comps = URLComponents(url: LuminaConfig.supabaseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { comps.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var req = URLRequest(url: comps.url!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(LuminaConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(bearer ?? LuminaConfig.supabaseAnonKey)", forHTTPHeaderField: "Authorization")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw APIError.from(status: status, data: data) }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    private static func parseSession(_ json: [String: Any]) -> AuthSession? {
        guard let access = json["access_token"] as? String,
              let refresh = json["refresh_token"] as? String else { return nil }
        let expiresIn = (json["expires_in"] as? NSNumber)?.doubleValue ?? 3600
        let user = json["user"] as? [String: Any]
        let email = user?["email"] as? String ?? ""
        let meta = user?["user_metadata"] as? [String: Any]
        let name = (meta?["full_name"] as? String) ?? (meta?["name"] as? String)
        return AuthSession(accessToken: access, refreshToken: refresh,
                           expiresAt: Date().addingTimeInterval(expiresIn), email: email, name: name)
    }

    private static func randomURLSafe(byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        _ = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        return base64URL(Data(bytes))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// The `sub` claim of a JWT (no signature check: it's our own token).
    static func subject(of jwt: String) -> String? {
        let parts = jwt.split(separator: ".")
        guard parts.count >= 2 else { return nil }
        var b64 = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        return json["sub"] as? String
    }
}

/// Runs one ASWebAuthenticationSession and returns the callback URL.
/// Shares cookies with Safari, so an existing Google sign-in is reused.
@MainActor
private final class WebSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private static var current: WebSignIn?   // kept alive until the sheet closes

    static func run(url: URL, scheme: String) async throws -> URL {
        let runner = WebSignIn()
        current = runner
        defer { current = nil }
        return try await withCheckedThrowingContinuation { cont in
            let s = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { callback, error in
                if let callback {
                    cont.resume(returning: callback)
                } else if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin {
                    cont.resume(throwing: CancellationError())
                } else {
                    cont.resume(throwing: error ?? APIError.message(String(localized: "Google sign-in did not finish. Please try again.")))
                }
            }
            s.presentationContextProvider = runner
            s.prefersEphemeralWebBrowserSession = false
            runner.session = s
            if !s.start() {
                cont.resume(throwing: APIError.message(String(localized: "Could not open Google sign-in.")))
            }
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
            return scene?.keyWindow ?? scene?.windows.first ?? ASPresentationAnchor()
        }
    }
}
