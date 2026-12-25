import AVFoundation
import SwiftUI

/// Settings > Sound > Voice: pick a companion's voice, for English and for
/// Thai: one of Lumina's natural voices or one on the phone. Tapping one
/// plays a sample.
struct VoicePickerView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    let companion: Companion
    var onChange: () -> Void = {}

    /// The saved picks: a phone voice's identifier or "lumina:af_heart".
    @State private var english: String? = nil
    @State private var thai: String? = nil
    @State private var sampler = VoiceSampler()
    @State private var phoneEnglish: [AVSpeechSynthesisVoice] = []
    @State private var phoneThai: [AVSpeechSynthesisVoice] = []

    private func quality(_ v: AVSpeechSynthesisVoice) -> String {
        switch v.quality {
        case .premium: return String(localized: "Premium")
        case .enhanced: return String(localized: "Enhanced")
        default: return String(localized: "Standard")
        }
    }

    /// "English (UK) · Enhanced", from the voice's own language code.
    private func detail(_ v: AVSpeechSynthesisVoice) -> String {
        (Locale.current.localizedString(forIdentifier: v.language) ?? v.language) + " · " + quality(v)
    }

    var body: some View {
        List {
            Group {
            Section {
                row(title: String(localized: "Automatic"),
                    detail: String(localized: "A natural voice of its own"),
                    selected: english == nil) { pick(nil, language: "en") }
                ForEach(CloudVoice.english) { v in
                    row(title: v.name, detail: String(localized: "Natural"),
                        selected: english == CloudVoice.key(v)) { pick(CloudVoice.key(v), language: "en") }
                }
            } header: {
                Text("English · natural voices")
            } footer: {
                Text("Lumina's own, made online: they need a connection and take about a second longer to start. Without one, your iPhone's voice reads instead.")
            }
            if !phoneEnglish.isEmpty {
                Section("English · on this iPhone") {
                    ForEach(phoneEnglish, id: \.identifier) { v in
                        row(title: v.name, detail: detail(v), selected: english == v.identifier) {
                            pick(v.identifier, language: "en")
                        }
                    }
                }
            }
            Section {
                row(title: String(localized: "Automatic"),
                    detail: CloudVoice.phoneHasGoodThai ? String(localized: "The Thai voice you downloaded")
                        : String(localized: "A natural voice of its own"),
                    selected: thai == nil) { pick(nil, language: "th") }
                ForEach(CloudVoice.thai) { v in
                    row(title: v.name, detail: String(localized: "Natural"),
                        selected: thai == CloudVoice.key(v)) { pick(CloudVoice.key(v), language: "th") }
                }
            } header: {
                Text("Thai · natural voices")
            } footer: {
                Text("Made online too, and Thai takes a little longer to start than English.")
            }
            Section {
                ForEach(phoneThai, id: \.identifier) { v in
                    row(title: v.name, detail: detail(v), selected: thai == v.identifier) {
                        pick(v.identifier, language: "th")
                    }
                }
            } header: {
                Text("Thai · on this iPhone")
            } footer: {
                Text("You can download more in iPhone Settings > Accessibility > Spoken Content > Voices. New voices show up here.")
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
            let lists = await Task.detached(priority: .userInitiated) {
                (VoiceCall.allVoices(for: "en"), VoiceCall.allVoices(for: "th"))
            }.value
            english = VoiceCall.chosenVoice(for: companion.id, language: "en")
            thai = VoiceCall.chosenVoice(for: companion.id, language: "th")
            withAnimation(.easeOut(duration: 0.2)) {
                phoneEnglish = lists.0
                phoneThai = lists.1
            }
        }
    }

    private func pick(_ choice: String?, language: String) {
        Feedback.tap()
        withAnimation(.snappy(duration: 0.2)) {
            if language == "th" { thai = choice } else { english = choice }
        }
        if !DemoMode.isOn { VoiceCall.choose(choice, for: companion.id, language: language) }
        onChange()
        let auth = auth
        let isThai = language == "th"
        sampler.play(companion, thai: isThai, speed: settings.voiceSpeed, volume: settings.voiceVolume,
                     voice: choice.flatMap { AVSpeechSynthesisVoice(identifier: $0) }
                        ?? VoiceCall.voice(as: companion.id, language: language),
                     natural: CloudVoice.voice(choice: choice, index: VoiceCall.voiceIndex(companion.id), lang: language),
                     token: { try? await auth.validAccessToken() })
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
