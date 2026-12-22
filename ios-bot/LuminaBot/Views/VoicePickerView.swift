import AVFoundation
import SwiftUI

/// Settings > Sound > Voice: pick any voice on the phone for a companion,
/// in the call language. Tapping one plays a sample.
struct VoicePickerView: View {
    @Environment(BotSettings.self) private var settings
    let companion: Companion
    /// "en" or "th".
    let language: String
    var onChange: () -> Void = {}

    @State private var chosen: String? = nil
    @State private var sampler = VoiceSampler()
    @State private var voices: [AVSpeechSynthesisVoice] = []

    private func quality(_ v: AVSpeechSynthesisVoice) -> String {
        switch v.quality {
        case .premium: return String(localized: "Premium")
        case .enhanced: return String(localized: "Enhanced")
        default: return String(localized: "Standard")
        }
    }

    /// "English (UK)", from the voice's own language code.
    private func region(_ v: AVSpeechSynthesisVoice) -> String {
        Locale.current.localizedString(forIdentifier: v.language) ?? v.language
    }

    private var groups: [(title: String, voices: [AVSpeechSynthesisVoice])] {
        let tiers: [(String, (AVSpeechSynthesisVoice) -> Bool)] = [
            (String(localized: "Premium"), { $0.quality == .premium }),
            (String(localized: "Enhanced"), { $0.quality == .enhanced }),
            (String(localized: "Standard"), { $0.quality != .premium && $0.quality != .enhanced }),
        ]
        return tiers.compactMap { t in
            let vs = voices.filter(t.1)
            return vs.isEmpty ? nil : (t.0, vs)
        }
    }

    var body: some View {
        List {
            Group {
            Section {
                row(title: String(localized: "Automatic"),
                    detail: String(localized: "The best voice on your iPhone"),
                    selected: chosen == nil) {
                    pick(nil)
                }
            } footer: {
                Text("\(companion.name) uses this voice on calls. Tap a voice to hear it.")
            }
            ForEach(groups, id: \.title) { g in
                Section(g.title) {
                    ForEach(g.voices, id: \.identifier) { v in
                        row(title: v.name, detail: region(v), selected: chosen == v.identifier) {
                            pick(v)
                        }
                    }
                }
            }
            Section {
            } footer: {
                Text("For more voices, and more natural ones, download them in iPhone Settings > Accessibility > Spoken Content > Voices. New voices show up here.")
            }
            }
            .themedRows()
        }
        .scrollContentBackground(.hidden)
        .background(AmbientBackground())
        .navigationTitle(Text("Voice for \(companion.name)"))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            // Read the list off the main thread: the first read can take a moment.
            let lang = language
            let list = await Task.detached(priority: .userInitiated) { VoiceCall.allVoices(for: lang) }.value
            chosen = VoiceCall.chosenVoice(for: companion.id, language: language)
            if DemoMode.isOn, chosen == nil { chosen = list.dropFirst().first?.identifier }
            withAnimation(.easeOut(duration: 0.2)) { voices = list }
        }
    }

    private func pick(_ v: AVSpeechSynthesisVoice?) {
        Feedback.tap()
        withAnimation(.snappy(duration: 0.2)) { chosen = v?.identifier }
        if !DemoMode.isOn { VoiceCall.choose(v?.identifier, for: companion.id, language: language) }
        onChange()
        sampler.play(companion, thai: language == "th", speed: settings.voiceSpeed, volume: settings.voiceVolume,
                     voice: v ?? VoiceCall.voice(as: companion.id, language: language))
    }

    private func row(title: String, detail: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title).font(.system(size: 16, weight: selected ? .semibold : .regular))
                    Text(verbatim: detail).font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 8)
                if selected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 20))
                        .foregroundStyle(Theme.accent)
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
