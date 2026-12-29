import AVFoundation
import SwiftUI

/// Settings › Chat › Lumi's voice: what Lumi sounds like when you talk.
/// and when a reply is read aloud. English and Thai can each be one of
/// Lumina's natural voices or one on the phone. Tapping one plays a sample.
struct LumiVoiceView: View {
    @Environment(AuthService.self) private var auth

    /// The saved picks: a phone voice's identifier or "lumina:af_heart".
    @State private var english = LumiCall.chosenVoice("en")
    @State private var thai = LumiCall.chosenVoice("th")
    @State private var phoneEnglish: [AVSpeechSynthesisVoice] = []
    @State private var phoneThai: [AVSpeechSynthesisVoice] = []
    @State private var synth = AVSpeechSynthesizer()
    @State private var cloud = CloudSpeaker()

    var body: some View {
        List {
            Section {
                row(Text("Automatic"), detail: Text(verbatim: CloudVoice.english[0].name), selected: english == nil) {
                    pick(nil, lang: "en")
                }
                ForEach(CloudVoice.english) { v in
                    row(Text(verbatim: v.name), detail: Text("Natural"), selected: english == CloudVoice.key(v)) {
                        pick(CloudVoice.key(v), lang: "en")
                    }
                }
            } header: {
                Text("English")
            } footer: {
                Text("Natural voices are made online and take about a second longer to start. Without a connection your iPhone's voice reads instead.")
            }
            .themedRows()
            if !phoneEnglish.isEmpty {
                Section {
                    ForEach(phoneEnglish, id: \.identifier) { v in
                        row(Text(verbatim: v.name), detail: detail(v), selected: english == v.identifier) {
                            pick(v.identifier, lang: "en")
                        }
                    }
                } header: {
                    Text("English on this iPhone")
                }
                .themedRows()
            }
            Section {
                row(Text("Automatic"), detail: CloudVoice.phoneHasGoodThai ? nil : Text(verbatim: CloudVoice.thai[0].name), selected: thai == nil) {
                    pick(nil, lang: "th")
                }
                ForEach(CloudVoice.thai) { v in
                    row(Text(verbatim: v.name), detail: Text("Natural"), selected: thai == CloudVoice.key(v)) {
                        pick(CloudVoice.key(v), lang: "th")
                    }
                }
            } header: {
                Text("Thai")
            }
            .themedRows()
            Section {
                ForEach(phoneThai, id: \.identifier) { v in
                    row(Text(verbatim: v.name), detail: detail(v), selected: thai == v.identifier) {
                        pick(v.identifier, lang: "th")
                    }
                }
            } header: {
                Text("Thai on this iPhone")
            } footer: {
                Text("For a more natural voice, download one in iPhone Settings › Accessibility › Read & Speak › Voices.")
            }
            .themedRows()
        }
        .themedList()
        .navigationTitle("Lumi's voice")
        .task {
            // Read the list off the main thread: the first read can take a moment.
            let lists = await Task.detached(priority: .userInitiated) {
                (Self.phoneVoices("en"), Self.phoneVoices("th"))
            }.value
            phoneEnglish = lists.0
            phoneThai = lists.1
        }
        .onDisappear {
            cloud.stop()
            synth.stopSpeaking(at: .immediate)
        }
    }

    /// Real voices only (no novelty voices), best quality first.
    private nonisolated static func phoneVoices(_ lang: String) -> [AVSpeechSynthesisVoice] {
        VoiceCatalog.all().filter {
            $0.language.hasPrefix(lang) && !$0.voiceTraits.contains(.isNoveltyVoice)
                && !$0.voiceTraits.contains(.isPersonalVoice) && !$0.identifier.contains("speech.synthesis")
        }
        .sorted { ($1.quality.rawValue, $0.name) < ($0.quality.rawValue, $1.name) }
    }

    /// "English (UK) · Enhanced".
    private func detail(_ v: AVSpeechSynthesisVoice) -> Text {
        let region = Locale.current.localizedString(forIdentifier: v.language) ?? v.language
        switch v.quality {
        case .premium: return Text(verbatim: region + " · Premium")
        case .enhanced: return Text(verbatim: region + " · Enhanced")
        default: return Text(verbatim: region)
        }
    }

    private func row(_ title: Text, detail: Text?, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    title.foregroundStyle(Theme.text)
                    if let detail { detail.font(.footnote).foregroundStyle(Theme.muted) }
                }
                Spacer(minLength: 8)
                if selected {
                    Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.text)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func pick(_ choice: String?, lang: String) {
        if lang == "th" { thai = choice } else { english = choice }
        LumiCall.choose(choice, lang: lang)
        cloud.stop()
        synth.stopSpeaking(at: .immediate)
        let line = lang == "th" ? "สวัสดี ฉันลูมิ เสียงแบบนี้โอเคไหม" : "Hi, I'm Lumi. This is how I'll sound when we talk."
        let onPhone = LumiCall.utterance(line, lang: lang)
        // Heard with the ring switch off too.
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        guard let voice = CloudVoice.voice(choice: choice, index: 0, lang: lang) else {
            synth.speak(onPhone)
            return
        }
        let auth = auth
        cloud.speak([.init(text: line, voice: voice)], speed: 1, volume: 1, token: { try? await auth.validAccessToken() }) { rest in
            if !rest.isEmpty { synth.speak(onPhone) }
        }
    }
}
