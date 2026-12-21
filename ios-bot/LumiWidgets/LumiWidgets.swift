import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

// The widget extension: the call's and a background job's Live Activities
// (Dynamic Island and Lock Screen) and the "Talk to Lumi" button for Control Center, the Lock Screen
// and the Action Button (iOS 18 and later).

@main
struct LumiWidgetsBundle: WidgetBundle {
    var body: some Widget {
        LumiCallLiveActivity()
        LumiJobLiveActivity()
        if #available(iOSApplicationExtension 18.0, *) {
            LumiCallControl()
        }
    }
}

struct LumiCallLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LumiCallAttributes.self) { context in
            LumiLockScreenView(attributes: context.attributes, state: context.state)
                .activityBackgroundTint(Color.black.opacity(0.82))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    LumiIslandMascot(attributes: context.attributes, state: context.state, size: 52)
                }
                DynamicIslandExpandedRegion(.center) {
                    LumiExpandedCenter(attributes: context.attributes, state: context.state)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    LumiSoundWave(attributes: context.attributes, state: context.state, height: 22, barWidth: 4)
                        .frame(maxHeight: .infinity)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    LumiExpandedBottom(state: context.state)
                }
            } compactLeading: {
                LumiIslandMascot(attributes: context.attributes, state: context.state, size: 30)
            } compactTrailing: {
                LumiSoundWave(attributes: context.attributes, state: context.state)
            } minimal: {
                LumiIslandMascot(attributes: context.attributes, state: context.state, size: 28)
            }
            .keylineTint(Color(hex: context.attributes.colorB))
        }
    }
}

/// A background job while it works: its icon and step count on the island,
/// the latest line and a bar on the Lock Screen. Tapping opens the job.
struct LumiJobLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LumiJobAttributes.self) { context in
            LumiJobLockScreenView(attributes: context.attributes, state: context.state)
                .activityBackgroundTint(Color.black.opacity(0.82))
                .activitySystemActionForegroundColor(.white)
                .widgetURL(URL(string: "luminabot://job/" + context.attributes.jobID))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    LumiJobBadge(state: context.state, size: 44)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: context.attributes.title).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                        Text(verbatim: context.state.label).font(.system(size: 12)).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if !context.state.finished {
                        Text(verbatim: "\(context.state.steps)/\(context.state.maxSteps)")
                            .font(.system(size: 13, weight: .semibold).monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        if !context.state.line.isEmpty {
                            Text(verbatim: context.state.line).font(.system(size: 13)).lineLimit(2)
                        }
                        if !context.state.finished {
                            ProgressView(value: context.state.progress).tint(Color(hex: 0x8b5cf6))
                        }
                    }
                }
            } compactLeading: {
                LumiJobBadge(state: context.state, size: 24)
            } compactTrailing: {
                if context.state.status == "waiting" {
                    Image(systemName: "exclamationmark").foregroundStyle(Color(hex: 0xf59e0b))
                } else if context.state.finished {
                    Image(systemName: context.state.status == "done" ? "checkmark" : "xmark")
                } else {
                    Text(verbatim: "\(context.state.steps)").font(.system(size: 13, weight: .semibold).monospacedDigit())
                }
            } minimal: {
                LumiJobBadge(state: context.state, size: 22)
            }
            .widgetURL(URL(string: "luminabot://job/" + context.attributes.jobID))
            .keylineTint(Color(hex: 0x8b5cf6))
        }
    }
}

@available(iOSApplicationExtension 18.0, *)
struct LumiCallControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "luminabot.talk-to-lumi") {
            ControlWidgetButton(action: StartLumiCallIntent()) {
                Label("Talk to Lumi", systemImage: "waveform.circle.fill")
            }
        }
        .displayName("Talk to Lumi")
        .description("Starts a voice call with Lumi in Lumina Bot.")
    }
}
