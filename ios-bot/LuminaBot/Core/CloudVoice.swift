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
        Voice(id: "F1", name: "Mia"), Voice(id: "F2", name: "Ivy"), Voice(id: "M1", name: "Leo"),
        Voice(id: "M3", name: "Theo"), Voice(id: "F3", name: "Ruby"), Voice(id: "M2", name: "Max"),
        Voice(id: "M4", name: "Finn"), Voice(id: "M5", name: "Kai"), Voice(id: "F5", name: "Nora"),
        Voice(id: "F4", name: "June"),
    ]
    static let thai: [Voice] = [
        Voice(id: "mali", name: "Mali", lang: "th"), Voice(id: "fah", name: "Fah", lang: "th"),
        Voice(id: "tawan", name: "Tawan", lang: "th"), Voice(id: "nont", name: "Nont", lang: "th"),
        Voice(id: "som", name: "Som", lang: "th"),
    ]
    static func all(_ lang: String) -> [Voice] { lang == "th" ? thai : lang == "en" ? english : [] }

    /// How one of these is saved as a picked voice: "lumina:F1".
    static let prefix = "lumina:"
    static func key(_ v: Voice) -> String { prefix + v.id }

    /// The natural voice for a saved choice, or nil when a phone voice was
    /// picked. With nothing picked, each companion (`index`) gets its own; in
    /// Thai only if the phone has nothing better than its small built-in one.
    static func voice(choice: String?, index: Int, lang: String = "en") -> Voice? {
        let list = all(lang)
        guard !list.isEmpty else { return nil }
        if let choice { return list.first { key($0) == choice } }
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

    /// The server takes about 300 characters at a time. The first sentence
    /// goes alone, so the voice starts sooner; the rest go as many whole
    /// sentences as fit. Thai takes longer to make, so it goes in shorter
    /// pieces, cut at its spaces, or between words where there's none, and
    /// the first one shorter still.
    static func pieces(_ text: String, lang: String = "en") -> [String] {
        let limit = lang == "th" ? 90 : 300
        var sentences: [String] = []
        text.enumerateSubstrings(in: text.startIndex..., options: .bySentences) { s, _, _, _ in
            let t = (s ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { sentences.append(t) }
        }
        // A sentence longer than the limit is cut between words.
        var parts: [String] = []
        func room() -> Int { lang == "th" && parts.isEmpty ? 45 : limit }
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
        let want = ["en", "th"].filter { langs.contains($0) }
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
                                    token: token, timeout: voice.lang == "th" ? 9 : 5)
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
            var next: Task<Data?, Never>? = pieces.isEmpty ? nil : fetch(0)
            for i in pieces.indices {
                let data = await next?.value
                if Task.isCancelled { return }
                next = i + 1 < pieces.count ? fetch(i + 1) : nil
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
