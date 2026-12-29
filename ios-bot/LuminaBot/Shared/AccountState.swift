// Copied from ios/Lumina/Core/AccountState.swift for Lumina Bot.
// Keep the two in step when one changes.

import Foundation
import Observation

/// Plan and today's usage (js/account.js): drives model locks, space
/// locks, the "· 23%" in the top bar and the Usage and Plans sheets.
@MainActor
@Observable
final class AccountState {
    /// nil until /api/usage answered once.
    private(set) var plan: String? = nil
    private(set) var used: Double? = nil
    private(set) var limit: Double? = nil
    private(set) var local = false
    private(set) var resetsAt: Date = Plans.nextReset()
    private(set) var loaded = false

    var planInfo: Plan { Plans.plan(plan) }

    /// 0–100, or nil when usage isn't tracked.
    var usedPercent: Int? {
        guard let used, let limit, limit > 0, !local else { return nil }
        return min(100, Int((used / limit * 100).rounded()))
    }

    func canUse(model id: String) -> Bool { !loaded || Plans.canUse(model: id, plan: plan) }
    func canUse(space: String) -> Bool { !loaded || Plans.canUse(space: space, plan: plan) }

    func refresh(auth: AuthService) async {
        guard let token = try? await auth.validAccessToken(),
              let u = try? await LuminaAPI.usage(token: token) else { return }
        plan = Plans.normalize(u.plan)
        ContextWindow.learn(u.windows)
        used = u.used
        limit = u.limit
        local = u.local == true
        if let r = u.resetsAt { resetsAt = Date(millis: Millis(r)) } else { resetsAt = Plans.nextReset() }
        loaded = true
    }

    /// Spend a sent message's cost locally so the meter moves without a round trip.
    func noteMessage(_ modelID: String) {
        if let u = used { used = u + Double(Plans.cost(of: modelID)) }
    }

    func clear() {
        plan = nil; used = nil; limit = nil; local = false; loaded = false
    }

    /// "3 h 12 min"
    var resetText: String {
        let total = max(1, Int(ceil(resetsAt.timeIntervalSinceNow / 60)))
        let h = total / 60, m = total % 60
        if h > 0 { return m > 0 ? String(localized: "\(h) h \(m) min") : String(localized: "\(h) h") }
        return String(localized: "\(m) min")
    }
}
