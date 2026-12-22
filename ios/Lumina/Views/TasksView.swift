import SwiftUI
import UIKit
import UserNotifications

/// Scheduled (js/tasks.js): tasks Lumina's server runs on a schedule,
/// even when the app is closed, with their results.
struct TasksView: View {
    @Environment(AuthService.self) private var auth
    @Environment(TasksService.self) private var tasks
    @Environment(AppRouter.self) private var router
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account

    @State private var editing: LuminaTask? = DemoMode.screen == "tasks-new" ? LuminaTask() : nil
    @State private var history: LuminaTask?
    @State private var toast: String?
    @State private var confirmDelete: LuminaTask?
    @State private var notifyStatus: UNAuthorizationStatus = .authorized

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if !tasks.loaded {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                } else if let error = tasks.error {
                    failed(error)
                } else if tasks.tasks.isEmpty {
                    banner
                    empty
                } else {
                    banner
                    ForEach(tasks.tasks) { card($0) }
                    Text("\(tasks.tasks.count) of \(tasks.limit) tasks on your plan · Each run uses your daily limit like a chat message.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .frame(maxWidth: .infinity)
                }
            }
            .foregroundStyle(Theme.text)
            .padding(16)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await tasks.load(auth: auth) }
        .overlay(alignment: .bottom) {
            if let toast {
                Text(verbatim: toast)
                    .font(.system(size: 14, weight: .medium))
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .glass(Capsule(), tint: 0.8)
                    .padding(.bottom, 12)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .sheet(item: $editing) { t in
            TaskEditor(task: t) { msg in show(msg) }
                .environment(auth).environment(tasks).environment(router)
                .environment(settings).environment(account)
                .themedSheet()
        }
        .sheet(item: $history) { t in
            TaskHistorySheet(task: t)
                .environment(auth).environment(tasks).environment(router)
                .presentationDetents([.medium, .large])
                .themedSheet()
        }
        .confirmationDialog("Delete this task?", isPresented: Binding(get: { confirmDelete != nil }, set: { if !$0 { confirmDelete = nil } }),
                            titleVisibility: .visible, presenting: confirmDelete) { t in
            Button("Delete", role: .destructive) {
                Task {
                    do { try await tasks.delete(t, auth: auth) } catch { show(APIError.describe(error)) }
                }
            }
        } message: { t in
            Text("“\(t.title)” and all its results will be deleted.")
        }
        .task {
            notifyStatus = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
            // Mark results as seen once the page has been open a moment.
            try? await Task.sleep(for: .seconds(4))
            await tasks.markSeen(auth: auth)
        }
        .task(id: "poll") {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(20))
                await tasks.load(auth: auth)
            }
        }
    }

    private func show(_ msg: String) {
        withAnimation { toast = msg }
        Task {
            try? await Task.sleep(for: .seconds(3))
            withAnimation { toast = nil }
        }
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Scheduled").font(.system(size: 26, weight: .bold))
                Text("Tasks Lumina runs for you on a schedule, even when the app is closed.")
                    .font(.system(size: 14)).foregroundStyle(Theme.muted)
            }
            Spacer()
            if tasks.loaded && tasks.error == nil && !tasks.tasks.isEmpty {
                Button { editing = LuminaTask() } label: { Label("New task", systemImage: "plus") }
                    .buttonStyle(PrimaryButtonStyle())
            }
        }
    }

    @ViewBuilder private var banner: some View {
        if notifyStatus == .notDetermined {
            HStack(spacing: 12) {
                Image(systemName: "bell").foregroundStyle(Theme.accent)
                Text("Get a notification when a task finishes.")
                    .font(.system(size: 14))
                Spacer()
                Button("Turn on") {
                    tasks.requestNotifications()
                    Task {
                        try? await Task.sleep(for: .seconds(1))
                        notifyStatus = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
                    }
                }
                .buttonStyle(PrimaryButtonStyle())
            }
            .padding(14)
            .card()
        } else if notifyStatus == .denied {
            HStack(spacing: 12) {
                Image(systemName: "bell.slash").foregroundStyle(Theme.muted)
                Text("Notifications are off for Lumina. Turn them on in Settings to hear when a task finishes.")
                    .font(.system(size: 14))
            }
            .padding(14)
            .card()
        }
    }

    private func failed(_ error: String) -> some View {
        VStack(spacing: 12) {
            Text(LocalizedStringKey(tasks.errorCode == "sign_in" ? "Sign in to schedule tasks" : "Scheduled tasks aren't available"))
                .font(.system(size: 20, weight: .semibold))
            Text(verbatim: error).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
            if tasks.errorCode == "plan_required" {
                Button("See plans") { router.upgrade(error) }.buttonStyle(PrimaryButtonStyle())
            } else {
                Button("Try again") { Task { await tasks.load(auth: auth) } }.buttonStyle(GhostButtonStyle())
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 40)
    }

    private var empty: some View {
        VStack(spacing: 14) {
            Image(systemName: "bell").font(.system(size: 32)).foregroundStyle(Theme.gradient)
                .frame(width: 64, height: 64).card(radius: 20)
            Text("Let Lumina work on a schedule").font(.system(size: 20, weight: .semibold))
            Text("Give Lumina a task and a time. It runs on its own, even when the app is closed, and the result is waiting for you here.")
                .multilineTextAlignment(.center).foregroundStyle(Theme.muted)
            VStack(spacing: 8) {
                idea("Morning briefing", "Give me a short briefing on today's most important tech and AI news, with one line on why each matters.", "weekdays", "08:00", true)
                idea("Weekly planner", "Help me plan my week: suggest three priorities, a rough schedule, and one habit to focus on.", "weekly", "18:00", false)
                idea("Daily word", "Teach me one useful, uncommon English word with its meaning, pronunciation and two example sentences.", "daily", "09:00", false)
            }
            Button { editing = LuminaTask() } label: { Label("New task", systemImage: "plus") }
                .buttonStyle(PrimaryButtonStyle())
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 20)
    }

    private func idea(_ title: String, _ prompt: String, _ schedule: String, _ time: String, _ web: Bool) -> some View {
        Button {
            var t = LuminaTask()
            t.title = title
            t.prompt = prompt
            t.schedule = schedule
            t.atTime = time
            t.webSearch = web
            editing = t
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(LocalizedStringKey(title)).font(.system(size: 15, weight: .semibold))
                Text(verbatim: NSLocalizedString(TasksService.scheduleLabels.first { $0.id == schedule }?.label ?? "", comment: "")
                     + " · " + TasksService.clock(time))
                    .font(.system(size: 13)).foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .card(radius: 14)
        }
        .buttonStyle(.plain)
    }

    private func card(_ t: LuminaTask) -> some View {
        let runs = tasks.runsFor(t.id)
        let last = runs.first
        let fresh = runs.filter { !$0.seen && $0.status != "running" }.count
        let status: String = {
            if !t.enabled { return t.schedule == "once" && t.lastRunAt != nil ? String(localized: "Finished") : String(localized: "Paused") }
            if let n = t.nextRunAt { return String(localized: "Next run") + " " + TasksService.relative(n) }
            return String(localized: "Scheduled")
        }()
        return HStack(alignment: .top, spacing: 12) {
            Button { history = t } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: t.title).font(.system(size: 16, weight: .semibold))
                    Text(verbatim: TasksService.describe(t) + " · " + TasksService.modelLabel(t.model) + (t.webSearch ? " · Web" : ""))
                        .font(.system(size: 13)).foregroundStyle(Theme.textSecondary)
                    Text(verbatim: status).font(.system(size: 12)).foregroundStyle(Theme.muted)
                    if let last {
                        HStack(spacing: 5) {
                            if last.status == "running" {
                                ProgressView().controlSize(.mini)
                                Text("Running now…")
                            } else if last.status == "ok" {
                                Image(systemName: "checkmark").foregroundStyle(Theme.success)
                                Text(verbatim: String(localized: "Ran") + " " + TasksService.relative(last.startedAt))
                            } else {
                                Image(systemName: "exclamationmark.circle").foregroundStyle(Theme.danger)
                                Text(verbatim: String(localized: "Failed") + " " + TasksService.relative(last.startedAt))
                            }
                            if fresh > 0 {
                                Text("\(fresh) new").font(.system(size: 11, weight: .bold))
                                    .padding(.horizontal, 6).padding(.vertical, 1)
                                    .background(Capsule().fill(Theme.accent)).foregroundStyle(.white)
                            }
                        }
                        .font(.system(size: 12))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            VStack(alignment: .trailing, spacing: 10) {
                Toggle("", isOn: Binding(get: { t.enabled }, set: { on in
                    Task {
                        do {
                            try await tasks.setEnabled(on, t, auth: auth)
                            show(on ? String(localized: "Task resumed.") : String(localized: "Task paused."))
                        } catch { show(APIError.describe(error)) }
                    }
                }))
                .labelsHidden()
                .tint(Theme.accent)
                HStack(spacing: 14) {
                    Button {
                        Task {
                            do {
                                try await tasks.runNow(t, auth: auth)
                                show(String(localized: "Running within a minute. You'll be notified when it's done."))
                                try? await Task.sleep(for: .seconds(8))
                                await tasks.load(auth: auth)
                            } catch { show(APIError.describe(error)) }
                        }
                    } label: { Image(systemName: "play.fill") }
                    .accessibilityLabel("Run now")
                    Button { editing = t } label: { Image(systemName: "pencil") }
                        .accessibilityLabel("Edit")
                    Button { confirmDelete = t } label: { Image(systemName: "trash") }
                        .accessibilityLabel("Delete")
                }
                .font(.system(size: 15))
                .foregroundStyle(Theme.textSecondary)
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .card()
        .opacity(t.enabled ? 1 : 0.65)
    }
}

/// New task / Edit task.
struct TaskEditor: View {
    @Environment(AuthService.self) private var auth
    @Environment(TasksService.self) private var tasks
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss

    let task: LuminaTask
    let onDone: (String) -> Void

    @State private var t = LuminaTask()
    @State private var time = Date()
    @State private var runAt = Date()
    @State private var minute = "00"
    @State private var error: String?
    @State private var saving = false

    private var editing: Bool { !task.id.isEmpty }

    var body: some View {
        NavigationStack {
            Form {
                Section("Name") {
                    TextField("Morning briefing", text: $t.title, prompt: .hint("Morning briefing"))
                }
                .themedRows()
                Section("What should Lumina do?") {
                    TextField("Summarize today's top AI news in five bullet points.", text: $t.prompt, prompt: .hint("Summarize today's top AI news in five bullet points."), axis: .vertical)
                        .lineLimit(4...10)
                }
                .themedRows()
                Section {
                    Picker("Repeat", selection: $t.schedule) {
                        ForEach(TasksService.scheduleLabels) { Text(LocalizedStringKey($0.label)).tag($0.id) }
                    }
                    if t.schedule == "weekly" {
                        Picker("Day", selection: Binding(get: { t.weekday ?? 1 }, set: { t.weekday = $0 })) {
                            ForEach(0..<7, id: \.self) { Text(verbatim: Calendar.current.weekdaySymbols[$0]).tag($0) }
                        }
                    }
                    if ["daily", "weekdays", "weekly"].contains(t.schedule) {
                        DatePicker("Time", selection: $time, displayedComponents: .hourAndMinute)
                    }
                    if t.schedule == "hourly" {
                        Picker("Minute past the hour", selection: $minute) {
                            ForEach(stride(from: 0, to: 60, by: 5).map { String(format: "%02d", $0) }, id: \.self) {
                                Text(verbatim: ":" + $0).tag($0)
                            }
                        }
                    }
                    if t.schedule == "once" {
                        DatePicker("Date and time", selection: $runAt, in: Date()...)
                    }
                }
                .themedRows()
                Section {
                    Picker("Model", selection: $t.model) {
                        ForEach(models) { m in
                            let locked = !account.canUse(model: m.id)
                            Text(verbatim: m.label + (locked ? " (" + String(localized: "upgrade") + ")" : "")).tag(m.id)
                        }
                    }
                    Toggle("Search the web first", isOn: $t.webSearch)
                } footer: {
                    Text("Times are in your time zone (\(TimeZone.current.identifier)). Lumina can't ask you questions while a task runs, so say exactly what you want.")
                }
                .themedRows()
                if let error {
                    Section { Text(verbatim: error).foregroundStyle(Theme.danger) }
                        .themedRows()
                }
            }
            .themedList()
            .navigationTitle(LocalizedStringKey(editing ? "Edit task" : "New task"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(LocalizedStringKey(editing ? "Save" : "Create task")) { Task { await save() } }
                        .disabled(saving || t.title.trimmingCharacters(in: .whitespaces).isEmpty
                                  || t.prompt.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .onAppear(perform: setUp)
    }

    private var models: [TaskOption] {
        TasksService.modelLabels.filter { m in
            let legacy = m.id == "lumina-aurora-2" || m.id == "lumina-eclipse-3"
            return !legacy || m.id == t.model || settings.showLegacyModels
        }
    }

    private func setUp() {
        t = task
        if t.model.isEmpty {
            t.model = models.first { account.canUse(model: $0.id) }?.id ?? "lumina-flash"
        }
        let p = t.atTime.split(separator: ":").compactMap { Int($0) }
        var c = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        c.hour = p.first ?? 9
        c.minute = p.count > 1 ? p[1] : 0
        time = Calendar.current.date(from: c) ?? Date()
        minute = String(format: "%02d", ((p.count > 1 ? p[1] : 0) / 5) * 5)
        if let r = t.runAt { runAt = r } else {
            var soon = Date().addingTimeInterval(3600)
            soon = Calendar.current.date(bySetting: .minute, value: 0, of: soon) ?? soon
            runAt = soon
        }
    }

    private func save() async {
        saving = true
        error = nil
        defer { saving = false }
        var body: [String: Any] = [
            "title": t.title, "prompt": t.prompt, "model": t.model,
            "web_search": t.webSearch, "schedule": t.schedule, "tz": TimeZone.current.identifier
        ]
        let hm = Calendar.current.dateComponents([.hour, .minute], from: time)
        switch t.schedule {
        case "hourly": body["at_time"] = "00:" + minute
        case "once":
            let f = ISO8601DateFormatter()
            body["run_at"] = f.string(from: runAt)
        default: body["at_time"] = String(format: "%02d:%02d", hm.hour ?? 9, hm.minute ?? 0)
        }
        if t.schedule == "weekly" { body["weekday"] = t.weekday ?? 1 }
        if editing && !task.enabled && t.schedule != "once" { body["enabled"] = false }
        if editing && t.schedule == "once" { body["enabled"] = true }
        do {
            let saved = try await tasks.save(body, id: editing ? task.id : nil, auth: auth)
            dismiss()
            if editing {
                onDone(String(localized: "Task saved."))
            } else {
                onDone(String(localized: "Task created.") + (saved.nextRunAt.map { " " + String(localized: "First run") + " " + TasksService.relative($0) + "." } ?? ""))
                let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
                if status == .notDetermined { tasks.requestNotifications() }
            }
        } catch let e as APIError {
            error = e.message
            if e.code == "plan_required" { dismiss(); router.upgrade(e.message) }
        } catch {
            self.error = APIError.describe(error)
        }
    }
}

/// A task's prompt and its runs.
struct TaskHistorySheet: View {
    @Environment(TasksService.self) private var tasks
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss
    let task: LuminaTask

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(verbatim: TasksService.describe(task) + " · " + TasksService.modelLabel(task.model))
                        .font(.footnote).foregroundStyle(.secondary)
                    Text(verbatim: task.prompt)
                }
                .themedRows()
                Section("Results") {
                    let runs = tasks.runsFor(task.id)
                    if runs.isEmpty {
                        Text(verbatim: String(localized: "No results yet.") + (task.nextRunAt.map { " " + String(localized: "The first run is") + " " + TasksService.relative($0) + "." } ?? ""))
                            .foregroundStyle(.secondary)
                    }
                    ForEach(runs) { r in
                        Button {
                            dismiss()
                            router.sheet = .taskRun(r.id)
                        } label: {
                            HStack(spacing: 10) {
                                if r.status == "running" { ProgressView() }
                                else if r.status == "ok" { Image(systemName: "checkmark.circle").foregroundStyle(Theme.success) }
                                else { Image(systemName: "exclamationmark.circle").foregroundStyle(Theme.danger) }
                                VStack(alignment: .leading) {
                                    Text(verbatim: TasksService.when(r.startedAt))
                                    Text(verbatim: r.status == "running" ? String(localized: "Running…")
                                         : r.status == "ok" ? String(localized: "View result") : (r.error ?? String(localized: "Failed")))
                                        .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                                }
                                Spacer()
                                if !r.seen && r.status != "running" { Circle().fill(Theme.accent).frame(width: 8, height: 8) }
                            }
                        }
                        .disabled(r.status == "running")
                    }
                }
                .themedRows()
            }
            .themedList()
            .navigationTitle(task.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
    }
}

/// One run's result: Copy, or Continue in chat.
struct TaskRunSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(TasksService.self) private var tasks
    @Environment(ConversationStore.self) private var store
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss
    let runID: String

    @State private var run: TaskRun?
    @State private var error: String?
    @State private var copied = 0

    private var task: LuminaTask? { run.flatMap { r in tasks.tasks.first { $0.id == r.taskID } } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let error {
                        Text(verbatim: error).foregroundStyle(Theme.muted)
                    } else if let run {
                        Text(verbatim: TasksService.when(run.startedAt) + (task.map { " · " + TasksService.modelLabel($0.model) } ?? ""))
                            .font(.footnote).foregroundStyle(Theme.muted)
                        if run.status == "error" {
                            ErrorCard(error: ReplyError(title: String(localized: "This run failed."), detail: run.error ?? ""))
                        } else {
                            MarkdownText(run.output ?? "")
                                .font(.system(size: 16))
                                .lineSpacing(6)
                                .foregroundStyle(Theme.text)
                            HStack {
                                Button {
                                    UIPasteboard.general.string = run.output ?? ""
                                    copied += 1
                                } label: { Label(LocalizedStringKey(copied > 0 ? "Copied" : "Copy"), systemImage: "doc.on.doc") }
                                .buttonStyle(GhostButtonStyle())
                                Button { continueInChat(run) } label: { Label("Continue in chat", systemImage: "bubble.left") }
                                    .buttonStyle(PrimaryButtonStyle())
                            }
                        }
                    } else {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                    }
                }
                .padding(18)
            }
            .background { Theme.background.ignoresSafeArea() }
            .navigationTitle(task?.title ?? String(localized: "Result"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
        .task {
            do { run = try await tasks.run(runID, auth: auth) } catch { self.error = APIError.describe(error) }
        }
    }

    private func continueInChat(_ run: TaskRun) {
        let t = task
        let id = store.openTaskRun(id: run.id, title: t?.title ?? String(localized: "Scheduled task"),
                                   prompt: t?.prompt ?? "", model: t?.model ?? "lumina-flash",
                                   output: run.output ?? "", at: run.startedAt)
        dismiss()
        router.tab = .chat
        router.chatID = id
    }
}
