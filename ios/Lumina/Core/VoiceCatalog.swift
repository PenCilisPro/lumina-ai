import AVFoundation
import Foundation

/// The phone's list of speech voices, read once and kept.
///
/// `AVSpeechSynthesisVoice.speechVoices()` loads every installed voice the
/// first time it's called, which can hold the main thread for a second or
/// more (it froze the voice picker in testing). The app reads the list in
/// the background at launch, and everything else uses this copy.
enum VoiceCatalog {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var cached: [AVSpeechSynthesisVoice]?

    /// The voices, from the copy when there is one.
    static func all() -> [AVSpeechSynthesisVoice] {
        lock.lock(); defer { lock.unlock() }
        if let cached { return cached }
        let v = AVSpeechSynthesisVoice.speechVoices()
        cached = v
        return v
    }

    /// Reads the list off the main thread so the first call is instant.
    static func warm() {
        Task.detached(priority: .utility) { _ = all() }
    }

    /// Voices can be downloaded while the app runs: read the list again.
    static func refresh() {
        Task.detached(priority: .utility) {
            let v = AVSpeechSynthesisVoice.speechVoices()
            lock.lock(); cached = v; lock.unlock()
        }
    }
}
