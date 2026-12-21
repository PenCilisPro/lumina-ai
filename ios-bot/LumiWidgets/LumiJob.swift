import ActivityKit
import SwiftUI
import WidgetKit

// Shared by the app and the widget extension: a background job on the
// Dynamic Island and the Lock Screen while it works. The app starts and
// updates it (Core/LiveJob.swift) whenever it reads the job's progress; with
// no push from the server it can't update while the app is closed, so each
// update carries a stale date and the activity then shows when it last
// heard. The widget itself is in LumiWidgets.swift (extension only).

struct LumiJobAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// "queued", "running", "waiting", "done", "failed" or "stopped"
        var status: String
        var steps: Int
        var maxSteps: Int
        /// The latest line from the job's feed, cut short.
        var line: String
        var updatedAt: Date
    }

    var jobID: String
    var title: String
}

extension LumiJobAttributes.ContentState {
    var finished: Bool { status == "done" || status == "failed" || status == "stopped" }

    var label: String {
        switch status {
        case "queued": String(localized: "Starting")
        case "waiting": String(localized: "Needs your answer")
        case "done": String(localized: "Done")
        case "failed": String(localized: "Stopped with a problem")
        case "stopped": String(localized: "Stopped")
        default: String(localized: "Working")
        }
    }

    var symbol: String {
        switch status {
        case "waiting": "questionmark.bubble.fill"
        case "done": "checkmark.seal.fill"
        case "failed": "exclamationmark.triangle.fill"
        case "stopped": "stop.circle.fill"
        default: "gearshape.2.fill"
        }
    }

    /// 0…1 for the bar. A job usually finishes well before its step limit,
    /// so this is "how far it may still go", not a promise.
    var progress: Double {
        if status == "done" { return 1 }
        return min(0.95, Double(steps) / Double(max(1, maxSteps)))
    }
}

/// The job's icon on its gradient, for the island and the Lock Screen.
struct LumiJobBadge: View {
    let state: LumiJobAttributes.ContentState
    var size: CGFloat = 28

    var body: some View {
        Circle()
            .fill(LinearGradient(colors: [Color(hex: 0x3b82f6), Color(hex: 0x8b5cf6)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .overlay {
                Image(systemName: state.symbol)
                    .font(.system(size: size * 0.48, weight: .semibold))
                    .foregroundStyle(.white)
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

struct LumiJobLockScreenView: View {
    let attributes: LumiJobAttributes
    let state: LumiJobAttributes.ContentState

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            LumiJobBadge(state: state, size: 40)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(verbatim: attributes.title).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                    Spacer(minLength: 6)
                    Text(verbatim: state.label).font(.system(size: 12, weight: .medium)).foregroundStyle(.white.opacity(0.7))
                }
                if !state.line.isEmpty {
                    Text(verbatim: state.line).font(.system(size: 13)).foregroundStyle(.white.opacity(0.85)).lineLimit(2)
                }
                if !state.finished {
                    ProgressView(value: state.progress).tint(Color(hex: 0x8b5cf6))
                }
                Text("Updated \(state.updatedAt, style: .relative) ago")
                    .font(.system(size: 11)).foregroundStyle(.white.opacity(0.55))
            }
        }
        .foregroundStyle(.white)
        .padding(14)
    }
}
