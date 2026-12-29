import Foundation

/// When to answer what you sent. Friends don't answer the first of three
/// texts while you're typing the second, so a reply starts after a short
/// pause, later while you're still typing, and never much later.
/// The same numbers as pauseLeft in js/bot-core.js.
extension ChatStore {
    nonisolated static func pauseLeft(now: Date, first: Date, last: Date, typed: Date, drafting: Bool) -> TimeInterval {
        var until = last.addingTimeInterval(1.2)
        if drafting { until = max(until, typed.addingTimeInterval(2.5)) }
        return max(0, min(until, first.addingTimeInterval(12)).timeIntervalSince(now))
    }

    /// Seconds left before this chat's waiting messages are answered.
    func pauseLeft(_ cid: String, since: Date) -> TimeInterval {
        guard pauses, let last = threads[cid]?.last(where: { $0.queued == true }) else { return 0 }
        return Self.pauseLeft(now: Date(), first: since, last: last.createdAt, typed: typedAt, drafting: draftIn == cid)
    }

    /// What's in the box changed: the next message may be on its way.
    func typing(_ something: Bool, in cid: String) {
        typedAt = Date()
        draftIn = something ? cid : nil
    }

    /// The app is leaving the screen: answer now, while there's time.
    func skipPause() {
        guard let pause else { return }
        pause.cancel()
        self.pause = nil
        runNext(now: true)
    }
}
