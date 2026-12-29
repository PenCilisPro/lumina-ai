import ActivityKit
import Foundation

/// Shows a call on the Dynamic Island and the Lock Screen while it runs
/// (a Live Activity; the views are in LumiWidgets/). The call screen starts,
/// updates and ends it. Status changes go out at once; the sound-wave level
/// at most once a second, because iOS limits how often an activity updates.
@MainActor
final class LiveCall {
    static let shared = LiveCall()

    private var activity: Activity<LumiCallAttributes>?
    private var last: LumiCallAttributes.ContentState?
    private var lastPush = Date.distantPast
    /// True while the call screen is open.
    private(set) var callOpen = false

    private init() {
        // End from the island when no call screen is open (the app was
        // relaunched by the button): just take the activity down.
        NotificationCenter.default.addObserver(forName: LumiCallBridge.endCall, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated {
                if !LiveCall.shared.callOpen { LiveCall.shared.endAll() }
            }
        }
    }

    /// At launch: an activity left over from a call that's gone.
    func cleanUp() {
        if !callOpen { endAll() }
    }

    func begin(_ companion: Companion, name: String, state: LumiCallAttributes.ContentState) {
        callOpen = true
        endAll()
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let palette = Companion.colors[abs(companion.color) % Companion.colors.count]
        let attributes = LumiCallAttributes(name: name, colorA: palette.a, colorB: palette.b, face: companion.face ?? 0,
                                            shape: companion.body)
        activity = try? Activity.request(attributes: attributes, content: .init(state: state, staleDate: nil), pushType: nil)
        last = state
        lastPush = Date()
    }

    func update(_ state: LumiCallAttributes.ContentState) {
        guard let activity, state != last else { return }
        if let last, last.status == state.status, last.muted == state.muted, last.lastLine == state.lastLine,
           Date().timeIntervalSince(lastPush) < 1 {
            return
        }
        last = state
        lastPush = Date()
        Task { await activity.update(.init(state: state, staleDate: nil)) }
    }

    func end() {
        callOpen = false
        let finished = activity
        activity = nil
        last = nil
        if let finished {
            Task { await finished.end(nil, dismissalPolicy: .immediate) }
        }
        endAll()
    }

    private func endAll() {
        for a in Activity<LumiCallAttributes>.activities where a.id != activity?.id {
            Task { await a.end(nil, dismissalPolicy: .immediate) }
        }
    }
}
