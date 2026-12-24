import AVFoundation

/// Lumina's own natural voices, the ones the website uses: English only,
/// made by /api/speak on Lumina's server. Thai, other languages and anything
/// the server can't deliver are read by the phone's own voices.
enum CloudVoice {
    struct Voice: Identifiable, Equatable {
        let id: String
        let name: String
    }

    /// The same ten as js/tts.js.
    static let all: [Voice] = [
        Voice(id: "F1", name: "Mia"), Voice(id: "F2", name: "Ivy"), Voice(id: "F3", name: "Ruby"),
        Voice(id: "F4", name: "June"), Voice(id: "F5", name: "Nora"), Voice(id: "M1", name: "Leo"),
        Voice(id: "M2", name: "Max"), Voice(id: "M3", name: "Theo"), Voice(id: "M4", name: "Finn"),
        Voice(id: "M5", name: "Kai"),
    ]

    /// How one of these is saved as a picked voice: "lumina:F1".
    static let prefix = "lumina:"
    static func key(_ v: Voice) -> String { prefix + v.id }

    /// The natural voice for a saved choice, or nil when a phone voice was
    /// picked. With nothing picked, each companion (`index`) gets its own.
    static func voice(choice: String?, index: Int) -> Voice? {
        guard let choice else { return all[abs(index) % all.count] }
        return all.first { key($0) == choice }
    }

    /// The server reads no Thai.
    static func canRead(_ text: String) -> Bool {
        !text.unicodeScalars.contains { (0x0E00...0x0E7F).contains($0.value) }
    }

    /// The server takes about 300 characters at a time. The first sentence
    /// goes alone, so the voice starts sooner; the rest go as many whole
    /// sentences as fit.
    static func pieces(_ text: String, limit: Int = 300) -> [String] {
        var sentences: [String] = []
        text.enumerateSubstrings(in: text.startIndex..., options: .bySentences) { s, _, _, _ in
            let t = (s ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { sentences.append(t) }
        }
        // A sentence longer than the limit is cut between words.
        var parts: [String] = []
        for s in sentences {
            var line = ""
            for word in s.split(separator: " ") {
                let w = String(word.prefix(limit))
                if !line.isEmpty, line.count + w.count + 1 > limit { parts.append(line); line = "" }
                line += line.isEmpty ? w : " " + w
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

    /// One piece as a WAV. Signed-in people only.
    static func audio(_ text: String, voice: Voice, speed: Double, token: String) async throws -> Data {
        try await LuminaAPI.request("POST", "api/speak",
                                    body: ["text": text, "voice": voice.id, "speed": speed],
                                    token: token, timeout: 6)
    }
}

/// Reads a text in a natural voice, piece by piece, fetching the next one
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
    func speak(_ text: String, voice: CloudVoice.Voice, speed: Double, volume: Double,
               token: @escaping () async -> String?, done: @escaping (String) -> Void) {
        stop()
        let pieces = CloudVoice.pieces(text)
        func fetch(_ i: Int) -> Task<Data?, Never> {
            Task {
                guard let t = await token() else { return nil }
                return try? await CloudVoice.audio(pieces[i], voice: voice, speed: speed, token: t)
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
                    done(pieces[i...].joined(separator: " "))
                    return
                }
            }
            done("")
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
