import AVFoundation
import Observation

/// A voice call with Lumi inside the chat, all on the phone (a slimmer
/// version of ios-bot/LuminaBot/Core/VoiceCall.swift): Listener turns what
/// you say into text, it goes into the chat like any message, and the phone
/// reads the reply: English and Thai in Lumina's natural voices (CloudVoice),
/// the rest in the phone's, each stretch in a voice for its own language. A
/// pause ends your turn (TurnPause); tapping Lumi while it talks cuts it off.
/// The chat and Lumina Code (CodeView) both talk through this.
@MainActor
@Observable
final class LumiCall: NSObject {
    enum Phase: Equatable {
        case starting, listening, thinking, speaking, ended
        case failed(String)
    }

    /// Added to the system prompt for things said on a call.
    static let voicePrompt = """
        You're on a voice call: the user is talking to you and your reply is read aloud. Answer in one to three short spoken sentences, in plain words with normal punctuation. No lists, headings, code, links or emoji. If something needs a longer answer, give the short version and offer to write it out in the chat after the call. Use the language they're speaking; if they ask for another one, switch to it completely. \(HangUp.prompt)
        """

    private(set) var phase: Phase = .starting
    /// What you're saying, live.
    private(set) var heard = ""
    /// What Lumi is saying.
    private(set) var saying = ""
    private(set) var startedAt = Date()
    /// The language you spoke last.
    private(set) var language: String
    var muted = false {
        didSet {
            guard muted != oldValue else { return }
            if muted { if phase == .listening { stopListening() } } else if phase == .listening { listen() }
        }
    }
    /// Sends what you said; set by the chat.
    @ObservationIgnored var onUtterance: (String) -> Void = { _ in }
    /// You asked Lumi to hang up; set by the chat, which closes the call.
    @ObservationIgnored var onHangUp: () -> Void = {}
    /// Your sign-in, for the natural voices; without it the phone's voices
    /// do all the reading.
    @ObservationIgnored var token: (() async -> String?)? = nil
    @ObservationIgnored private let cloud = CloudSpeaker()

    @ObservationIgnored private var mic: Listener?
    @ObservationIgnored private let synth = AVSpeechSynthesizer()
    @ObservationIgnored private var silence: Task<Void, Never>?
    /// Parts of the reply still to be read (Thai and English are read as
    /// separate parts, each in its own voice).
    @ObservationIgnored private var unread = 0
    /// Lumina Code said something while it's still working (`notice`): the
    /// call goes back to waiting, not to listening. `after` is the reply, when
    /// it came before the notice was read out.
    @ObservationIgnored private var working = false
    @ObservationIgnored private var after: String?

    init(language: String) {
        self.language = language
        super.init()
        synth.delegate = self
        // Screenshot mode: a call that's under way, with no audio.
        guard DemoMode.isOn else { return }
        startedAt = Date().addingTimeInterval(-42)
        switch DemoMode.screen {
        case "call-listening":
            phase = .listening
            heard = "What should I cook tonight with eggs and rice"
        case "call-demo":
            phase = .starting
        case "code-talk":
            phase = .speaking
            heard = "Write me a debounce function"
            saying = "Here's a small debounce. The code is on the screen. It waits until you stop typing, then runs once."
        default:
            phase = .speaking
            heard = "What should I cook tonight with eggs and rice?"
            saying = "Egg fried rice. Use cold rice, a hot pan, and add the soy sauce at the very end. Want the steps in the chat?"
        }
    }

    // MARK: - Start and end

    func start() async {
        if DemoMode.isOn { await playDemo(); return }
        let allowed = await Listener.allowed()
        guard phase == .starting else { return }
        guard allowed else {
            phase = .failed(String(localized: "Calls need the microphone and speech recognition. You can turn them on for Lumina in Settings."))
            return
        }
        let e = Listener(language: language, talk: true)
        guard e.available else {
            phase = .failed(String(localized: "Speech recognition isn't available right now."))
            return
        }
        e.onHeard = { [weak self] text in
            guard let self, self.phase == .listening else { return }
            self.heard = text
            self.waitForPause()
        }
        e.onStopped = { [weak self] in
            guard let self, self.phase == .listening else { return }
            if self.heard.isEmpty { self.listenSoon() } else { self.finishTurn() }
        }
        mic = e
        do {
            // Not .voiceChat: it turns the phone's own playback way down. The
            // call takes turns, so it doesn't need echo cancelling.
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playAndRecord, mode: .default,
                              options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP])
            try s.setActive(true)
        } catch {
            phase = .failed(String(localized: "Couldn't use the microphone."))
            return
        }
        CloudVoice.warm(VoiceLanguage.listening(preferred: language).map { String($0.prefix(2)) }
            .filter { Self.natural($0) != nil })
        // One sound says you're through, then the mic opens.
        await CallSound.playConnected()
        guard phase == .starting else { return }
        startedAt = Date()
        listen()
    }

    func end() {
        guard phase != .ended else { return }
        phase = .ended
        after = nil
        stopListening()
        synth.stopSpeaking(at: .immediate)
        cloud.stop()
        if !DemoMode.isOn {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    // MARK: - Listening

    private func listen() {
        guard phase != .ended, !DemoMode.isOn, let mic else { return }
        stopListening()
        heard = ""
        phase = .listening
        guard !muted else { return }
        do { try mic.start() } catch {
            phase = .failed(String(localized: "Couldn't use the microphone."))
        }
    }

    /// Nothing said for a while: the recognizers give up, so listen again.
    private func listenSoon() {
        stopListening()
        silence = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled, let self, self.phase == .listening else { return }
            self.listen()
        }
    }

    private func waitForPause() {
        silence?.cancel()
        // "Hang up" needs no long wait to see if there's more.
        let leaving = saysHangUp
        var wait = leaving ? Duration.milliseconds(700) : TurnPause.after(heard)
        // Words that come late, from the language that heard it second: the
        // pause began when you stopped talking.
        if let mic, mic.catchingUp, let q = mic.quietFor { wait = max(.milliseconds(700), wait - .seconds(q)) }
        silence = Task { [weak self] in
            try? await Task.sleep(for: wait)
            // Still talking, and the words are only late: a bit longer.
            for _ in 0..<8 {
                guard !Task.isCancelled, !leaving, let q = self?.mic?.quietFor, q < 1 else { break }
                try? await Task.sleep(for: .milliseconds(600))
            }
            guard !Task.isCancelled else { return }
            self?.finishTurn()
        }
    }

    /// "Hang up" counts when any of the languages listened for heard it.
    private var saysHangUp: Bool { HangUp.asked(heard) || (mic?.everything.contains(where: HangUp.asked) ?? false) }

    private func finishTurn() {
        guard phase == .listening, let mic else { return }
        if saysHangUp { hangUp(); return }
        silence?.cancel()
        silence = nil
        phase = .thinking
        saying = ""
        Task {
            let text = await mic.finish()
            guard phase == .thinking else { return }
            language = mic.language
            guard !text.isEmpty else { listen(); return }
            heard = text
            if HangUp.asked(text) { hangUp(); return }
            onUtterance(text)
        }
    }

    private func stopListening() {
        silence?.cancel()
        silence = nil
        mic?.stop()
    }

    /// You sent something from the call's message box: Lumi stops talking or
    /// listening (a half-said sentence is dropped) and waits for the answer,
    /// which is read out like any other. False while an answer is on its way.
    func take(_ words: String) -> Bool {
        guard phase == .listening || phase == .speaking && !working else { return false }
        synth.stopSpeaking(at: .immediate)
        cloud.stop()
        unread = 0
        stopListening()
        SpeechEars.forget()
        heard = words
        saying = ""
        phase = .thinking
        return true
    }

    // MARK: - Speaking

    /// The reply arrived (or failed): read it out, then listen again.
    func reply(_ text: String) {
        if phase == .speaking, working { after = text; return }
        guard phase == .thinking else { return }
        working = false
        say(text)
    }

    /// Something to say while the reply is still being made.
    func notice(_ text: String) {
        guard phase == .thinking else { return }
        working = true
        say(text)
    }

    /// You asked to end it: the same as the red button, with nothing sent
    /// and nothing said.
    private func hangUp() {
        onHangUp()
        end()
    }

    private func say(_ text: String) {
        // The AI saw that you want to go.
        if HangUp.marked(text) { hangUp(); return }
        let spoken = Self.speakable(text)
        guard !spoken.isEmpty else { listen(); return }
        saying = spoken
        phase = .speaking
        let s = AVAudioSession.sharedInstance()
        let outs = s.currentRoute.outputs.map(\.portType)
        // The loudspeaker, unless headphones or a car are connected.
        if outs.isEmpty || outs.contains(.builtInReceiver) { try? s.overrideOutputAudioPort(.speaker) }
        let parts = SpeechLanguages.segments(spoken, languages: VoiceLanguage.listening(preferred: language))
        // In natural voices; if the server can't, the phone reads what's left.
        if let token, !DemoMode.isOn, let lines = CloudVoice.lines(parts, voice: Self.natural) {
            unread = 1
            cloud.speak(lines, speed: 1, volume: 1, token: token) { [weak self] rest in
                guard let self, self.phase == .speaking else { return }
                if rest.isEmpty { self.doneUtterance() } else { self.speakOnPhone(rest.map { ($0.text, $0.voice.lang) }) }
            }
            return
        }
        speakOnPhone(parts.map { ($0.text, $0.lang) })
    }

    private func speakOnPhone(_ parts: [(text: String, lang: String)]) {
        unread = parts.count
        for (i, part) in parts.enumerated() {
            let u = Self.utterance(part.text, lang: part.lang)
            if i == 0 { u.preUtteranceDelay = 0.08 }
            synth.speak(u)
        }
    }

    /// Tap Lumi while it talks: stop and listen. Tap once you've said
    /// something: that's all, answer now.
    func interrupt() {
        if phase == .listening, !heard.isEmpty { finishTurn(); return }
        guard phase == .speaking else { return }
        synth.stopSpeaking(at: .immediate)
        cloud.stop()
        if working { stillWorking() } else { listen() }
    }

    fileprivate func doneUtterance() {
        unread -= 1
        guard unread <= 0, phase == .speaking else { return }
        if working { stillWorking() } else { listen() }
    }

    /// The notice was read out: back to waiting, or on to the reply.
    private func stillWorking() {
        phase = .thinking
        guard let text = after else { return }
        after = nil
        reply(text)
    }

    /// Lumi's voice: soft, a touch slower and brighter.
    static func utterance(_ text: String, lang: String) -> AVSpeechUtterance {
        let u = AVSpeechUtterance(string: text)
        u.voice = voice(for: lang)
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 0.95
        u.pitchMultiplier = 1.05
        return u
    }

    /// A voice picked in Settings › Chat › Lumi's voice, per language: a
    /// phone voice's identifier, or "lumina:af_heart".
    nonisolated static func chosenKey(_ lang: String) -> String { "set.lumiVoice." + lang }
    nonisolated static func chosenVoice(_ lang: String) -> String? { CloudVoice.current(UserDefaults.standard.string(forKey: chosenKey(lang))) }
    nonisolated static func choose(_ id: String?, lang: String) { UserDefaults.standard.set(id, forKey: chosenKey(lang)) }

    /// The natural voice Lumi reads a language in, or nil when the phone reads
    /// it: another language, or a phone voice was picked.
    static func natural(_ lang: String) -> CloudVoice.Voice? {
        CloudVoice.voice(choice: chosenVoice(lang), index: 0, lang: lang)
    }

    /// The best real voice on the phone for a language. The old Mac voices
    /// (Fred, Albert...) and novelty voices sound robotic, so they go last.
    static func voice(for lang: String) -> AVSpeechSynthesisVoice? {
        if let id = chosenVoice(lang), let v = AVSpeechSynthesisVoice(identifier: id), v.language.hasPrefix(lang) { return v }
        let all = VoiceCatalog.all().filter {
            $0.language.hasPrefix(lang) && !$0.voiceTraits.contains(.isNoveltyVoice)
                && !$0.voiceTraits.contains(.isPersonalVoice) && !$0.identifier.contains("speech.synthesis")
        }
        let top = all.map(\.quality.rawValue).max() ?? 0
        let best = all.filter { $0.quality.rawValue == top }
        let usual = AVSpeechSynthesisVoice(language: lang == "th" ? "th-TH" : lang)
        return best.first { $0.identifier == usual?.identifier } ?? best.first ?? usual
    }

    /// No emoji, markdown or links read aloud.
    static func speakable(_ text: String) -> String {
        var s = text.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        s = s.replacingOccurrences(of: #"https?://\S+"#, with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: #"[*_#`>|]+"#, with: "", options: .regularExpression)
        s = String(String.UnicodeScalarView(s.unicodeScalars.filter { u in
            !(u.properties.isEmojiPresentation || (u.properties.isEmoji && u.value > 0x2000) || u.value == 0xFE0F || u.value == 0x200D)
        }))
        return s.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Screen recording of a call (ios/scripts/animations.sh): it connects,
    /// hears a question, thinks and answers.
    private func playDemo() async {
        guard DemoMode.screen == "call-demo" else { return }
        func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
        startedAt = Date()
        await wait(1.2)
        phase = .listening
        for w in "What should I cook tonight with eggs and rice".split(separator: " ") {
            heard += (heard.isEmpty ? "" : " ") + w
            await wait(0.16)
        }
        await wait(0.6)
        phase = .thinking
        await wait(1.6)
        saying = "Egg fried rice. Use cold rice, a hot pan, and add the soy sauce at the very end."
        phase = .speaking
    }
}

extension LumiCall: AVSpeechSynthesizerDelegate {
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in self.doneUtterance() }
    }
}
