import Observation
import SwiftUI

// The questions before a job and the checklist of a long one, under a reply
// (js/jobs-ui.js on the website). Core/Jobs.swift reads them; this draws them
// and takes the taps.
//
// This file is the same in both apps: ios/Lumina/Views/JobCards.swift and
// ios-bot/LuminaBot/Shared/JobCards.swift. Change both together
// (test/ios-shared.test.js checks).

/// What the cards look like: the chat's theme, or Lumina Code's terminal.
struct JobLook {
    var scale: Double = 1
    var terminal = false

    var text: Color { terminal ? Color(hex: 0xe8e8ec) : Theme.text }
    var soft: Color { terminal ? Color(hex: 0xa3a3ad) : Theme.textSecondary }
    var line: Color { terminal ? Color(hex: 0x3a3a43) : Theme.borderStrong }
    var edge: Color { terminal ? Color(hex: 0x2c2c33) : Theme.edge }
    var fill: Color { terminal ? Color(hex: 0x17171b) : Theme.elevated }
    var onText: Color { terminal ? Color(hex: 0x101013) : Theme.onText }

    func font(_ size: Double, _ weight: Font.Weight = .regular) -> Font {
        .system(size: size * scale, weight: weight, design: terminal ? .monospaced : .default)
    }
    func shape(_ radius: CGFloat) -> RoundedRectangle {
        RoundedRectangle(cornerRadius: terminal ? min(radius, 10) : radius, style: .continuous)
    }
}

private extension View {
    func jobCard(_ look: JobLook) -> some View {
        self
            .padding(14)
            .frame(maxWidth: 520, alignment: .leading)
            .background(look.fill, in: look.shape(18))
            .overlay(look.shape(18).strokeBorder(look.edge, lineWidth: 1))
    }
}

/// What you've picked so far. Kept while the app is open, so a card you
/// scrolled away from still has it.
@MainActor
@Observable
final class JobPicks {
    let list: [JobQuestion]
    var at = 0
    var picks: [[Int]]
    var own: [String]

    private static var open: [String: JobPicks] = [:]

    static func of(_ id: String, _ list: [JobQuestion]) -> JobPicks {
        if let p = open[id], p.list == list { return p }
        let p = JobPicks(list)
        open[id] = p
        return p
    }
    static func forget(_ id: String) { open[id] = nil }

    private init(_ list: [JobQuestion]) {
        self.list = list
        picks = list.map { _ in [] }
        own = list.map { _ in "" }
    }

    var isLast: Bool { at == list.count - 1 }

    func answer(_ i: Int) -> [String] {
        let mine = own[i].trimmingCharacters(in: .whitespacesAndNewlines)
        return picks[i].map { list[i].options[$0].text } + (mine.isEmpty ? [] : [mine])
    }
    var words: String { Jobs.answers(list, list.indices.map(answer)) }

    func tap(_ i: Int) {
        if list[at].many {
            if let k = picks[at].firstIndex(of: i) { picks[at].remove(at: k) } else { picks[at] = (picks[at] + [i]).sorted() }
            return
        }
        picks[at] = [i]
        own[at] = ""
        if !isLast { at += 1 }      // one answer is enough: on to the next question
    }

    func typed(_ text: String) {
        own[at] = text
        if !list[at].many, !text.allSatisfy(\.isWhitespace) { picks[at] = [] }
    }
}

/// The questions, one at a time. `onDone` gets your answers, or nil when you
/// skipped them.
struct AskCard: View {
    let id: String
    let list: [JobQuestion]
    var look = JobLook()
    let onDone: (String?) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var typing: Bool

    private func finish(_ text: String?) {
        typing = false
        JobPicks.forget(id)
        onDone(text)
    }

    private func change(_ act: () -> Void) {
        withAnimation(reduceMotion ? nil : .smooth(duration: 0.22)) { act() }
    }

    private func next(_ p: JobPicks) {
        guard !p.answer(p.at).isEmpty else { return }
        if p.isLast { finish(p.words) } else { change { p.at += 1 } }
    }

    var body: some View {
        let p = JobPicks.of(id, list)
        let x = list[min(p.at, list.count - 1)]
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Text(list.count > 1 ? String(localized: "Question \(p.at + 1) of \(list.count)") : String(localized: "One question"))
                    .monospacedDigit()
                Spacer(minLength: 8)
                Button { finish(nil) } label: {
                    Text("Skip questions").frame(minHeight: 36).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            .font(look.font(13, .medium))
            .foregroundStyle(look.soft)
            .padding(.top, -8)      // the button is taller than its words
            .padding(.bottom, -6)

            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: x.q)
                    .font(look.font(17, .semibold))
                    .foregroundStyle(look.text)
                    .accessibilityAddTraits(.isHeader)
                if x.many { Text("Pick any").font(look.font(13)).foregroundStyle(look.soft) }
            }
            .fixedSize(horizontal: false, vertical: true)

            ForEach(Array(x.options.enumerated()), id: \.offset) { i, o in
                option(o, on: p.picks[p.at].contains(i), many: x.many) { change { p.tap(i) } }
            }

            field(x, p)

            HStack(spacing: 8) {
                if p.at > 0 {
                    Button { typing = false; change { p.at -= 1 } } label: {
                        Text("Back")
                            .font(look.font(15, .semibold))
                            .foregroundStyle(look.text)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .overlay(look.shape(22).strokeBorder(look.line, lineWidth: 1))
                            .contentShape(Rectangle())
                    }
                }
                let ready = !p.answer(p.at).isEmpty
                Button { next(p) } label: {
                    Text(p.isLast ? String(localized: "Send answers") : String(localized: "Next"))
                        .font(look.font(15, .semibold))
                        .foregroundStyle(ready ? look.onText : look.soft)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(ready ? look.text : look.line.opacity(0.5), in: look.shape(22))
                        .contentShape(Rectangle())
                }
                .disabled(!ready)
            }
            .buttonStyle(.plain)
            .padding(.top, 2)
        }
        .jobCard(look)
    }

    private func option(_ o: JobQuestion.Option, on: Bool, many: Bool, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 12) {
                let box = RoundedRectangle(cornerRadius: many ? 6 : 10, style: .continuous)
                ZStack {
                    if on {
                        box.fill(Theme.accent)
                        Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
                    } else {
                        box.strokeBorder(look.line, lineWidth: 1.5)
                    }
                }
                .frame(width: 20, height: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(verbatim: o.text).font(look.font(16, .medium)).foregroundStyle(look.text)
                    if !o.note.isEmpty { Text(verbatim: o.note).font(look.font(14)).foregroundStyle(look.soft) }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(on ? Theme.accent.opacity(0.12) : .clear, in: look.shape(14))
            .overlay(look.shape(14).strokeBorder(on ? Theme.accent.opacity(0.65) : look.line, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func field(_ x: JobQuestion, _ p: JobPicks) -> some View {
        let hint: LocalizedStringKey = x.options.isEmpty ? "Type your answer" : "Or type your own answer"
        return TextField("Your own answer", text: Binding(get: { p.own[p.at] }, set: { p.typed(String($0.prefix(300))) }),
                         prompt: Text(hint).foregroundStyle(look.soft))
            .font(look.font(16))
            .foregroundStyle(look.text)
            .focused($typing)
            .submitLabel(p.isLast ? .send : .next)
            .onSubmit { next(p) }
            .padding(.horizontal, 14)
            .frame(minHeight: 46)
            .overlay(look.shape(14).strokeBorder(typing ? Theme.accent : look.edge, lineWidth: 1))
    }
}

/// What is done and what is left. `onKeep`: "Keep going", while something is.
struct StepsCard: View {
    let steps: [JobStep]
    var live = false
    var look = JobLook()
    var onKeep: (() -> Void)? = nil

    var body: some View {
        let open = Jobs.left(steps).count
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Text("Checklist").fontWeight(.semibold).foregroundStyle(look.text)
                Text(open == 0 ? String(localized: "All done") : String(localized: "\(steps.count - open) of \(steps.count) done"))
                    .monospacedDigit()
                    .foregroundStyle(look.soft)
            }
            .font(look.font(14))

            ForEach(Array(steps.enumerated()), id: \.offset) { _, s in row(s) }

            if open > 0, !live, let onKeep {
                Button(action: onKeep) {
                    Text("Keep going")
                        .font(look.font(15, .semibold))
                        .foregroundStyle(look.text)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .overlay(look.shape(22).strokeBorder(look.line, lineWidth: 1))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.top, 2)
            }
        }
        .jobCard(look)
    }

    private func row(_ s: JobStep) -> some View {
        let now = s.state == .now && live
        return HStack(alignment: .firstTextBaseline, spacing: 11) {
            ZStack {
                if s.state == .done {
                    Circle().fill(Theme.success.opacity(0.2))
                    Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Theme.success)
                } else if now {
                    JobSpinner()
                } else {
                    Circle().strokeBorder(look.line, lineWidth: 1.5)
                }
            }
            .frame(width: 20, height: 20)
            .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5.5 * look.scale }
            Text(verbatim: s.title)
                .font(look.font(15.5, now ? .semibold : .regular))
                .foregroundStyle(s.state == .done ? look.soft : look.text)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: s.title))
        .accessibilityValue(Text(s.state == .done ? "Done" : now ? "Doing now" : "Not done yet"))
    }
}

private struct JobSpinner: View {
    @State private var turning = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle().stroke(Theme.accent.opacity(reduceMotion ? 1 : 0.28), lineWidth: 1.8)
            if !reduceMotion {
                Circle().trim(from: 0, to: 0.28)
                    .stroke(Theme.accent, style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
                    .rotationEffect(.degrees(turning ? 360 : 0))
                    .animation(.linear(duration: 0.9).repeatForever(autoreverses: false), value: turning)
                    .onAppear { turning = true }
            }
        }
        .padding(1)
    }
}

/// Both cards under one reply. `last`: nothing was said after it.
struct JobCards: View {
    let id: String
    var ask: [JobQuestion]?
    var asking = false
    var steps: [JobStep]?
    var live = false
    var last = false
    var look = JobLook()
    /// Sends a message of yours: your answers, or what to keep going with.
    let onSend: (String, JobsLeft?) -> Void

    var body: some View {
        if asking {
            note("Writing a few questions…", icon: "ellipsis")
        } else if let ask {
            if last {
                AskCard(id: id, list: ask, look: look) { text in
                    onSend(text ?? String(localized: "Skip the questions and use your best guess."), nil)
                }
            } else {
                note(ask.count == 1 ? "Asked 1 question" : "Asked \(ask.count) questions", icon: "checkmark")
            }
        }
        if let steps {
            StepsCard(steps: steps, live: live, look: look, onKeep: last ? keep(steps) : nil)
        }
    }

    private func keep(_ steps: [JobStep]) -> (() -> Void)? {
        JobsLeft(steps).map { left in { onSend(left.words, left) } }
    }

    private func note(_ words: LocalizedStringKey, icon: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: icon).font(.system(size: 12, weight: .semibold))
            Text(words)
        }
        .font(look.font(14))
        .foregroundStyle(look.soft)
        .padding(.horizontal, 14)
        .frame(minHeight: 36)
        .background(look.fill, in: Capsule())
        .overlay(Capsule().strokeBorder(look.edge, lineWidth: 1))
    }
}
