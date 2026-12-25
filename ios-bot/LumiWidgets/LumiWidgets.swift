import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

// The widget extension: the call's Live Activity (Dynamic Island and Lock
// Screen) and the "Talk to Lumi" button for Control Center, the Lock Screen
// and the Action Button (iOS 18 and later).

@main
struct LumiWidgetsBundle: WidgetBundle {
    var body: some Widget {
        LumiCallLiveActivity()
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
            .keylineTint(Color(hex: BodyColors.onBlack(context.attributes.colorB)))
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
