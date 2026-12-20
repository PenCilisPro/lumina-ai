import ActivityKit
import Foundation

/// Shows the job that's working on the Dynamic Island and the Lock Screen
/// (the views are in LumiWidgets/LumiJob.swift). One at a time: the most
/// recently active job. It's updated whenever the app reads the jobs (while
/// open, on a background refresh, on a tap), never by the server, so each
/// update goes stale after 20 minutes and iOS dims it until the next one.
/// A finished job stays up for 15 minutes with its result, then goes.
@MainActor
final class LiveJob {
    static let shared = LiveJob()
    private var last: LumiJobAttributes.ContentState?

    func sync(jobs: [BotJob], events: [String: [JobEvent]]) {
        guard !DemoMode.isOn, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let current = Activity<LumiJobAttributes>.activities

        // Jobs the island shows that have finished: show the result, then go.
        for a in current {
            guard let job = jobs.first(where: { $0.id == a.attributes.jobID }) else {
                Task { await a.end(nil, dismissalPolicy: .immediate) }
                continue
            }
            if !job.isActive {
                let state = Self.state(job, events: events[job.id] ?? [])
                Task { await a.end(.init(state: state, staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(15 * 60))) }
            }
        }

        // The job to show: the newest one that's still going, started in the last day.
        let target = jobs.filter { $0.isActive && $0.createdAt > Date().addingTimeInterval(-86400) }
            .max { $0.updatedAt < $1.updatedAt }
        guard let target else { last = nil; return }
        let state = Self.state(target, events: events[target.id] ?? [])
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(20 * 60))

        if let a = current.first(where: { $0.attributes.jobID == target.id && $0.activityState == .active }) {
            // Only real progress counts: the time alone changes every read.
            if let last, last.status == state.status, last.steps == state.steps, last.line == state.line { return }
            last = state
            Task { await a.update(content) }
        } else {
            // Another job's activity that's still up gives way.
            for a in current where a.attributes.jobID != target.id && a.activityState == .active {
                Task { await a.end(nil, dismissalPolicy: .immediate) }
            }
            last = state
            _ = try? Activity.request(attributes: LumiJobAttributes(jobID: target.id, title: target.title),
                                      content: content, pushType: nil)
        }
    }

    private static func state(_ job: BotJob, events: [JobEvent]) -> LumiJobAttributes.ContentState {
        let line: String
        if job.status == .waiting, let q = job.question {
            line = q
        } else if !job.isActive {
            line = job.summary ?? job.error ?? ""
        } else {
            line = events.last { ["step", "tool", "artifact", "note"].contains($0.kind) }?.text ?? job.goal
        }
        return .init(status: job.status.rawValue, steps: job.steps, maxSteps: job.maxSteps,
                     line: String(line.replacingOccurrences(of: "\n", with: " ").prefix(140)), updatedAt: Date())
    }
}
