import AVFoundation

/// Lumina's own natural voices, the ones the website uses: English and Thai,
/// made by /api/speak on Lumina's server. Other languages and anything the
/// server can't deliver are read by the phone's own voices.
enum CloudVoice {
    struct Voice: Identifiable, Equatable {
        let id: String
        let name: String
        /// "en" or "th".
        var lang = "en"
    }

    /// Something to read, and the voice for it.
    struct Line: Equatable {
        var text: String
        var voice: Voice
    }

    /// The same ones as js/tts.js, best first.
    static let english: [Voice] = [
        Voice(id: "af_heart", name: "Mia"), Voice(id: "af_bella", name: "Ivy"), Voice(id: "am_michael", name: "Leo"),
        Voice(id: "am_fenrir", name: "Theo"), Voice(id: "bf_emma", name: "Ruby"), Voice(id: "am_puck", name: "Max"),
        Voice(id: "bm_george", name: "Finn"), Voice(id: "af_sarah", name: "Nora"), Voice(id: "af_aoede", name: "June"),
    ]
    /// What a voice picked before Dec 25 2026 is now: the same name, in the
    /// newer voices.
    private static let renamed = ["F1": "af_heart", "F2": "af_bella", "M1": "am_michael", "M3": "am_fenrir", "F3": "bf_emma",
                                  "M2": "am_puck", "M4": "bm_george", "F5": "af_sarah", "F4": "af_aoede", "M5": "am_puck"]
    static let thai: [Voice] = [
        Voice(id: "mali", name: "Mali", lang: "th"), Voice(id: "fah", name: "Fah", lang: "th"),
        Voice(id: "tawan", name: "Tawan", lang: "th"), Voice(id: "nont", name: "Nont", lang: "th"),
        Voice(id: "som", name: "Som", lang: "th"),
    ]
    static func all(_ lang: String) -> [Voice] { lang == "th" ? thai : lang == "en" ? english : [] }

    /// How one of these is saved as a picked voice: "lumina:af_heart".
    static let prefix = "lumina:"
    static func key(_ v: Voice) -> String { prefix + v.id }

    /// A saved choice, with an older voice's name brought up to date.
    static func current(_ choice: String?) -> String? {
        guard let choice, choice.hasPrefix(prefix), let now = renamed[String(choice.dropFirst(prefix.count))] else { return choice }
        return prefix + now
    }

    /// The natural voice for a saved choice, or nil when a phone voice was
    /// picked. With nothing picked, each companion (`index`) gets its own; in
    /// Thai only if the phone has nothing better than its small built-in one.
    static func voice(choice: String?, index: Int, lang: String = "en") -> Voice? {
        let list = all(lang)
        guard !list.isEmpty else { return nil }
        if let choice { return list.first { key($0) == current(choice) } }
        if lang == "th", phoneHasGoodThai { return nil }
        return list[abs(index) % list.count]
    }

    /// Someone downloaded an Enhanced or Premium Thai voice in iPhone Settings.
    static var phoneHasGoodThai: Bool {
        VoiceCatalog.all().contains {
            $0.language.hasPrefix("th") && $0.quality != .default
                && !$0.voiceTraits.contains(.isNoveltyVoice) && !$0.voiceTraits.contains(.isPersonalVoice)
        }
    }

    /// Each stretch with a natural voice for its language, or nil when one of
    /// them has none: then the phone reads the whole of it.
    @MainActor static func lines(_ parts: [(text: String, lang: String)], voice: @MainActor (String) -> Voice?) -> [Line]? {
        var out: [Line] = []
        for p in parts {
            if let until = resting[p.lang], until > Date() { return nil }
            guard let v = voice(p.lang) else { return nil }
            out.append(Line(text: p.text, voice: v))
        }
        return out.isEmpty ? nil : out
    }

    /// The server couldn't be reached for this language a moment ago: the
    /// phone reads for a minute, so you don't wait for it line after line.
    @MainActor static var resting: [String: Date] = [:]

    /// The server makes speech only somewhat faster than it's said, so a long
    /// piece right after a short one would leave a silence. English is cut at
    /// its sentences and commas into pieces that are ready by the time what's
    /// before them has been said (js/tts.js does the same). Thai goes in short
    /// pieces; it's written without spaces, so it's cut at the ones it has, or
    /// else between words.
    static func pieces(_ text: String, lang: String = "en") -> [String] {
        guard lang == "th" else { return english(text) }
        let limit = 90
        var sentences: [String] = []
        text.enumerateSubstrings(in: text.startIndex..., options: .bySentences) { s, _, _, _ in
            let t = (s ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { sentences.append(t) }
        }
        // A sentence longer than the limit is cut between words.
        var parts: [String] = []
        func room() -> Int { parts.isEmpty ? 45 : limit }
        for s in sentences {
            var line = ""
            for word in s.split(whereSeparator: \.isWhitespace) {
                for (i, w) in cut(String(word), room()).enumerated() {
                    let gap = line.isEmpty || i > 0 ? "" : " "
                    if !line.isEmpty, line.count + w.count + gap.count > room() {
                        parts.append(line)
                        line = w
                    } else {
                        line += gap + w
                    }
                }
            }
            if !line.isEmpty { parts.append(line) }
        }
        guard parts.count > 1 else { return parts }
        var out = [parts[0]]
        for p in parts.dropFirst() {
            if out.count > 1, let last = out.last, last.count + p.count + 1 <= limit {
                out[out.count - 1] = last + " " + p
            } else {
                out.append(p)
            }
        }
        return out
    }

    private static func english(_ text: String) -> [String] {
        // At a full stop or a comma with a space after it, or a new line.
        var clauses: [String] = [], word = "", ends = false
        for c in text {
            if c.isWhitespace, ends || c.isNewline {
                clauses.append(word)
                word = ""
            } else {
                word.append(c)
            }
            if !c.isWhitespace { ends = ".!?,;:…".contains(c) || (ends && "\"'”’)".contains(c)) }
        }
        clauses.append(word)
        var out: [String] = [], now = "", made = 0.0, play = 0.0
        func add(_ s: String) {
            let long = Double(s.count) / 16
            made += 0.7 * long
            play = max(play, made) + long
            out.append(s)
        }
        for clause in clauses {
            // One without a comma for very long is cut between words.
            for c in cut(clause.trimmingCharacters(in: .whitespaces), 200) where !c.isEmpty {
                let one = c.trimmingCharacters(in: .whitespaces)
                let room = play == 0 ? 55 : max(40, min(110, Int((play - made) * 16 / 0.7)))
                let both = now.isEmpty ? one : now + " " + one
                // A word or two isn't left alone.
                if now.count >= 12, one.count >= 12, both.count > room { add(now); now = one } else { now = both }
            }
        }
        if !now.isEmpty { add(now) }
        return out
    }

    /// A stretch with no spaces that's too long on its own (Thai is written
    /// without them), in pieces that end at a word.
    private static func cut(_ s: String, _ limit: Int) -> [String] {
        guard s.count > limit else { return [s] }
        var ends: [String.Index] = []
        s.enumerateSubstrings(in: s.startIndex..., options: [.byWords, .substringNotRequired]) { _, _, whole, _ in
            ends.append(whole.upperBound)
        }
        ends.append(s.endIndex)
        var out: [String] = [], from = s.startIndex
        while from < s.endIndex {
            let most = s.index(from, offsetBy: limit, limitedBy: s.endIndex) ?? s.endIndex
            let to = ends.last { $0 > from && $0 <= most } ?? most
            out.append(String(s[from..<to]))
            from = to
        }
        return out
    }

    /// A talk is starting: wakes the server's voices, so the first line
    /// doesn't wait for them to load.
    static func warm(_ langs: [String]) {
        let want = ["en", "th"].filter { langs.contains($0) }.map { $0 == "en" ? "en2" : $0 }
        guard !want.isEmpty else { return }
        Task.detached(priority: .utility) {
            _ = try? await LuminaAPI.request("GET", "api/speak", query: ["warm": want.joined(separator: ",")],
                                             token: nil, timeout: 20)
        }
    }

    /// One piece as a WAV. Signed-in people only.
    static func audio(_ text: String, voice: Voice, speed: Double, token: String) async throws -> Data {
        try await LuminaAPI.request("POST", "api/speak",
                                    body: ["text": text, "voice": voice.id, "speed": speed],
                                    token: token, timeout: 14 + Double(text.count) * 0.07)
    }
}

/// Reads aloud in natural voices, piece by piece, fetching the next one
/// while this one plays.
@MainActor
final class CloudSpeaker: NSObject {
    private var work: Task<Void, Never>?
    private var player: AVAudioPlayer?
    private var playing: CheckedContinuation<Bool, Never>?
    private var paused = false

    /// `done` is called once, unless `stop` came first, with what's still to
    /// be read: nothing when it all played, otherwise the rest, for the
    /// phone's own voice.
    func speak(_ lines: [CloudVoice.Line], speed: Double, volume: Double,
               token: @escaping () async -> String?, done: @escaping ([CloudVoice.Line]) -> Void) {
        stop()
        let pieces = lines.flatMap { l in
            CloudVoice.pieces(l.text, lang: l.voice.lang).map { CloudVoice.Line(text: $0, voice: l.voice) }
        }
        func fetch(_ i: Int) -> Task<Data?, Never> {
            Task {
                guard let t = await token() else { return nil }
                return try? await CloudVoice.audio(pieces[i].text, voice: pieces[i].voice, speed: speed, token: t)
            }
        }
        work = Task { [weak self] in
            var coming: [Task<Data?, Never>] = []
            defer { coming.forEach { $0.cancel() } }
            for i in pieces.indices {
                // The next three are asked for early, so the server never waits.
                while coming.count < pieces.count, coming.count <= i + 3 { coming.append(fetch(coming.count)) }
                let data = await coming[i].value
                if Task.isCancelled { return }
                var played = false
                if let data, let self { played = await self.play(data, volume: volume) }
                if Task.isCancelled { return }
                guard played else {
                    if data == nil { CloudVoice.resting[pieces[i].voice.lang] = Date().addingTimeInterval(60) }
                    done(Array(pieces[i...]))
                    return
                }
            }
            done([])
        }
    }

    private func play(_ data: Data, volume: Double) async -> Bool {
        guard let p = try? AVAudioPlayer(data: data) else { return false }
        p.delegate = self
        p.volume = Float(min(1, max(0.2, volume)))
        player = p
        return await withCheckedContinuation { c in
            playing = c
            if !paused, !p.play() { ended(false) }
        }
    }

    private func ended(_ ok: Bool) {
        let c = playing
        playing = nil
        c?.resume(returning: ok)
    }

    private func ended(_ id: ObjectIdentifier, _ ok: Bool) {
        guard let player, ObjectIdentifier(player) == id else { return }
        ended(ok)
    }

    func pause() {
        paused = true
        player?.pause()
    }

    func resume() {
        guard paused else { return }
        paused = false
        if let player, playing != nil, !player.play() { ended(false) }
    }

    func stop() {
        work?.cancel()
        work = nil
        player?.stop()
        player = nil
        paused = false
        ended(false)
    }
}

extension CloudSpeaker: AVAudioPlayerDelegate {
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        let id = ObjectIdentifier(player)
        Task { @MainActor in self.ended(id, flag) }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        let id = ObjectIdentifier(player)
        Task { @MainActor in self.ended(id, false) }
    }
}
