import AppIntents
import SwiftUI
import UserNotifications

/// The pages of You (Settings). The path lives in NavState, above the
/// screen that rebuilds when the theme changes.
enum SettingsPage: String, Hashable {
    case account, model, memory, checkin, look, sound, voices, device, lock, siri, about

    /// Screenshot mode opens a page (settings-sound, settings-voices …).
    static var demoPath: [SettingsPage] {
        switch DemoMode.screen {
        case "settings-bottom": return [.account]
        case "settings-device": return [.device]
        case "settings-sound": return [.sound]
        case "settings-voices": return [.sound, .voices]
        case "settings-look", "theme-demo": return [.look]
        case "settings-siri": return [.siri]
        case "settings-checkin": return [.checkin]
        case "settings-memory": return [.memory]
        case "settings-model": return [.model]
        case "settings-about": return [.about]
        case "settings-lock": return [.lock]
        default: return []
        }
    }
}

/// You: a profile card, then grouped rows like Claude Duet's Settings, each
/// opening a page: account, companion, model, memory, check-in, look,
/// voice and sound, iPhone access, Siri, about.
struct SettingsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(CompanionStore.self) private var companions
    @Environment(ChatStore.self) private var chat
    @Environment(DeviceStore.self) private var device
    @Environment(NavState.self) private var nav
    @Environment(MemoryStore.self) private var memory

    @State private var showCompanions = false
    @State private var confirmDelete = false
    @State private var deleteError: String? = nil
    @State private var notificationsOff = false
    @State private var sampler = VoiceSampler()
    /// Bumped when a voice is picked, so the Voice row shows the new name.
    @State private var voiceRefresh = 0

    /// "Mia · Natural" or "Ava · Premium": the voice your companion speaks
    /// English with.
    private var voiceText: String {
        if let v = VoiceCall.natural(as: companions.active.id, language: "en") { return v.name + " · " + String(localized: "Natural") }
        guard let v = VoiceCall.voice(as: companions.active.id, language: "en") else { return "—" }
        let quality: String
        switch v.quality {
        case .premium: quality = String(localized: "Premium")
        case .enhanced: quality = String(localized: "Enhanced")
        default: quality = String(localized: "Standard")
        }
        return "\(v.name) · \(quality)"
    }

    /// The check-in written for the next time, when it's for this companion.
    private var checkInDraft: String? {
        let s = DailyCheckIn.state
        guard s.companionID == companions.active.id,
              s.slot == DailyCheckIn.nextSlot(minutes: settings.checkInMinutes) else { return nil }
        return s.text
    }

    /// "1.2 (build 3)", so two builds of the same version can be told apart.
    private var appVersion: String {
        let info = Bundle.main.infoDictionary ?? [:]
        let version = info["CFBundleShortVersionString"] as? String ?? "?"
        let build = info["CFBundleVersion"] as? String ?? "?"
        return "\(version) (build \(build))"
    }

    /// "On · 6 saved", "Off"
    private var memorySummary: String {
        guard memory.isOn else { return String(localized: "Off") }
        return memory.items.isEmpty ? String(localized: "On") : String(localized: "On · \(memory.items.count) saved")
    }

    /// "1.00×", "0.85×"
    private var speedText: String {
        String(format: "%.2f×", settings.voiceSpeed)
    }

    /// "8:00 AM", "Off"
    private var checkInSummary: String {
        settings.checkInOn ? BotSettings.timeText(settings.checkInMinutes) : String(localized: "Off")
    }

    private var themeName: String {
        BotSettings.themes.first { $0.id == settings.theme }?.name ?? ""
    }

    /// "Pro · 12% used today"
    private var planSummary: String {
        account.planInfo.label + (account.usedPercent.map { " · \($0)% " + String(localized: "used today") } ?? "")
    }

    var body: some View {
        @Bindable var nav = nav
        // Kept in NavState (above the theme rebuild), so changing the theme
        // leaves you on Appearance.
        NavigationStack(path: $nav.settingsPath) {
            Form {
                Group {
                // The profile card: your name and plan. It opens Account.
                Section {
                    NavigationLink(value: SettingsPage.account) { profileCard }
                }
                Section {
                    Button { showCompanions = true } label: {
                        HStack(spacing: 16) {
                            AvatarView(companion: companions.active, mood: .idle, size: 28, animate: false)
                                .frame(width: 26)
                            Text("Companion").foregroundStyle(Theme.text)
                            Spacer(minLength: 8)
                            Text(verbatim: companions.active.name).foregroundStyle(Theme.muted).lineLimit(1)
                            chevron
                        }
                        .padding(.vertical, 5)
                        .contentShape(Rectangle())
                    }
                    NavigationLink(value: SettingsPage.model) {
                        row("Model", icon: "cpu", value: settings.modelInfo.shortName)
                    }
                    // Hidden until the account's memory table answers.
                    if memory.isAvailable {
                        NavigationLink(value: SettingsPage.memory) { row("Memory", icon: "lightbulb", value: memorySummary) }
                    }
                    NavigationLink(value: SettingsPage.checkin) {
                        row("Daily check-in", icon: "bubble.left.and.text.bubble.right", value: checkInSummary)
                    }
                }
                Section {
                    NavigationLink(value: SettingsPage.look) { row("Appearance", icon: "paintpalette", value: themeName) }
                    NavigationLink(value: SettingsPage.sound) { row("Voice and sound", icon: "waveform", value: nil) }
                    NavigationLink(value: SettingsPage.device) { row("iPhone access", icon: "iphone", value: nil) }
                    NavigationLink(value: SettingsPage.lock) {
                        row(LocalizedStringKey(AppLock.shared.title), icon: AppLock.shared.icon,
                            value: AppLock.shared.isOn ? String(localized: "On") : String(localized: "Off"))
                    }
                    NavigationLink(value: SettingsPage.siri) { row("Siri and Action Button", icon: "mic", value: nil) }
                }
                Section {
                    NavigationLink(value: SettingsPage.about) { row("About", icon: "info.circle", value: appVersion) }
                }
                }
                .themedRows()
            }
            .scrollContentBackground(.hidden)
            .background(AmbientBackground())
            .navigationTitle("You")
            .navigationBarTitleDisplayMode(.large)
            .navigationDestination(for: SettingsPage.self) { page in
                Group {
                    switch page {
                    case .account: accountPage
                    case .model: modelPage
                    case .memory: MemorySettings()
                    case .checkin: checkInPage
                    case .look: lookPage
                    case .sound: soundPage
                    case .voices:
                        VoicePickerView(companion: companions.active,
                                        onChange: { voiceRefresh += 1 })
                    case .device: devicePage
                    case .lock: LockSettings(changed: { DailyCheckIn.lockChanged(companion: companions.active) })
                    case .siri: siriPage
                    case .about: aboutPage
                    }
                }
            }
            .sheet(isPresented: $showCompanions) { CompanionsView().sheetBackground() }
            .confirmationDialog("Delete your Lumina account?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete account", role: .destructive) {
                    Task {
                        do {
                            try await auth.deleteAccount()
                            chat.clearAll()
                            account.clear()
                        } catch {
                            deleteError = APIError.describe(error)
                        }
                    }
                }
            } message: {
                Text("This deletes your Lumina account everywhere, including the website and the main Lumina app. It can't be undone.")
            }
            .task { await memory.refresh(auth: auth) }
            .task {
                guard !DemoMode.isOn else { return }
                let s = await UNUserNotificationCenter.current().notificationSettings()
                notificationsOff = s.authorizationStatus == .denied
            }
        }
        .tint(Theme.accent)
    }

    // MARK: - Rows

    /// Your initial, name and plan, with a chevron to Account.
    private var profileCard: some View {
        HStack(spacing: 14) {
            Text(verbatim: String(auth.displayName.prefix(1)).uppercased())
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Theme.text)
                .frame(width: 44, height: 44)
                .background(Circle().fill(Theme.text.opacity(Theme.isDark ? 0.14 : 0.08)))
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: auth.displayName)
                    .font(.system(size: 18, weight: .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Text(verbatim: planSummary)
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            }
        }
        .padding(.vertical, 6)
    }

    /// A row in Claude Duet's style: an outline icon in the text color (white
    /// in dark themes, near-black in Light), the name, then the value.
    private func row(_ title: LocalizedStringKey, icon: String, value: String?) -> some View {
        HStack(spacing: 16) {
            rowIcon(icon)
            Text(title).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            if let value { Text(verbatim: value).foregroundStyle(Theme.muted).lineLimit(1) }
        }
        .padding(.vertical, 5)
    }

    private func rowIcon(_ name: String) -> some View {
        Image(systemName: name)
            .font(.system(size: 19, weight: .regular))
            .foregroundStyle(Theme.text)
            .frame(width: 26)
            .accessibilityHidden(true)
    }

    /// A setting's name with its outline icon in the text color, for toggles,
    /// pickers and buttons (their own labels would take the accent).
    private func mono(_ title: LocalizedStringKey, _ icon: String) -> some View {
        HStack(spacing: 16) {
            rowIcon(icon)
            Text(title).foregroundStyle(Theme.text)
        }
    }

    private var chevron: some View {
        Image(systemName: "chevron.right")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Theme.muted.opacity(0.7))
            .accessibilityHidden(true)
    }

    /// The pages below share the list's look.
    private func page<C: View>(_ title: LocalizedStringKey, @ViewBuilder _ content: () -> C) -> some View {
        Form { Group { content() }.themedRows() }
            .scrollContentBackground(.hidden)
            .background(AmbientBackground())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
    }

    // MARK: - Pages

    private var accountPage: some View {
        page("Account") {
            Section {
                LabeledContent("Signed in as", value: auth.email)
                LabeledContent("Plan", value: planSummary)
            }
            Section {
                Button("Clear all chats", role: .destructive) { chat.clearAll() }
                Button("Sign out") {
                    Task {
                        chat.stop()
                        await auth.signOut()
                        account.clear()
                    }
                }
                Button("Delete account", role: .destructive) { confirmDelete = true }
                if let deleteError {
                    Text(verbatim: deleteError).font(.system(size: 13)).foregroundStyle(Theme.danger)
                }
            }
        }
    }

    private var modelPage: some View {
        @Bindable var settings = settings
        return page("Model") {
            Section {
                Picker("Model", selection: $settings.model) {
                    ForEach(BotSettings.models) { m in
                        Text(verbatim: m.shortName + (account.canUse(model: m.id) ? "" : " · Pro")).tag(m.id)
                    }
                }
                .pickerStyle(.inline)
                .labelsHidden()
                .onChange(of: settings.model) { old, new in
                    if !account.canUse(model: new) { settings.model = old }
                }
            } footer: {
                Text(verbatim: settings.modelInfo.summary + ". " + String(localized: "Flash is quick and on the free plan; bigger models need Pro and use your daily limit faster."))
            }
        }
    }

    private var checkInPage: some View {
        @Bindable var settings = settings
        return page("Daily check-in") {
            Section {
                Toggle(isOn: $settings.checkInOn) {
                    mono("Daily check-in", "bubble.left.and.text.bubble.right")
                }
                if settings.checkInOn {
                    DatePicker("Time", selection: timeBinding(\.checkInMinutes), displayedComponents: .hourAndMinute)
                    CheckInPreview(companion: companions.active,
                                   text: checkInDraft,
                                   time: BotSettings.timeText(settings.checkInMinutes),
                                   status: DailyCheckIn.statusLine(settings: settings, companion: companions.active))
                }
            } footer: {
                if notificationsOff {
                    Text("Notifications are off for Lumina Bot. Turn them on in the iPhone's Settings app to get check-ins.")
                } else {
                    Text("Once a day at most, \(companions.active.name) texts you first, using what Lumina remembers about you, your list and your calendar. If there's nothing worth saying, it skips the day. It also skips a day you've just talked, and stops after three you didn't open.")
                }
            }
            .onChange(of: settings.checkInOn) { _, _ in reschedule() }
            .onChange(of: settings.checkInMinutes) { _, _ in reschedule() }
        }
    }

    private var lookPage: some View {
        page("Appearance") {
            Section {
                Picker("Theme", selection: Binding(get: { settings.theme }, set: { settings.theme = $0 })) {
                    ForEach(BotSettings.themes, id: \.id) { t in Text(verbatim: t.name).tag(t.id) }
                }
                .pickerStyle(.segmented)
            } header: {
                Text("Theme")
            }
            Section {
                HStack(spacing: 14) {
                    ForEach(Theme.accents, id: \.id) { a in
                        Button {
                            settings.accent = a.id
                        } label: {
                            Circle()
                                .fill(LinearGradient(colors: [Color(hex: a.a), Color(hex: a.b)],
                                                     startPoint: .topLeading, endPoint: .bottomTrailing))
                                .frame(width: 30, height: 30)
                                .overlay(Circle().strokeBorder(Theme.text, lineWidth: settings.accent == a.id ? 2.5 : 0))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Text(verbatim: a.name))
                        .accessibilityAddTraits(settings.accent == a.id ? .isSelected : [])
                    }
                }
                .padding(.vertical, 4)
            } header: {
                Text("Accent color")
            }
            Section {
                AppIconPicker()
            } header: {
                Text("App icon")
            } footer: {
                Text("How Lumina Bot looks on your Home Screen.")
            }
        }
        .task {
            // Screenshot mode: record a theme change; Appearance should stay open.
            guard DemoMode.screen == "theme-demo", !DemoMode.themeDemoDone else { return }
            try? await Task.sleep(for: .seconds(1.8))
            DemoMode.themeDemoDone = true
            settings.theme = "light"
        }
    }

    private var soundPage: some View {
        @Bindable var settings = settings
        return page("Voice and sound") {
            if NewerSpeech.possible { newerSpeech }
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        mono("Voice speed", "hare")
                        Spacer()
                        Text(verbatim: speedText).foregroundStyle(Theme.muted).monospacedDigit()
                    }
                    Slider(value: $settings.voiceSpeed, in: 0.7...1.3, step: 0.05)
                }
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        mono("Voice volume", "speaker.wave.2")
                        Spacer()
                        Text(verbatim: "\(Int((settings.voiceVolume * 100).rounded()))%").foregroundStyle(Theme.muted).monospacedDigit()
                    }
                    Slider(value: $settings.voiceVolume, in: 0.2...1, step: 0.05)
                }
                NavigationLink(value: SettingsPage.voices) {
                    HStack {
                        mono("Voice", "waveform")
                        Spacer()
                        Text(verbatim: voiceText).foregroundStyle(Theme.muted)
                            .id(voiceRefresh)
                    }
                }
                Button {
                    let auth = auth
                    sampler.play(companions.active, thai: settings.isThaiCall,
                                 speed: settings.voiceSpeed, volume: settings.voiceVolume,
                                 natural: VoiceCall.natural(as: companions.active.id, language: settings.isThaiCall ? "th" : "en"),
                                 token: { try? await auth.validAccessToken() })
                } label: {
                    mono("Play a sample", "play.circle")
                }
                Toggle(isOn: $settings.callSounds) { mono("Call sounds", "phone.arrow.up.right") }
                Toggle(isOn: $settings.replySound) { mono("Sound when a reply arrives", "bell") }
                Toggle(isOn: $settings.haptics) { mono("Haptics", "hand.tap") }
            } header: {
                Text("Sound")
            } footer: {
                Text("Speed and volume are for your companions' voices when you talk; the side buttons still set the overall volume. Call sounds play when a call connects and when it ends. Haptics are the taps you feel when you hold or swipe a message and when it's your turn to talk.\n\nEnglish and Thai are read in Lumina's natural voices, made online; without a connection your iPhone reads them. Pick voices under Voice.")
            }
        }
    }

    /// Apple's newer speech recognition, to try against the usual one.
    private var newerSpeech: some View {
        let newer = NewerSpeech.shared
        return Section {
            Toggle(isOn: Binding(get: { newer.kind != nil }, set: { newer.choose($0 ? .accent : nil) })) {
                mono("Newer recognition", "ear")
            }
            if let kind = newer.kind {
                Picker(selection: Binding(get: { kind }, set: { newer.choose($0) })) {
                    Text("Strong accent").tag(NewerSpeech.Kind.accent)
                    Text("Newest model").tag(NewerSpeech.Kind.newest)
                } label: {
                    Text("Which one")
                }
                .pickerStyle(.segmented)
                HStack(spacing: 10) {
                    if newer.state == .loading { ProgressView().controlSize(.small) }
                    Text(newerState).font(.system(size: 14)).foregroundStyle(newer.state == .failed || newer.state == .unsupported ? Theme.danger : Theme.muted)
                }
            }
        } header: {
            Text("How Lumina hears you")
        } footer: {
            Text("Apple's newer recognition, for English on calls and in the message box. Try both kinds, and turn it off if it's worse. Thai always uses the usual one. If Thai starts coming out as English words, turn this off.")
        }
        .onAppear { newer.getReady() }
    }

    private var newerState: LocalizedStringKey {
        switch NewerSpeech.shared.state {
        case .off, .loading: return "Getting it ready. This can take a minute the first time."
        case .ready: return "Ready"
        case .unsupported: return "This iPhone can't use this one, so the usual one is listening."
        case .failed: return "Couldn't get it ready, so the usual one is listening. Check your connection and turn it off and on."
        }
    }

    private var devicePage: some View {
        page("iPhone access") {
            Section {
                accessRow("Calendar", icon: "calendar", access: device.calendar) { await device.askCalendar() }
                accessRow("Reminders", icon: "checklist", access: device.reminders) { await device.askReminders() }
                accessRow("Contacts", icon: "person.crop.circle", access: device.contacts) { await device.askContacts() }
                accessRow("Alarms", icon: "alarm", access: device.alarms) { await device.askAlarms() }
                ForEach(device.setAlarms) { a in
                    HStack {
                        Image(systemName: a.timer ? "timer" : "alarm").foregroundStyle(Theme.muted)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(verbatim: a.label.isEmpty ? String(localized: "Alarm") : a.label)
                            Text(verbatim: DeviceProposal.dayText(a.at) + ", " + a.at.formatted(date: .omitted, time: .shortened))
                                .font(.system(size: 13)).foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        Button("Cancel", role: .destructive) { device.cancelAlarm(a) }
                            .buttonStyle(.borderless)
                    }
                }
            } footer: {
                Text(deviceFooter)
            }
        }
    }

    private var siriPage: some View {
        page("Siri and Action Button") {
            Section {
                SiriTipView(intent: StartLumiCallIntent())
                    .siriTipViewStyle(.automatic)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                ShortcutsLink()
                    .shortcutsLinkStyle(.automaticOutline)
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
            } footer: {
                Text("Say \"Hey Siri, talk to Lumi in Lumina Bot\" to start a call, even from the Lock Screen. You can also put Talk to Lumi on the Action Button (Settings > Action Button > Shortcut) or in Control Center. iPhone doesn't let apps listen for their own \"Hey Lumi\", so it goes through Siri.")
            }
        }
    }

    private var aboutPage: some View {
        page("About") {
            Section {
                LabeledContent("Version", value: appVersion)
            } footer: {
                Text("Your companions are AI, and they can be wrong. Chats, companions and your list stay on this phone; messages go to Lumina's server to get a reply. Memory is kept in your Lumina account.")
            }
        }
    }

    /// One line per permission: On, an Allow button, or where to turn it on.
    @ViewBuilder
    private func accessRow(_ title: LocalizedStringKey, icon: String, access: DeviceStore.Access,
                           ask: @escaping () async -> Void) -> some View {
        HStack {
            mono(title, icon)
            Spacer()
            switch access {
            case .allowed:
                Text("On").foregroundStyle(Theme.muted)
            case .unknown:
                Button("Allow") { Task { await ask() } }.buttonStyle(.borderless)
            case .limited, .denied:
                if access == .limited { Text("Some").foregroundStyle(Theme.muted) }
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
                .buttonStyle(.borderless)
            case .unavailable:
                Text("Notification").foregroundStyle(Theme.muted)
            }
        }
    }

    private var deviceFooter: String {
        var s = String(localized: "With Calendar and Reminders on, your next 7 days of events and your open reminders go to Lumina's server with each message, so \(companions.active.name) can plan around them. Nothing is added until you tap Add.")
        s += " " + String(localized: "Contacts are only looked up on this iPhone, when you tap Find or open a text; names and numbers aren't sent to Lumina.") + " "
        if device.alarms == .unavailable {
            s += String(localized: "Alarms need iOS 26 to ring like a Clock alarm; on this iPhone they arrive as a notification, which stays quiet in silent mode.")
        } else {
            s += String(localized: "Apps can't see or change the Clock app's alarms, so only alarms and timers set here are listed.")
        }
        return s
    }

    private func timeBinding(_ key: ReferenceWritableKeyPath<BotSettings, Int>) -> Binding<Date> {
        Binding {
            var parts = DateComponents()
            parts.hour = settings[keyPath: key] / 60
            parts.minute = settings[keyPath: key] % 60
            return Calendar.current.date(from: parts) ?? Date()
        } set: { date in
            let c = Calendar.current.dateComponents([.hour, .minute], from: date)
            settings[keyPath: key] = (c.hour ?? 0) * 60 + (c.minute ?? 0)
        }
    }

    private func reschedule() {
        Task {
            if settings.checkInOn { _ = await Notifier.requestPermission() }
            Notifier.scheduleCheckIns(settings: settings, companion: companions.active, auth: auth)
        }
    }
}

/// What the next check-in will look like on the lock screen, or why
/// there won't be one.
private struct CheckInPreview: View {
    let companion: Companion
    let text: String?
    let time: String
    let status: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let text {
                HStack(alignment: .top, spacing: 10) {
                    AvatarView(companion: companion, mood: .happy, size: 34, animate: false)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(verbatim: companion.name).font(.system(size: 14, weight: .semibold))
                            Spacer()
                            Text(verbatim: time).font(.system(size: 12)).foregroundStyle(Theme.muted)
                        }
                        Text(verbatim: text)
                            .font(.system(size: 14))
                            .foregroundStyle(Theme.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(12)
                .background(Theme.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            Text(verbatim: status)
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
