import SwiftUI

/// Background jobs: hand Lumi something bigger (research, a comparison,
/// going through your email or docs, a report, a table, slides) and close
/// the app. It works on the Lumina server, asks if it has to, and hands back
/// what it made. Jobs only read: they can't send, buy, book or change anything.
struct JobsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(AccountState.self) private var account
    @Environment(JobStore.self) private var jobs
    @State private var path: [String] = []
    @State private var adding = false

    private var allowed: Bool { jobs.allowed && account.canUse(space: "tasks") }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if jobs.loaded && jobs.jobs.isEmpty {
                    Section { emptyState.listRowBackground(Color.clear) }
                }
                section("Needs you", jobs.waiting)
                section("Working", jobs.active.filter { $0.status != .waiting })
                section("Done", Array(jobs.finished.prefix(40)))
                if let e = jobs.error {
                    Section { Text(verbatim: e).font(.system(size: 13)).foregroundStyle(Theme.danger) }
                        .listRowBackground(Theme.surface)
                }
            }
            .scrollContentBackground(.hidden)
            .background(AmbientBackground())
            .navigationTitle("Jobs")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { adding = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel(Text("New job"))
                        .disabled(!allowed)
                }
            }
            .navigationDestination(for: String.self) { id in JobDetailView(jobID: id) }
            .refreshable { await jobs.load(auth: auth) }
            .sheet(isPresented: $adding) {
                NewJobSheet { id in path = [id] }
                    .presentationDetents([.large]).sheetBackground()
            }
            .task {
                await jobs.load(auth: auth)
                if DemoMode.screen == "job-detail" || DemoMode.screen == "artifact" { path = ["demo-crm"] }
                if DemoMode.screen == "job-new" { adding = true }
            }
            .onChange(of: jobs.openJob) { _, id in
                guard let id else { return }
                path = [id]
                jobs.openJob = nil
            }
        }
        .tint(Theme.accent)
    }

    @ViewBuilder
    private func section(_ title: LocalizedStringKey, _ list: [BotJob]) -> some View {
        if !list.isEmpty {
            Section(title) {
                ForEach(list) { job in
                    NavigationLink(value: job.id) { JobRow(job: job, files: jobs.artifacts(of: job.id).count) }
                        .listRowBackground(Theme.surface)
                }
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            Image(systemName: "briefcase").font(.system(size: 30)).foregroundStyle(Theme.muted)
            Text("Hand Lumi a job").font(.system(size: 17, weight: .semibold))
            Text("Something that takes research or many steps. Lumi keeps working after you close the app and sends you what it made: a doc, a table or slides.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
            if allowed {
                Button("New job") { adding = true }.buttonStyle(PrimaryButtonStyle()).padding(.top, 4)
            } else {
                Text("Background jobs come with Pro.").font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.textSecondary)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 28)
    }
}

private struct JobRow: View {
    let job: BotJob
    let files: Int

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle().fill(job.status == .waiting ? Color(hex: 0xf59e0b).opacity(0.18) : Theme.accent.opacity(0.14))
                Image(systemName: job.icon)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(job.status == .waiting ? Color(hex: 0xf59e0b) : (job.status == .failed ? Theme.danger : Theme.accent))
                    .symbolEffect(.pulse, isActive: job.status == .running || job.status == .queued)
            }
            .frame(width: 36, height: 36)
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: job.title).font(.system(size: 16)).foregroundStyle(Theme.text).lineLimit(1)
                HStack(spacing: 6) {
                    Text(verbatim: job.statusText)
                    if files > 0 { Text(verbatim: "· " + (files == 1 ? String(localized: "1 file") : String(localized: "\(files) files"))) }
                    if job.taskID != nil { Image(systemName: "repeat").accessibilityLabel(Text("Repeats")) }
                }
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
                .lineLimit(1)
            }
            Spacer(minLength: 0)
            Text(job.updatedAt, style: .relative).font(.system(size: 12)).foregroundStyle(Theme.muted)
        }
        .padding(.vertical, 2)
    }
}

// MARK: - A new job

struct NewJobSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(JobStore.self) private var jobs
    @Environment(\.dismiss) private var dismiss
    /// Opens the job once it's started.
    var onStarted: (String) -> Void = { _ in }
    var initialGoal: String = ""

    @State private var goal = ""
    @State private var repeatMode = "once"
    @State private var minutes = 8 * 60
    @State private var quiet = true
    @State private var busy = false
    @State private var error: String? = nil
    @FocusState private var focused: Bool

    private static let examples: [String] = [
        String(localized: "Compare the three best budget mirrorless cameras and make me a table"),
        String(localized: "Research how to start a small football channel and write me a one-page plan"),
        String(localized: "Read my unread email and draft replies to anything that needs one"),
        String(localized: "Make 8 slides on this week's AI news")
    ]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ZStack(alignment: .topLeading) {
                        if goal.isEmpty {
                            Text("What should Lumi get done?")
                                .foregroundStyle(Theme.muted)
                                .padding(.top, 8).padding(.leading, 5)
                        }
                        TextEditor(text: $goal)
                            .focused($focused)
                            .frame(minHeight: 120)
                            .scrollContentBackground(.hidden)
                    }
                    .listRowBackground(Theme.surface)
                } footer: {
                    Text("Say what you want back: a doc, a table or slides. Lumi searches the web and reads your connected apps, but only reads: it never sends, buys, books or changes anything.")
                }

                if goal.isEmpty {
                    Section("Ideas") {
                        ForEach(Self.examples, id: \.self) { ex in
                            Button { goal = ex } label: {
                                Text(verbatim: ex).font(.system(size: 14)).foregroundStyle(Theme.text).multilineTextAlignment(.leading)
                            }
                            .listRowBackground(Theme.surface)
                        }
                    }
                }

                Section {
                    Picker("Run", selection: $repeatMode) {
                        Text("Once, now").tag("once")
                        Text("Every day").tag("daily")
                        Text("Weekdays").tag("weekdays")
                    }
                    .listRowBackground(Theme.surface)
                    if repeatMode != "once" {
                        DatePicker("At", selection: timeBinding, displayedComponents: .hourAndMinute)
                            .listRowBackground(Theme.surface)
                        Toggle(isOn: $quiet) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Only tell me when there's news")
                                Text("A watch: Lumi checks, and stays quiet when nothing changed.")
                                    .font(.system(size: 12)).foregroundStyle(Theme.muted)
                            }
                        }
                        .tint(Theme.accent)
                        .listRowBackground(Theme.surface)
                    }
                } footer: {
                    Text("Each step uses your daily limit, like a message. A job takes up to 20 steps.")
                }

                if let error {
                    Section { Text(verbatim: error).foregroundStyle(Theme.danger).font(.system(size: 13)) }
                        .listRowBackground(Theme.surface)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .navigationTitle("New job")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { start() } label: {
                        if busy { ProgressView() } else { Text(repeatMode == "once" ? "Start" : "Schedule").fontWeight(.semibold) }
                    }
                    .disabled(busy || goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear {
                if goal.isEmpty { goal = initialGoal }
                focused = initialGoal.isEmpty && !DemoMode.isOn
            }
        }
    }

    private var timeBinding: Binding<Date> {
        Binding(get: {
            Calendar.current.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: Date()) ?? Date()
        }, set: { date in
            let c = Calendar.current.dateComponents([.hour, .minute], from: date)
            minutes = (c.hour ?? 0) * 60 + (c.minute ?? 0)
        })
    }

    private func start() {
        let text = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                if repeatMode == "once" {
                    let job = try await jobs.start(goal: text, auth: auth)
                    dismiss()
                    onStarted(job.id)
                } else {
                    let title = String(text.replacingOccurrences(of: "\n", with: " ").prefix(60))
                    try await jobs.scheduleRepeat(goal: text, title: title, schedule: repeatMode, minutes: minutes,
                                                  quiet: quiet, model: "lumina-aurora", auth: auth)
                    dismiss()
                }
            } catch {
                self.error = APIError.describe(error)
            }
        }
    }
}

// MARK: - One job

struct JobDetailView: View {
    @Environment(AuthService.self) private var auth
    @Environment(JobStore.self) private var jobs
    @Environment(\.dismiss) private var dismiss
    let jobID: String

    @State private var answer = ""
    @State private var sending = false
    @State private var confirmDelete = false
    @State private var opened: JobArtifact? = nil

    var body: some View {
        Group {
            if let job = jobs.job(jobID) {
                content(job)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(AmbientBackground())
        .navigationBarTitleDisplayMode(.inline)
        .task { await jobs.loadDetail(jobID, auth: auth) }
        .navigationDestination(item: $opened) { a in ArtifactView(artifact: a) }
    }

    private func content(_ job: BotJob) -> some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Label { Text(verbatim: job.statusText) } icon: { Image(systemName: job.icon) }
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(job.status == .failed ? Theme.danger : Theme.accent)
                    Text(verbatim: job.title).font(.system(size: 20, weight: .semibold)).foregroundStyle(Theme.text)
                    if job.goal != job.title {
                        Text(verbatim: job.goal).font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                    }
                    if job.isActive {
                        ProgressView(value: min(0.95, Double(job.steps) / Double(max(1, job.maxSteps))))
                            .tint(Theme.accent)
                            .padding(.top, 2)
                    }
                }
                .padding(.vertical, 4)
                .listRowBackground(Theme.surface)
            }

            if job.status == .waiting, let q = job.question {
                Section("Lumi asks") {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(verbatim: q).font(.system(size: 15)).foregroundStyle(Theme.text)
                        HStack(spacing: 8) {
                            TextField("Your answer", text: $answer, axis: .vertical)
                                .lineLimit(1...5)
                                .padding(10)
                                .background(RoundedRectangle(cornerRadius: 12).fill(Theme.elevated))
                            Button {
                                let text = answer.trimmingCharacters(in: .whitespacesAndNewlines)
                                sending = true
                                Task {
                                    await jobs.answer(job, text: text, auth: auth)
                                    sending = false
                                    if jobs.error == nil { answer = "" }
                                }
                            } label: {
                                if sending { ProgressView() } else { Image(systemName: "arrow.up.circle.fill").font(.system(size: 28)) }
                            }
                            .disabled(sending || answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            .accessibilityLabel(Text("Send answer"))
                        }
                    }
                    .padding(.vertical, 4)
                    .listRowBackground(Theme.surface)
                }
            }

            if let summary = job.summary, !job.isActive {
                Section("Result") {
                    Text(verbatim: summary).font(.system(size: 15)).foregroundStyle(Theme.text).textSelection(.enabled)
                        .listRowBackground(Theme.surface)
                }
            }
            if let e = job.error, job.status == .failed {
                Section { Text(verbatim: e).font(.system(size: 14)).foregroundStyle(Theme.danger) }
                    .listRowBackground(Theme.surface)
            }

            let files = jobs.artifacts(of: job.id)
            if !files.isEmpty {
                Section("Files") {
                    ForEach(files) { a in
                        Button { opened = a } label: {
                            HStack(spacing: 12) {
                                Image(systemName: a.icon).font(.system(size: 18)).foregroundStyle(Theme.accent).frame(width: 28)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(verbatim: a.title).font(.system(size: 15)).foregroundStyle(Theme.text)
                                    Text(verbatim: a.kindLabel).font(.system(size: 12)).foregroundStyle(Theme.muted)
                                }
                                Spacer()
                                Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.muted)
                            }
                        }
                        .listRowBackground(Theme.surface)
                    }
                }
            }

            let feed = jobs.events[job.id] ?? []
            if !feed.isEmpty {
                Section("What Lumi did") {
                    ForEach(feed.reversed()) { e in
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: e.icon).font(.system(size: 13)).foregroundStyle(Theme.muted).frame(width: 18).padding(.top, 2)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: e.text).font(.system(size: 14)).foregroundStyle(Theme.text).lineLimit(e.kind == "step" ? 6 : 3)
                                Text(e.at, style: .time).font(.system(size: 11)).foregroundStyle(Theme.muted)
                            }
                        }
                        .listRowBackground(Theme.surface)
                    }
                }
            }

            if job.isActive {
                Section {
                    Button(role: .destructive) { Task { await jobs.stop(job, auth: auth) } } label: {
                        Label("Stop this job", systemImage: "stop.circle")
                    }
                    .listRowBackground(Theme.surface)
                } footer: {
                    Text("It runs on Lumina's server, so it keeps going when you close the app. Each step uses your daily limit.")
                }
            }
        }
        .scrollContentBackground(.hidden)
        .refreshable { await jobs.loadDetail(jobID, auth: auth) }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button(role: .destructive) { confirmDelete = true } label: { Label("Delete", systemImage: "trash") }
                } label: { Image(systemName: "ellipsis.circle") }
            }
        }
        .confirmationDialog("Delete this job and its files?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                Task {
                    await jobs.delete(job, auth: auth)
                    if jobs.error == nil { dismiss() }
                }
            }
        }
        .task {
            if DemoMode.screen == "artifact" { opened = jobs.artifacts(of: job.id).first }
        }
    }
}

// MARK: - A file a job made

struct ArtifactView: View {
    @Environment(AuthService.self) private var auth
    @Environment(JobStore.self) private var jobs
    let artifact: JobArtifact

    @State private var text: String? = nil
    @State private var error: String? = nil
    @State private var fileURL: URL? = nil

    var body: some View {
        Group {
            if let text {
                switch artifact.kind {
                case .doc: ScrollView { MarkdownBlocks(text: text).padding(18) }
                case .sheet: SheetGrid(csv: text)
                case .deck: DeckPager(text: text)
                }
            } else if let error {
                Text(verbatim: error).foregroundStyle(Theme.danger).padding()
            } else {
                ProgressView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.background)
        .navigationTitle(Text(verbatim: artifact.title))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if let fileURL {
                    ShareLink(item: fileURL) { Image(systemName: "square.and.arrow.up") }
                        .accessibilityLabel(Text("Share or save"))
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                if let text {
                    Button { UIPasteboard.general.string = text } label: { Image(systemName: "doc.on.doc") }
                        .accessibilityLabel(Text("Copy"))
                }
            }
        }
        .task {
            do {
                let body = try await jobs.body(of: artifact, auth: auth)
                text = body
                fileURL = Self.writeFile(artifact, body: body)
            } catch {
                self.error = APIError.describe(error)
            }
        }
    }

    /// A real file to share or save to Files: .md for docs and decks, .csv
    /// for sheets (Numbers and Excel open it).
    private static func writeFile(_ a: JobArtifact, body: String) -> URL? {
        let safe = a.title.components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>")).joined(separator: "-")
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("artifacts", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(String(safe.prefix(80))).appendingPathExtension(a.fileExtension)
        do { try body.write(to: url, atomically: true, encoding: .utf8); return url } catch { return nil }
    }
}

/// Markdown, block by block: headings, lists, quotes, code and tables, with
/// bold, italics and links inside lines. (SwiftUI's Text only does the inline
/// part on its own.)
struct MarkdownBlocks: View {
    let text: String

    private enum Block: Hashable {
        case heading(Int, String), bullet(String), numbered(String, String), quote(String), code(String), table(String), para(String), rule
    }

    private var blocks: [Block] {
        var out: [Block] = []
        var code: [String]? = nil
        var table: [String] = []
        func flushTable() { if !table.isEmpty { out.append(.table(table.joined(separator: "\n"))); table = [] } }
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") {
                if let c = code { out.append(.code(c.joined(separator: "\n"))); code = nil } else { flushTable(); code = [] }
                continue
            }
            if code != nil { code?.append(raw); continue }
            if line.hasPrefix("|") { table.append(line); continue }
            flushTable()
            if line.isEmpty { continue }
            if line == "---" || line == "***" { out.append(.rule); continue }
            if let m = line.firstMatch(of: #/^(#{1,4})\s+(.*)$/#) { out.append(.heading(m.1.count, String(m.2))); continue }
            if let m = line.firstMatch(of: #/^[-*•]\s+(.*)$/#) { out.append(.bullet(String(m.1))); continue }
            if let m = line.firstMatch(of: #/^(\d+)[.)]\s+(.*)$/#) { out.append(.numbered(String(m.1), String(m.2))); continue }
            if line.hasPrefix(">") { out.append(.quote(String(line.dropFirst()).trimmingCharacters(in: .whitespaces))); continue }
            out.append(.para(line))
        }
        if let c = code { out.append(.code(c.joined(separator: "\n"))) }
        flushTable()
        return out
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                switch b {
                case .heading(let level, let s):
                    inline(s).font(.system(size: level == 1 ? 24 : level == 2 ? 19 : 16, weight: .bold))
                        .padding(.top, level <= 2 ? 6 : 2)
                case .bullet(let s):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text(verbatim: "•"); inline(s) }
                case .numbered(let n, let s):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text(verbatim: n + ".").monospacedDigit(); inline(s) }
                case .quote(let s):
                    inline(s).italic().foregroundStyle(Theme.textSecondary)
                        .padding(.leading, 10)
                        .overlay(alignment: .leading) { Rectangle().fill(Theme.accent).frame(width: 3) }
                case .code(let s):
                    ScrollView(.horizontal) {
                        Text(verbatim: s).font(.system(size: 13, design: .monospaced)).padding(10)
                    }
                    .background(RoundedRectangle(cornerRadius: 10).fill(Theme.codeBackground))
                case .table(let s):
                    SheetGrid(csv: Self.markdownTableToCSV(s), compact: true)
                case .para(let s):
                    inline(s)
                case .rule:
                    Divider()
                }
            }
        }
        .font(.system(size: 16))
        .foregroundStyle(Theme.text)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func inline(_ s: String) -> Text {
        if let a = try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) {
            return Text(a)
        }
        return Text(verbatim: s)
    }

    /// "| a | b |\n|---|---|\n| 1 | 2 |" → CSV rows, without the divider row.
    static func markdownTableToCSV(_ s: String) -> String {
        s.components(separatedBy: "\n").compactMap { line -> String? in
            let cells = line.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "|"))
                .components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
            if cells.allSatisfy({ $0.allSatisfy { "-: ".contains($0) } }) { return nil }
            return cells.map { "\"" + $0.replacingOccurrences(of: "\"", with: "\"\"") + "\"" }.joined(separator: ",")
        }.joined(separator: "\n")
    }
}

/// A CSV as a table you can scroll both ways; the first row is the header.
struct SheetGrid: View {
    let csv: String
    var compact = false

    var body: some View {
        if compact {
            ScrollView(.horizontal) { grid.textSelection(.enabled) }
        } else {
            // A two-way scroll view centres content smaller than itself, so
            // the table gets a frame the size of the screen, from the top left.
            GeometryReader { geo in
                ScrollView([.horizontal, .vertical]) {
                    grid.padding(12).textSelection(.enabled)
                        .frame(minWidth: geo.size.width, minHeight: geo.size.height, alignment: .topLeading)
                }
            }
        }
    }

    private var grid: some View {
        let rows = Self.parse(csv)
        let width = rows.map(\.count).max() ?? 0
        return Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                GridRow {
                    ForEach(0..<width, id: \.self) { c in
                        Text(verbatim: c < row.count ? row[c] : "")
                            .font(.system(size: 14, weight: i == 0 ? .semibold : .regular))
                            .foregroundStyle(Theme.text)
                            .frame(minWidth: 90, maxWidth: 260, alignment: .leading)
                            .padding(.horizontal, 10).padding(.vertical, 8)
                            .background(i == 0 ? Theme.accent.opacity(0.12) : (i % 2 == 0 ? Theme.elevated : Color.clear))
                            .overlay(Rectangle().stroke(Theme.edge, lineWidth: 0.5))
                    }
                }
            }
        }
    }

    /// RFC 4180 enough for what a model writes: quotes, doubled quotes, commas
    /// and line breaks inside quotes.
    static func parse(_ s: String) -> [[String]] {
        var rows: [[String]] = []
        var row: [String] = []
        var field = ""
        var quoted = false
        var chars = Array(s.replacingOccurrences(of: "\r\n", with: "\n"))
        chars.append("\n")
        var i = 0
        while i < chars.count {
            let ch = chars[i]
            if quoted {
                if ch == "\"" {
                    if i + 1 < chars.count && chars[i + 1] == "\"" { field.append("\""); i += 1 } else { quoted = false }
                } else { field.append(ch) }
            } else if ch == "\"" {
                quoted = true
            } else if ch == "," {
                row.append(field); field = ""
            } else if ch == "\n" {
                row.append(field); field = ""
                if !(row.count == 1 && row[0].isEmpty) { rows.append(row) }
                row = []
            } else {
                field.append(ch)
            }
            i += 1
        }
        return rows
    }
}

/// Slides: the deck's Markdown split at lines with only ---, one card a page.
struct DeckPager: View {
    let text: String

    private var slides: [String] {
        text.components(separatedBy: "\n").split { $0.trimmingCharacters(in: .whitespaces) == "---" }
            .map { $0.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    var body: some View {
        let list = slides
        TabView {
            ForEach(Array(list.enumerated()), id: \.offset) { i, s in
                VStack(spacing: 10) {
                    ScrollView {
                        MarkdownBlocks(text: s).padding(22)
                    }
                    .frame(maxWidth: .infinity)
                    .aspectRatio(4.0 / 3.0, contentMode: .fit)
                    .card(radius: 20)
                    Text(verbatim: "\(i + 1) / \(list.count)").font(.system(size: 12).monospacedDigit()).foregroundStyle(Theme.muted)
                }
                .padding(.horizontal, 16)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
    }
}
