import AppIntents
import Foundation

/// "Hey Siri, give Lumi a job in Lumina Bot", the Action Button, or a step
/// in any shortcut: hands Lumina a background job without opening the app.
/// It runs on the Lumina server; the result shows up in Jobs, with a
/// notification when it's done or needs you.
struct StartJobIntent: AppIntent {
    static let title: LocalizedStringResource = "Give Lumi a Job"
    static let openAppWhenRun = false
    /// The sign-in lives in the Keychain, which needs the iPhone unlocked.
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Job", requestValueDialog: "What should Lumi get done?")
    var goal: String

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let text = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return .result(dialog: "Tell me what the job is.") }
        let auth = AuthService()
        guard auth.isSignedIn else { return .result(dialog: "Open Lumina Bot and sign in first.") }
        do {
            try await JobStore.shared.start(goal: String(text.prefix(4000)), auth: auth)
            return .result(dialog: "On it. I'll let you know when it's done.")
        } catch {
            let why = APIError.describe(error)
            return .result(dialog: "\(why)")
        }
    }
}

/// "Hey Siri, what's Lumi working on in Lumina Bot": a one-line status of
/// your jobs, read out without opening the app.
struct JobStatusIntent: AppIntent {
    static let title: LocalizedStringResource = "Check Lumi's Jobs"
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let auth = AuthService()
        guard auth.isSignedIn else { return .result(dialog: "Open Lumina Bot and sign in first.") }
        let store = JobStore.shared
        await store.load(auth: auth)
        if let e = store.error, store.jobs.isEmpty { return .result(dialog: "\(e)") }
        let said = Self.summary(store.jobs)
        return .result(dialog: "\(said)")
    }

    static func summary(_ jobs: [BotJob]) -> String {
        let waiting = jobs.filter { $0.status == .waiting }
        let working = jobs.filter { $0.status == .running || $0.status == .queued }
        let recent = jobs.filter { $0.status == .done && ($0.finishedAt ?? .distantPast) > Date().addingTimeInterval(-86400) }
        var parts: [String] = []
        if let w = waiting.first {
            parts.append(String(localized: "\(w.title) needs your answer: \(w.question ?? "")"))
        }
        if !working.isEmpty {
            parts.append(working.count == 1
                         ? String(localized: "Working on \(working[0].title).")
                         : String(localized: "Working on \(working.count) jobs."))
        }
        if let d = recent.first {
            parts.append(String(localized: "Done: \(d.title). \(String((d.summary ?? "").prefix(160)))"))
        }
        return parts.isEmpty ? String(localized: "Nothing's going right now.") : parts.joined(separator: " ")
    }
}
