import SwiftUI

// The rows that say what Lumina is doing while it answers: "Searched the
// web", "Ran a command 46s". Tap one to see the details.
//
// This file is the same in both apps: ios/Lumina/Views/Activity.swift and
// ios-bot/LuminaBot/Shared/Activity.swift. Change both together
// (test/ios-shared.test.js checks).

/// One thing done for a reply. Saved with the message, so the rows are
/// still there when the chat is opened again.
struct ActivityStep: Codable, Identifiable, Equatable {
    enum Kind: String, Codable { case search, page, command, screen, connector, file, image }
    enum State: String, Codable { case running, waiting, done, failed, denied }

    struct Link: Codable, Equatable {
        var title: String
        var url: String
    }

    var id: String = UUID().uuidString.lowercased()
    var kind: Kind
    var state: State = .running
    /// What it was about: the search, the command, the file's name.
    var subject: String = ""
    /// What came back: a command's output, or why it failed.
    var detail: String? = nil
    var links: [Link]? = nil
    /// Milliseconds since 1970.
    var startedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    /// How long it took; nil until it's over.
    var ms: Int? = nil
    /// Where in the reply it happened: characters of text before it.
    var at: Int = 0

    /// Ends the step now.
    mutating func finish(_ state: State, detail: String? = nil) {
        self.state = state
        if let detail { self.detail = detail }
        ms = max(0, Int(Date().timeIntervalSince1970 * 1000) - Int(startedAt))
    }

    /// The time spent waiting for a tap on Allow doesn't count.
    mutating func restartClock() { startedAt = Int64(Date().timeIntervalSince1970 * 1000) }

    private var fileExtension: String {
        subject.contains(".") ? (subject.components(separatedBy: ".").last ?? "").uppercased() : ""
    }

    /// The row's words. `live` is false once the reply has ended, so a step
    /// cut off by closing the app doesn't look like it's still going.
    func title(live: Bool) -> String {
        let now = live && (state == .running || state == .waiting)
        if !now && (state == .running || state == .waiting) {
            return String(localized: "Stopped before it finished")
        }
        switch kind {
        case .search:
            return now ? String(localized: "Searching the web")
                : state == .failed ? String(localized: "Couldn't search the web") : String(localized: "Searched the web")
        case .page:
            let site = URL(string: links?.first?.url ?? "")?.host?.replacingOccurrences(of: "www.", with: "") ?? String(localized: "the page")
            return now ? String(localized: "Reading \(site)")
                : state == .failed ? String(localized: "Couldn't open \(site)") : String(localized: "Read \(site)")
        case .command:
            if state == .waiting { return String(localized: "Wants to run a command") }
            if state == .denied { return String(localized: "Didn't run the command") }
            return now ? String(localized: "Running a command")
                : state == .failed ? String(localized: "Couldn't run the command") : String(localized: "Ran a command")
        case .screen:
            if state == .denied { return String(localized: "Stopped using the screen") }
            return now ? String(localized: "Using Lumina's computer")
                : state == .failed ? String(localized: "Couldn't finish on the screen") : String(localized: "Used Lumina's computer")
        case .connector:
            let name = subject.isEmpty ? String(localized: "your connectors") : subject
            return now ? String(localized: "Using \(name)") : String(localized: "Used \(name)")
        case .file:
            if state == .failed { return String(localized: "Couldn't make the file") }
            let type = fileExtension
            if type == "PDF" { return now ? String(localized: "Making a PDF") : String(localized: "Made a PDF") }
            return now ? String(localized: "Making a file") : String(localized: "Made a file")
        case .image:
            return now ? String(localized: "Making an image")
                : state == .failed ? String(localized: "Couldn't make the image") : String(localized: "Made an image")
        }
    }

    /// "46s", "1m 12s". Nothing under a second.
    static func time(_ ms: Int) -> String? {
        let s = Int((Double(ms) / 1000).rounded())
        guard s >= 1 else { return nil }
        return s < 60 ? "\(s)s" : "\(s / 60)m \(s % 60)s"
    }

    func elapsed(at now: Date) -> Int { ms ?? max(0, Int(now.timeIntervalSince1970 * 1000) - Int(startedAt)) }
}

extension Array where Element == ActivityStep {
    /// Turns the server's progress on a reply into rows: a web search, and
    /// each connector it used. `at` is how much text the reply has so far.
    mutating func follow(_ status: String, _ info: [String: Any], at: Int) {
        func running(_ kind: ActivityStep.Kind) -> Int? { lastIndex { $0.kind == kind && $0.state == .running } }
        switch status {
        case "searching_web":
            append(ActivityStep(kind: .search, at: at))
        case "search_done":
            guard let i = running(.search) else { return }
            let found = (info["results"] as? [[String: Any]] ?? []).compactMap { r -> ActivityStep.Link? in
                guard let t = r["title"] as? String, let u = r["url"] as? String else { return nil }
                return .init(title: t, url: u)
            }
            self[i].subject = info["query"] as? String ?? ""
            self[i].links = found.isEmpty ? nil : found
            self[i].finish(.done, detail: found.isEmpty && info["results"] != nil ? String(localized: "Nothing found.") : nil)
        case "reading_page":
            let url = info["url"] as? String ?? ""
            append(ActivityStep(kind: .page, links: [.init(title: url, url: url)], at: at))
        case "page_done":
            guard let i = running(.page) else { return }
            if let why = info["error"] as? String { self[i].finish(.failed, detail: why); return }
            let url = info["url"] as? String ?? "", title = info["title"] as? String ?? ""
            self[i].links = [.init(title: title.isEmpty ? url : title, url: url)]
            self[i].finish(.done)
        case "tool":
            append(ActivityStep(kind: .connector, subject: String((info["tool"] as? String ?? "").prefix(80)), at: at))
        case "tool_done":
            if let i = running(.connector) { self[i].finish(.done) }
        case "tools_done":
            end(.done)
        case "upstream_error":
            end(.failed)
        default:
            break
        }
    }

    /// The reply is over: nothing is left running.
    mutating func end(_ state: ActivityStep.State) {
        for i in indices where self[i].ms == nil { self[i].finish(state) }
    }
}

/// Steps that followed each other with nothing said in between, as one row:
/// the step's own words, or "Ran 3 commands". Tap for what was done.
struct ActivityRow: View {
    let steps: [ActivityStep]
    /// The reply is still being written and this is the latest thing in it.
    var live = false
    var startOpen = false

    @State private var open = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var current: ActivityStep? { steps.last }
    private var ticking: Bool { live && current?.state == .running }

    private var title: String {
        guard let current else { return "" }
        if steps.count == 1 || (live && current.ms == nil) { return current.title(live: live) }
        if steps.allSatisfy({ $0.kind == .command && $0.state == .done }) {
            return String(localized: "Ran \(steps.count) commands")
        }
        return String(localized: "Did \(steps.count) things")
    }

    private func time(at now: Date) -> String? {
        guard let current, current.state != .waiting else { return nil }
        if live && current.ms == nil { return ActivityStep.time(current.elapsed(at: now)) }
        return ActivityStep.time(steps.reduce(0) { $0 + ($1.ms ?? 0) })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                withAnimation(reduceMotion ? .easeOut(duration: 0.15) : .smooth(duration: 0.28)) { open.toggle() }
            } label: {
                HStack(spacing: 10) {
                    if live {
                        ActivityDots(moving: current?.state != .waiting && !reduceMotion)
                            .transition(.scale(scale: 0.4).combined(with: .opacity))
                    }
                    Text(verbatim: title)
                        .lineLimit(1)
                        .contentTransition(.opacity)
                    TimelineView(.periodic(from: .now, by: ticking ? 1 : 3600)) { tl in
                        if let t = time(at: tl.date) {
                            Text(verbatim: t).monospacedDigit()
                        }
                    }
                    Image(systemName: "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .rotationEffect(.degrees(open ? 90 : 0))
                }
                .font(.system(size: 15))
                .foregroundStyle(Theme.muted)
                .frame(minHeight: 32)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(Text(open ? "Hides the details" : "Shows the details"))

            if open {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(steps) { ActivityDetail(step: $0, live: live, showsTitle: steps.count > 1) }
                }
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Rectangle().fill(Theme.edge).frame(width: 2) }
                .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: title)
        .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: live)
        .onAppear { if startOpen { open = true } }
    }
}

/// What one step did: the command and its output, a search and what it
/// found, a file's name, or why it didn't work.
private struct ActivityDetail: View {
    let step: ActivityStep
    let live: Bool
    let showsTitle: Bool

    private var links: [(title: String, url: URL)] {
        (step.links ?? []).prefix(6).compactMap { l in
            guard let u = URL(string: l.url), u.scheme == "https" || u.scheme == "http" else { return nil }
            return (title: l.title, url: u)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if showsTitle {
                Text(verbatim: step.title(live: live) + (step.ms.flatMap(ActivityStep.time).map { "  " + $0 } ?? ""))
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.textSecondary)
            }
            if !step.subject.isEmpty && step.kind != .connector {
                Text(verbatim: step.subject)
                    .font(step.kind == .command ? .system(size: 13, design: .monospaced) : .system(size: 14))
                    .foregroundStyle(Theme.text)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(Array(links.enumerated()), id: \.offset) { _, l in
                Link(destination: l.url) {
                    HStack(spacing: 6) {
                        Text(verbatim: l.title).lineLimit(1).foregroundStyle(Theme.accent)
                        Text(verbatim: l.url.host ?? "").lineLimit(1).foregroundStyle(Theme.muted)
                    }
                    .font(.system(size: 13))
                    .frame(minHeight: 24)
                }
            }
            if let detail = step.detail, !detail.isEmpty {
                let text = Text(verbatim: detail)
                    .font(.system(size: 12, design: step.kind == .command ? .monospaced : .default))
                    .foregroundStyle(Theme.textSecondary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Group {
                    // Short output keeps its own height; long output scrolls.
                    if detail.count <= 500 && detail.split(separator: "\n", omittingEmptySubsequences: false).count <= 9 {
                        text
                    } else {
                        ScrollView { text }.frame(height: 170)
                    }
                }
                .padding(10)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.elevated))
            }
        }
    }
}

/// Four small dots that circle and breathe while something is running.
struct ActivityDots: View {
    var moving = true

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !moving)) { tl in
            let t: Double = moving ? tl.date.timeIntervalSinceReferenceDate : 0
            let a = Theme.accent
            let b = Theme.accentSecondary
            Canvas { ctx, size in
                let c = CGPoint(x: size.width / 2, y: size.height / 2)
                let spread: CGFloat = size.width * (0.31 + 0.07 * CGFloat(sin(t * 3.2)))
                for i in 0..<4 {
                    let angle: Double = t * 1.9 + Double(i) * .pi / 2 + .pi / 4
                    let r: CGFloat = size.width * (0.105 + 0.025 * CGFloat(sin(t * 3.2 + Double(i) * 1.6)))
                    let p = CGPoint(x: c.x + CGFloat(cos(angle)) * spread, y: c.y + CGFloat(sin(angle)) * spread)
                    ctx.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)),
                             with: .color(i % 2 == 0 ? a : b))
                }
            }
        }
        .frame(width: 20, height: 20)
        .accessibilityHidden(true)
    }
}
