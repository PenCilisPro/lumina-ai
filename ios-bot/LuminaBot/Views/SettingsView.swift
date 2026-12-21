import AppIntents
import SwiftUI
import UserNotifications

/// You: your companion, the model it runs on, check-ins, look and account.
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
    /// Screenshot mode: open the voice picker.
    @State private var demoVoices = DemoMode.screen == "settings-voices"
    /// Screenshot mode: open You › Memory.
    @State private var demoMemory = DemoMode.screen == "settings-memory"

    /// "Ava · Premium": the voice your companion speaks with on calls.
    private var voiceText: String {
        let lang = String(settings.resolvedCallLanguage.prefix(2))
        guard let v = VoiceCall.voice(as: companions.active.id, language: lang) else { return "—" }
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

    var body: some View {
        @Bindable var settings = settings
        NavigationStack {
            ScrollViewReader { proxy in
            Form {
                Section {
                    Button { showCompanions = true } label: {
                        HStack(spacing: 14) {
                            AvatarView(companion: companions.active, mood: .idle, size: 54, animate: false)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: companions.active.name).font(.system(size: 17, weight: .semibold))
                                Text(verbatim: companions.active.vibe)
                                    .font(.system(size: 13))
                                    .foregroundStyle(Theme.muted)
                                    .lineLimit(2)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.muted)
                        }
                    }
                    .foregroundStyle(Theme.text)
                } header: {
                    Text("Companion")
                }

                Section {
                    Picker("Model", selection: $settings.model) {
                        ForEach(BotSettings.models) { m in
                            Text(verbatim: m.shortName + (account.canUse(model: m.id) ? "" : " · Pro")).tag(m.id)
                        }
                    }
                    .onChange(of: settings.model) { old, new in
                        if !account.canUse(model: new) { settings.model = old }
                    }
                } header: {
                    Text("Brain")
                } footer: {
                    Text(verbatim: settings.modelInfo.summary + ". " + String(localized: "Flash is quick and on the free plan; bigger models need Pro and use your daily limit faster."))
                }

                Section {
                    Toggle(isOn: $settings.checkInOn) {
                        Label("Daily check-in", systemImage: "bubble.left.and.text.bubble.right")
                    }
                    if settings.checkInOn {
                        DatePicker("Time", selection: timeBinding(\.checkInMinutes), displayedComponents: .hourAndMinute)
                        CheckInPreview(companion: companions.active,
                                       text: checkInDraft,
                                       time: BotSettings.timeText(settings.checkInMinutes),
                                       status: DailyCheckIn.statusLine(settings: settings, companion: companions.active))
                    }
                } header: {
                    Text("Check-in")
                } footer: {
                    if notificationsOff {
                        Text("Notifications are off for Lumina Bot. Turn them on in the iPhone's Settings app to get check-ins.")
                    } else {
                        Text("Once a day at most, \(companions.active.name) texts you first, using what Lumina remembers about you, your list and your calendar. If there's nothing worth saying, it skips the day. It also skips a day you've just talked, and stops after three you didn't open.")
                    }
                }
                .id("checkin")
                .onChange(of: settings.checkInOn) { _, _ in reschedule() }
                .onChange(of: settings.checkInMinutes) { _, _ in reschedule() }

                Section {
                    accessRow("Calendar", icon: "calendar", access: device.calendar) { await device.askCalendar() }
                    accessRow("Reminders", icon: "checklist", access: device.reminders) { await device.askReminders() }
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
                } header: {
                    Text("iPhone")
                } footer: {
                    Text(deviceFooter)
                }
                .id("device")

                Section {
                    Picker(selection: $settings.callLanguage) {
                        ForEach(BotSettings.callLanguages, id: \.id) { l in Text(verbatim: l.name).tag(l.id) }
                    } label: {
                        Label("Call language", systemImage: "waveform")
                    }
                } header: {
                    Text("Calls")
                } footer: {
                    Text("What you speak on calls. Thai uses Apple's Thai speech recognition and the Thai voice, and your companion answers in Thai. Automatic picks Thai when Thai is one of your iPhone's languages.")
                }

                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Label("Voice speed", systemImage: "hare")
                            Spacer()
                            Text(verbatim: speedText).foregroundStyle(Theme.muted).monospacedDigit()
                        }
                        Slider(value: $settings.voiceSpeed, in: 0.7...1.3, step: 0.05)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Label("Voice volume", systemImage: "speaker.wave.2")
                            Spacer()
                            Text(verbatim: "\(Int((settings.voiceVolume * 100).rounded()))%").foregroundStyle(Theme.muted).monospacedDigit()
                        }
                        Slider(value: $settings.voiceVolume, in: 0.2...1, step: 0.05)
                    }
                    NavigationLink {
                        VoicePickerView(companion: companions.active,
                                        language: String(settings.resolvedCallLanguage.prefix(2)),
                                        onChange: { voiceRefresh += 1 })
                    } label: {
                        HStack {
                            Label("Voice", systemImage: "waveform")
                            Spacer()
                            Text(verbatim: voiceText).foregroundStyle(Theme.muted)
                                .id(voiceRefresh)
                        }
                    }
                    Button {
                        sampler.play(companions.active, thai: settings.isThaiCall,
                                     speed: settings.voiceSpeed, volume: settings.voiceVolume)
                    } label: {
                        Label("Play a sample", systemImage: "play.circle")
                    }
                    Toggle(isOn: $settings.callSounds) { Label("Call sounds", systemImage: "phone.arrow.up.right") }
                    if settings.callSounds {
                        Picker(selection: Binding(get: { settings.ringtone }, set: { id in
                            settings.ringtone = id
                            Ringtone.shared.play(id, loop: false)
                        })) {
                            ForEach(Ringtone.all) { t in Text(verbatim: t.name).tag(t.id) }
                        } label: {
                            Label("Ringtone", systemImage: "bell.and.waves.left.and.right")
                        }
                    }
                    Toggle(isOn: $settings.replySound) { Label("Sound when a reply arrives", systemImage: "bell") }
                    Toggle(isOn: $settings.haptics) { Label("Haptics", systemImage: "hand.tap") }
                } header: {
                    Text("Sound")
                } footer: {
                    Text("Speed and volume are for your companions' voices on calls; the side buttons still set the overall volume. Call sounds ring while a call connects, then play a tone when it picks up and ends. Haptics are the taps you feel when you hold or swipe a message and when it's your turn to talk.\n\nFor a more natural voice, download an Enhanced or Premium voice in iPhone Settings > Accessibility > Spoken Content > Voices. Lumina Bot uses the best one you have, or pick one under Voice.")
                }
                .id("sound")

                Section {
                    SiriTipView(intent: StartLumiCallIntent())
                        .siriTipViewStyle(.automatic)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                    ShortcutsLink()
                        .shortcutsLinkStyle(.automaticOutline)
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Color.clear)
                } header: {
                    Text("Siri and Action Button")
                } footer: {
                    Text("Say \"Hey Siri, talk to Lumi in Lumina Bot\" to start a call, even from the Lock Screen. You can also put Talk to Lumi on the Action Button (Settings > Action Button > Shortcut) or in Control Center. iPhone doesn't let apps listen for their own \"Hey Lumi\", so it goes through Siri.")
                }
                .id("siri")

                Section("Look") {
                    Picker("Theme", selection: Binding(get: { settings.theme }, set: { t in
                        // The screen rebuilds with the new colours: come back here.
                        nav.settingsAnchor = "look"
                        settings.theme = t
                    })) {
                        ForEach(BotSettings.themes, id: \.id) { t in Text(verbatim: t.name).tag(t.id) }
                    }
                    .pickerStyle(.segmented)
                    HStack(spacing: 14) {
                        ForEach(Theme.accents, id: \.id) { a in
                            Button {
                                nav.settingsAnchor = "look"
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
                        }
                    }
                    .padding(.vertical, 4)
                }
                .id("look")

                // Hidden until the account's memory table answers.
                if memory.isAvailable {
                    Section {
                        NavigationLink { MemorySettings() } label: {
                            HStack {
                                Label("Memory", systemImage: "lightbulb")
                                Spacer()
                                Text(verbatim: memorySummary).foregroundStyle(Theme.muted)
                            }
                        }
                    } header: {
                        Text("What they know about you")
                    } footer: {
                        Text("Facts you share in chats, kept in your Lumina account and shared by all your companions and the main Lumina app.")
                    }
                    .id("memory")
                }

                Section("Account") {
                    LabeledContent("Signed in as", value: auth.email)
                    LabeledContent("Plan", value: account.planInfo.label + (account.usedPercent.map { " · \($0)% " + String(localized: "used today") } ?? ""))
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

                Section {
                    LabeledContent("Version", value: appVersion)
                        .id("version")
                } footer: {
                    Text("Your companions are AI, and they can be wrong. Chats, companions and your list stay on this phone; messages go to Lumina's server to get a reply. Memory is kept in your Lumina account.")
                }
            }
            .scrollContentBackground(.hidden)
            .task {
                // Back after a theme change: the same spot, without a jump.
                if let anchor = nav.settingsAnchor {
                    nav.settingsAnchor = nil
                    proxy.scrollTo(anchor, anchor: .center)
                    try? await Task.sleep(for: .milliseconds(60))
                    proxy.scrollTo(anchor, anchor: .center)
                    return
                }
                // Screenshot mode: show the bottom half of this screen.
                switch DemoMode.screen {
                case "settings-bottom":
                    try? await Task.sleep(for: .milliseconds(400))
                    proxy.scrollTo("version", anchor: .bottom)
                case "settings-device":
                    try? await Task.sleep(for: .milliseconds(400))
                    proxy.scrollTo("device", anchor: .top)
                case "settings-sound":
                    try? await Task.sleep(for: .milliseconds(400))
                    proxy.scrollTo("sound", anchor: .top)
                case "settings-look":
                    try? await Task.sleep(for: .milliseconds(400))
                    proxy.scrollTo("look", anchor: .center)
                case "theme-demo":
                    // Record a theme change: it should stay right here.
                    guard !DemoMode.themeDemoDone else { break }
                    try? await Task.sleep(for: .milliseconds(400))
                    withAnimation { proxy.scrollTo("look", anchor: .center) }
                    try? await Task.sleep(for: .seconds(1.8))
                    DemoMode.themeDemoDone = true
                    nav.settingsAnchor = "look"
                    settings.theme = "light"
                case "settings-siri":
                    try? await Task.sleep(for: .milliseconds(400))
                    proxy.scrollTo("siri", anchor: .top)
                case "settings-checkin":
                    try? await Task.sleep(for: .milliseconds(400))
                    proxy.scrollTo("checkin", anchor: .center)
                default: break
                }
            }
            }
            .background(AmbientBackground())
            .navigationTitle("You")
            .navigationDestination(isPresented: $demoMemory) { MemorySettings() }
            .navigationDestination(isPresented: $demoVoices) {
                VoicePickerView(companion: companions.active, language: String(settings.resolvedCallLanguage.prefix(2)))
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

    /// One line per permission: On, an Allow button, or where to turn it on.
    @ViewBuilder
    private func accessRow(_ title: LocalizedStringKey, icon: String, access: DeviceStore.Access,
                           ask: @escaping () async -> Void) -> some View {
        HStack {
            Label(title, systemImage: icon)
            Spacer()
            switch access {
            case .allowed:
                Text("On").foregroundStyle(Theme.muted)
            case .unknown:
                Button("Allow") { Task { await ask() } }.buttonStyle(.borderless)
            case .denied:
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
        s += " "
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
