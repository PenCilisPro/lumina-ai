import SwiftUI

/// A job on your computer, under the message that started it: its steps, the
/// question before anything is changed or deleted, and the result.
struct WorkCard: View {
    let job: WorkJob
    /// The message it belongs to.
    let message: String

    @Environment(ChatStore.self) private var chat
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @State private var open = false

    private var work: ComputerWork { .shared }
    private var thread: String? { chat.threads.first { $0.value.contains { $0.id == message } }?.key }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            header
            if job.live { steps(Array(job.steps.suffix(4)), before: job.steps.count - 4) }
            if let ask = job.ask { question(ask) }
            if let result = job.result {
                Text(verbatim: result)
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.text)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let error = job.error {
                Text(verbatim: WorkJob.plain(error)).font(.system(size: 14)).foregroundStyle(Theme.danger)
            }
            if !job.live && !job.steps.isEmpty { finished }
            buttons
        }
        .padding(14)
        .frame(maxWidth: 360, alignment: .leading)
        .card(radius: 18)
        .task { if job.status == .ready { await work.refresh(auth: auth) } }
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "folder.fill")
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(Theme.accent)
                .frame(width: 38, height: 38)
                .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Theme.accent.opacity(0.14)))
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: WorkJob.plain(job.task))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .lineLimit(5)
                    .fixedSize(horizontal: false, vertical: true)
                Text(verbatim: [state, job.place.map(WorkJob.plain)].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 13, weight: job.ask == nil ? .regular : .semibold))
                    .foregroundStyle(job.status == .failed ? Theme.danger : job.ask == nil ? Theme.muted : Theme.text)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    private var state: String {
        switch job.status {
        case .ready: return String(localized: "Ready to start")
        case .running: return String(localized: "Working")
        case .waiting: return String(localized: "Waiting for your OK")
        case .done: return String(localized: "Done")
        case .failed: return String(localized: "Didn't finish")
        case .stopped: return String(localized: "Stopped")
        }
    }

    // MARK: Steps

    @ViewBuilder
    private func steps(_ list: [WorkJob.Step], before: Int = 0) -> some View {
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: 7) {
                if before > 0 {
                    Text("\(before) steps before this").font(.system(size: 13)).foregroundStyle(Theme.muted).padding(.leading, 24)
                }
                ForEach(list) { s in
                    let bad = ["error", "blocked"].contains(s.status)
                    HStack(alignment: .firstTextBaseline, spacing: 9) {
                        Image(systemName: s.status == "done" ? "checkmark" : s.status == "running" ? "clock" : "xmark")
                            .font(.system(size: 11, weight: .semibold))
                            .frame(width: 15)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(verbatim: words(s)).font(.system(size: 14))
                            if !s.note.isEmpty { Text(verbatim: WorkJob.plain(s.note)).font(.system(size: 12.5)) }
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    .foregroundStyle(bad ? Theme.danger : s.status == "running" ? Theme.text : Theme.textSecondary)
                }
            }
        }
    }

    private func words(_ s: WorkJob.Step) -> String {
        let x = WorkJob.plain(s.what.isEmpty || s.what == "." ? job.place?.components(separatedBy: " · ").first ?? "" : s.what)
        switch s.name {
        case "read_file": return String(localized: "Read \(x)")
        case "write_file": return String(localized: "Write \(x)")
        case "edit_file": return String(localized: "Change \(x)")
        case "list_dir": return String(localized: "Look in \(x)")
        case "glob": return String(localized: "Find \(x)")
        case "grep": return String(localized: "Search for \(x)")
        case "make_document": return String(localized: "Make \(x)")
        case "set_cells": return String(localized: "Change cells in \(x)")
        case "move_file": return String(localized: "Move \(x)")
        case "delete_file": return String(localized: "Delete \(x)")
        case "read_page": return String(localized: "Open \(x)")
        case "web_search": return String(localized: "Look up \(x)")
        default: return WorkJob.plain(s.name)
        }
    }

    private var finished: some View {
        let clean = job.steps.allSatisfy { $0.status == "done" }
        return DisclosureGroup(isExpanded: $open) {
            steps(job.steps).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
        } label: {
            Text(job.steps.count == 1 ? "1 step" : "\(job.steps.count) steps").font(.system(size: 14)).foregroundStyle(Theme.muted)
        }
        .tint(Theme.muted)
        // Something that didn't work is never folded away.
        .onAppear { if !clean { open = true } }
    }

    // MARK: The question

    private func question(_ a: WorkJob.Ask) -> some View {
        let del = a.risk == "delete"
        return VStack(alignment: .leading, spacing: 10) {
            Rectangle().fill(Theme.edge).frame(height: 1)
            Text(verbatim: title(a)).font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.text)
            Text(verbatim: WorkJob.plain(a.detail))
                .font(.system(size: 13, design: .monospaced))
                .foregroundStyle(Theme.text)
                .fixedSize(horizontal: false, vertical: true)
            if !a.preview.isEmpty { preview(a.preview) }
            if del {
                Text("It goes to the Recycle Bin, so you can put it back.").font(.system(size: 13)).foregroundStyle(Theme.muted)
            }
            HStack(spacing: 8) {
                Button(del ? String(localized: "Delete") : String(localized: "Allow")) { answer(.allow) }
                    .buttonStyle(PrimaryButtonStyle(danger: del))
                Button(del ? String(localized: "Keep it") : String(localized: "Don't")) { answer(.deny) }
                    .buttonStyle(GhostButtonStyle())
            }
            if !del {
                Button(a.risk == "search" ? String(localized: "Allow every search in this job") : String(localized: "Allow every change in this job")) { answer(.always) }
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.accent)
                    .frame(minHeight: 36)
            }
        }
    }

    private func title(_ a: WorkJob.Ask) -> String {
        switch a.title {
        case "Delete file": return String(localized: "Delete this file?")
        case "Delete folder": return String(localized: "Delete this folder and everything in it?")
        case "Create file": return String(localized: "Make this file?")
        case "Replace file", "Overwrite file": return String(localized: "Replace this file?")
        case "Edit file": return String(localized: "Change this file?")
        case "Rename": return String(localized: "Rename this?")
        case "Move": return String(localized: "Move this?")
        case "Change cells": return String(localized: "Change these cells?")
        case "Search the web": return String(localized: "Search the web for this?")
        default: return String(localized: "Allow this?")
        }
    }

    private func preview(_ p: String) -> some View {
        var lines = WorkJob.plain(p).components(separatedBy: "\n")
        // All new: just what goes in it.
        let fresh = lines.allSatisfy { $0.hasPrefix("+") || $0.hasPrefix("…") }
        if fresh { lines = lines.map { $0.hasPrefix("+ ") ? String($0.dropFirst(2)) : $0.hasPrefix("+") ? String($0.dropFirst()) : $0 } }
        let changes = !fresh && lines.contains { $0.hasPrefix("+") }
        let text = lines.prefix(60).enumerated().reduce(Text(verbatim: "")) { all, l in
            let line = Text(verbatim: (l.offset == 0 ? "" : "\n") + l.element)
            return all + (changes && l.element.hasPrefix("+") ? line.foregroundColor(Theme.success) : changes && l.element.hasPrefix("-") ? line.foregroundColor(Theme.danger) : line)
        }
        .font(.system(size: 12.5, design: .monospaced))
        return Group {
            if lines.count <= 9 && p.count <= 420 { text.frame(maxWidth: .infinity, alignment: .leading) }
            else { ScrollView { text.frame(maxWidth: .infinity, alignment: .leading) }.frame(height: 190) }
        }
        .foregroundStyle(Theme.textSecondary)
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Theme.background.opacity(0.6)))
    }

    // MARK: Buttons

    @ViewBuilder
    private var buttons: some View {
        switch job.status {
        case .ready: ready
        case .running, .waiting:
            if job.ask == nil {
                Button("Stop") { if let thread { work.stop(message: message, in: thread, chat: chat, auth: auth) } }
                    .buttonStyle(GhostButtonStyle())
            }
        case .failed, .stopped:
            Button("Try again") { Task { await work.refresh(auth: auth); start(work.usual) } }.buttonStyle(GhostButtonStyle())
        case .done: EmptyView()
        }
    }

    @ViewBuilder
    private var ready: some View {
        if work.places.count > 1 {
            Menu {
                ForEach(work.places) { p in Button(p.title) { start(p) } }
            } label: {
                Label("Start in…", systemImage: "chevron.up.chevron.down").font(.system(size: 15, weight: .semibold))
            }
            .frame(minHeight: 42)
        } else if let p = work.places.first {
            Button(String(localized: "Start in \(p.name)")) { start(p) }.buttonStyle(PrimaryButtonStyle())
        } else {
            Text(work.old ? "Your computer needs the newest Lumina for this. Update it there, then check again."
                          : "In the Lumina app on your computer, open Settings, Background & remote. Turn on “Take work from my phone” and add a folder.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Button("Check again") { Task { await work.refresh(auth: auth) } }.buttonStyle(GhostButtonStyle())
        }
    }

    private func start(_ p: ComputerWork.Place?) {
        guard let thread else { return }
        // More than one folder, and none used before: pick one.
        guard p != nil else { chat.edit(message, in: thread) { $0.work?.status = .ready; $0.work?.error = nil }; return }
        work.start(message: message, in: thread, at: p, model: settings.model, chat: chat, auth: auth)
    }
    private func answer(_ a: ComputerWork.Answer) {
        guard let thread else { return }
        Feedback.tap(.medium)
        work.answer(a, message: message, in: thread, chat: chat, auth: auth)
    }
}
