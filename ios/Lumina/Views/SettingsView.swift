import SwiftUI
import UIKit

/// Settings, laid out like the website's phone settings (settings.html):
/// Account, General, Appearance, AI, Data controls, What's new, About.
struct SettingsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(SyncService.self) private var sync
    @Environment(AppLanguage.self) private var language
    @Environment(MemoryStore.self) private var memory
    @Environment(\.dismiss) private var dismiss

    /// Screenshot mode opens a page of Settings (settings-appearance …).
    @State private var path: [String] = {
        let s = DemoMode.screen
        guard s.hasPrefix("settings-") else { return [] }
        return [s == "settings-switch" ? "appearance" : String(s.dropFirst("settings-".count))]
    }()

    /// Plans and Usage open over Settings, so closing them comes back here.
    @State private var sheet: SettingsSheet?

    var body: some View {
        NavigationStack(path: $path) {
            List {
                // The profile card: your name and plan, like Claude Duet's.
                Section {
                    NavigationLink { AccountSettings() } label: { profileCard }
                }
                .themedRows()
                Section {
                    NavigationLink { AccountSettings() } label: { row("Account", icon: "person", value: nil) }
                    if !account.local {
                        Button { sheet = .plans } label: {
                            row("Plan", icon: "creditcard", value: account.loaded ? account.planInfo.label : nil, chevron: true)
                        }
                        Button { sheet = .usage } label: {
                            row("Usage", icon: "gauge.with.needle", value: account.usedPercent.map { "\($0)%" }, chevron: true)
                        }
                    }
                }
                .themedRows()
                Section {
                    NavigationLink { AppearanceSettings() } label: {
                        row("Appearance", icon: "paintpalette", value: Theme.themes.first { $0.id == settings.theme }?.name ?? "")
                    }
                    NavigationLink { AISettings() } label: {
                        row("AI", icon: "sparkles", value: settings.defaultModel)
                    }
                    NavigationLink { ChatSettings() } label: {
                        row("Chat", icon: "bubble.left", value: textSizeLabel(settings.textSize))
                    }
                    // Hidden until the account's memory table answers (js/memory-settings.js).
                    if memory.isAvailable {
                        NavigationLink { MemorySettings() } label: {
                            row("Memory", icon: "lightbulb", value: memory.isOn ? String(localized: "On") : String(localized: "Off"))
                        }
                    }
                    NavigationLink { GeneralSettings() } label: {
                        row("General", icon: "gearshape", value: language.displayName)
                    }
                    NavigationLink { DataSettings() } label: { row("Data controls", icon: "lock.shield", value: nil) }
                    NavigationLink { LockSettings() } label: {
                        row(LocalizedStringKey(AppLock.shared.title), icon: AppLock.shared.icon,
                            value: AppLock.shared.isOn ? String(localized: "On") : String(localized: "Off"))
                    }
                }
                .themedRows()
                Section {
                    NavigationLink { ChangelogView() } label: { row("What's new", icon: "doc.text", value: nil) }
                    NavigationLink { AboutView() } label: { row("About", icon: "iphone", value: "Beta \(Self.version)") }
                }
                .themedRows()
            }
            .themedList()
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { page in
                switch page {
                case "general": GeneralSettings()
                case "language": LanguagePicker()
                case "appearance": AppearanceSettings()
                case "chat": ChatSettings()
                case "ai": AISettings()
                case "memory": MemorySettings()
                case "data": DataSettings()
                case "account": AccountSettings()
                case "lock": LockSettings()
                default: AboutView()
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Image(systemName: "xmark").foregroundStyle(Theme.text) }
                        .accessibilityLabel("Close")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink { AboutView() } label: { Image(systemName: "info.circle").foregroundStyle(Theme.text) }
                        .accessibilityLabel("About")
                }
            }
        }
        .tint(Theme.accent)
        .sheet(item: $sheet) { s in
            switch s {
            case .plans: PlansSheet(reason: nil)
            case .usage: UsageSheet()
            }
        }
        .task { await playThemeSwitchDemo() }
        .task { await memory.refresh(auth: auth) }
    }

    /// Screenshot mode: change the theme while Appearance is open, to show
    /// the whole sheet (and the app under it) follows at once, and that the
    /// page stays open.
    private func playThemeSwitchDemo() async {
        guard DemoMode.screen == "settings-switch" else { return }
        try? await Task.sleep(for: .seconds(2.5))
        settings.theme = "midnight"
    }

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
                if account.loaded && !account.local {
                    Text(verbatim: account.planInfo.label)
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.muted)
                }
            }
        }
        .padding(.vertical, 6)
    }

    /// A row in Claude Duet's style: an outline icon in the text color (white
    /// in dark themes, near-black in light), the name, then the value.
    private func row(_ title: LocalizedStringKey, icon: String, value: String?, chevron: Bool = false) -> some View {
        HStack(spacing: 16) {
            Image(systemName: icon)
                .font(.system(size: 19, weight: .regular))
                .foregroundStyle(Theme.text)
                .frame(width: 26)
                .accessibilityHidden(true)
            Text(title).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            if let value { Text(verbatim: value).foregroundStyle(Theme.muted).lineLimit(1) }
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.muted.opacity(0.7))
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 5)
        .contentShape(Rectangle())
    }

    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
    }

}

/// What Settings opens over itself.
enum SettingsSheet: String, Identifiable {
    case plans, usage
    var id: String { rawValue }
}

func textSizeLabel(_ v: String) -> String {
    NSLocalizedString(AppSettings.textSizes.first { $0.id == v }?.name ?? "Default", comment: "Text size")
}

func responseLabel(_ v: String) -> String {
    switch v {
    case "concise": return String(localized: "Concise")
    case "detailed": return String(localized: "Detailed")
    default: return String(localized: "Balanced")
    }
}

// MARK: - Account

struct AccountSettings: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store
    @Environment(CodeStore.self) private var code
    @Environment(AccountState.self) private var account
    @Environment(SyncService.self) private var sync
    @Environment(ImagesStore.self) private var images

    @State private var confirmSignOut = false
    @State private var confirmDelete = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        List {
            Section {
                LabeledContent("Signed in as", value: auth.email)
                LabeledContent("Plan", value: account.loaded ? account.planInfo.label : "…")
                Button("Sign out") { confirmSignOut = true }
            } footer: {
                Text(LocalizedStringKey(sync.isOn
                     ? "Your chats are saved to your Lumina account and appear on all your devices."
                     : "Your chats are saved on this device."))
            }
            .themedRows()
            Section {
                Button("Delete account", role: .destructive) { confirmDelete = true }
            } footer: {
                VStack(alignment: .leading) {
                    Text("Permanently deletes your account, your saved chats and usage history. This can't be undone.")
                    if let error { Text(verbatim: error).foregroundStyle(.red) }
                }
            }
            .themedRows()
        }
        .themedList()
        .navigationTitle("Account")
        .disabled(busy)
        .overlay { if busy { ProgressView().controlSize(.large) } }
        .confirmationDialog("Sign out of Lumina?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) {
                Task {
                    sync.flush()
                    await auth.signOut()
                    sync.stop()
                    images.stopSync()
                    account.clear()
                }
            }
        }
        .confirmationDialog("Delete your account?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete account", role: .destructive) { Task { await deleteAccount() } }
        } message: {
            Text("Your Lumina account, saved chats and usage history will be permanently deleted. This can't be undone.")
        }
    }

    private func deleteAccount() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await auth.deleteAccount()
            sync.stop()
            images.stopSync()
            store.eraseLocal()
            code.deleteAll()
            LegacyBotData.erase()
            AttachmentStore.removeAll()
            account.clear()
        } catch {
            self.error = APIError.describe(error)
        }
    }
}

// MARK: - General

struct GeneralSettings: View {
    @Environment(AppLanguage.self) private var language
    @Environment(AppSettings.self) private var settings

    var body: some View {
        @Bindable var s = settings
        List {
            Section {
                NavigationLink { LanguagePicker() } label: {
                    HStack {
                        Text("Interface language")
                        Spacer()
                        Text(verbatim: language.displayName).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
            } footer: {
                Text("Language of menus, buttons and settings. Changing it reloads Lumina.")
            }
            .themedRows()
            Section {
                Toggle("Return key sends", isOn: $s.sendOnReturn)
            } footer: {
                Text("Return sends your message instead of starting a new line.")
            }
            .themedRows()
            Section {
                Toggle("Haptics", isOn: $s.haptics)
                Toggle("Reduce motion", isOn: $s.reduceMotion)
                Toggle("Keep screen on while replying", isOn: $s.keepAwake)
            } footer: {
                Text("Reduce motion swaps bouncy animations for plain fades, even when it's off in iPhone Settings. Keep screen on stops iPhone from locking while Lumina or Lumina Code is writing a reply.")
            }
            .themedRows()
        }
        .themedList()
        .navigationTitle("General")
    }
}

/// The interface language list, in the theme's colors (the system picker's
/// own list can't be recolored).
struct LanguagePicker: View {
    @Environment(AppLanguage.self) private var language

    var body: some View {
        List {
            Section {
                choice("auto") { Text("Auto (iPhone language)") }
                ForEach(AppLanguage.all, id: \.code) { l in
                    choice(l.code) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(verbatim: l.native)
                            if l.code != "en" {
                                Text(LocalizedStringKey(l.english)).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .themedRows()
        }
        .themedList()
        .navigationTitle("Interface language")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func choice<L: View>(_ code: String, @ViewBuilder label: () -> L) -> some View {
        Button { language.set(code) } label: {
            HStack {
                label().foregroundStyle(.primary)
                Spacer()
                if language.choice == code { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Appearance

struct AppearanceSettings: View {
    @Environment(AppSettings.self) private var settings

    var body: some View {
        List {
            Section {
                ForEach(Theme.themes, id: \.id) { t in
                    Button {
                        settings.theme = t.id
                    } label: {
                        HStack(spacing: 12) {
                            ThemeSwatch(id: t.id)
                            Text(LocalizedStringKey(t.name)).foregroundStyle(.primary)
                            Spacer()
                            if settings.theme == t.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            } header: {
                Text("Theme")
            } footer: {
                Text("Colors for every screen: chats, Code, Creations, Schedule, the sidebar, Library and Settings.")
            }
            .themedRows()
            Section {
                HStack(spacing: 14) {
                    ForEach(Theme.accents, id: \.id) { a in
                        Button { settings.accent = a.id } label: {
                            Circle()
                                .fill(LinearGradient(colors: [Color(hex: a.a), Color(hex: a.b)],
                                                     startPoint: .topLeading, endPoint: .bottomTrailing))
                                .frame(width: 38, height: 38)
                                .overlay {
                                    if settings.accent == a.id {
                                        Circle().strokeBorder(Color.primary, lineWidth: 2.5).padding(-4)
                                    }
                                }
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(LocalizedStringKey(a.name))
                        .accessibilityAddTraits(settings.accent == a.id ? .isSelected : [])
                    }
                }
                .padding(.vertical, 8)
            } header: {
                Text("Accent color")
            } footer: {
                Text("Primary accent used across the interface.")
            }
            .themedRows()
            Section {
                AppIconPicker()
            } header: {
                Text("App icon")
            } footer: {
                Text("How Lumina looks on your Home Screen. Automatic follows your iPhone's light and dark look.")
            }
            .themedRows()
        }
        .themedList()
        .navigationTitle("Appearance")
    }
}

// MARK: - Chat

struct ChatSettings: View {
    @Environment(AppSettings.self) private var settings
    @AppStorage(ReadAloud.speedKey) private var readSpeed = 1.0

    var body: some View {
        @Bindable var s = settings
        List {
            Section {
                Picker("Text size", selection: $s.textSize) {
                    ForEach(AppSettings.textSizes, id: \.id) { Text(LocalizedStringKey($0.name)).tag($0.id) }
                }
                // A live preview, in the chat's own bubble and reply styles.
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Spacer(minLength: 40)
                        Text("How do I debounce a search box?")
                            .font(.system(size: 16 * settings.textScale))
                            .foregroundStyle(Theme.text)
                            .padding(.horizontal, 14).padding(.vertical, 9)
                            .background(Theme.background, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    }
                    Text("Wait until the person stops typing, then search once.")
                        .font(.system(size: 16 * settings.textScale))
                        .lineSpacing(6 * settings.textScale)
                        .foregroundStyle(Theme.text)
                }
                .padding(.vertical, 6)
                .accessibilityHidden(true)
            } footer: {
                Text("Size of messages, replies and code in chats and in the message box.")
            }
            .themedRows()
            Section {
                NavigationLink("Lumi's voice") { LumiVoiceView() }
            } header: {
                Text("Talk to Lumi")
            }
            .themedRows()
            Section {
                Picker("Reading speed", selection: $readSpeed) {
                    ForEach(ReadAloud.speeds, id: \.value) { Text(LocalizedStringKey($0.name)).tag($0.value) }
                }
            } header: {
                Text("Read aloud")
            } footer: {
                Text("The speaker button under a reply reads it with your iPhone's voices, in the reply's language. For a more natural voice, download one in iPhone Settings › Accessibility › Read & Speak › Voices.")
            }
            .themedRows()
        }
        .themedList()
        .navigationTitle("Chat")
    }
}

// MARK: - AI

struct AISettings: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account

    var body: some View {
        @Bindable var s = settings
        List {
            Section {
                Picker("Default model", selection: $s.defaultModel) {
                    ForEach(settings.pickerModels(current: settings.defaultModel).filter { account.canUse(model: $0.id) || $0.name == settings.defaultModel }) {
                        Text(verbatim: $0.name).tag($0.name)
                    }
                }
                Picker("Thinking effort", selection: $s.effort) {
                    ForEach(Effort.allCases) { Text(verbatim: $0.label).tag($0) }
                }
            } footer: {
                Text("Used for new chats. Picking a model or effort in a chat changes these too.")
            }
            .themedRows()
            Section {
                Toggle("Show legacy models", isOn: $s.showLegacyModels)
            } footer: {
                Text("List older Lumina models (Aurora 2.0, Eclipse 3.0) under “More models” in the model picker.")
            }
            .themedRows()
            Section {
                TextField("e.g. You are a concise, friendly assistant. Prefer examples over long explanations.",
                          text: $s.systemPrompt, axis: .vertical)
                    .lineLimit(4...12)
            } header: {
                Text("System prompt")
            } footer: {
                Text("Optional instructions sent to the model at the start of every conversation.")
            }
            .themedRows()
            Section {
                Picker("Response length", selection: $s.responseLength) {
                    Text("Concise").tag("concise")
                    Text("Balanced").tag("balanced")
                    Text("Detailed").tag("detailed")
                }
            } footer: {
                Text("Guidance given to the model about how long replies should be.")
            }
            .themedRows()
        }
        .themedList()
        .navigationTitle("AI")
    }
}

// MARK: - Data controls

struct DataSettings: View {
    @Environment(ConversationStore.self) private var store
    @Environment(CodeStore.self) private var code
    @Environment(SyncService.self) private var sync
    @State private var confirm = false
    @State private var confirmBots = false
    @State private var hasOldBots = LegacyBotData.exists

    var body: some View {
        List {
            Section {
                Button("Delete all conversations", role: .destructive) { confirm = true }
                    .disabled(store.conversations.isEmpty && code.sessions.isEmpty)
            } footer: {
                Text(LocalizedStringKey(sync.isOn
                     ? "Permanently removes every conversation and Lumina Code session, on this device and in your account."
                     : "Permanently removes every conversation stored on this device."))
            }
            .themedRows()
            if hasOldBots {
                Section {
                    Button("Delete old bots", role: .destructive) { confirmBots = true }
                } footer: {
                    Text("Bots from the old Bot tab and their chats, kept on this device only. Lumina Bot is its own app now and can't open them.")
                }
                .themedRows()
            }
        }
        .themedList()
        .navigationTitle("Data controls")
        .confirmationDialog("Delete all conversations?", isPresented: $confirm, titleVisibility: .visible) {
            Button("Delete all conversations", role: .destructive) {
                store.deleteAll()
                code.deleteAll()
            }
        }
        .confirmationDialog("Delete all bots?", isPresented: $confirmBots, titleVisibility: .visible) {
            Button("Delete all bots", role: .destructive) {
                LegacyBotData.erase()
                hasOldBots = false
            }
        }
    }
}

// MARK: - About

struct AboutView: View {
    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                LuminaLogo(size: 64)
                Text(verbatim: "Lumina AI").font(.system(size: 24, weight: .bold))
                Text(verbatim: "Beta \(SettingsView.version)").foregroundStyle(.secondary)
                NavigationLink { ChangelogView() } label: { Text("What's new: changelog") }
                Link("Lumina on the web", destination: LuminaConfig.backendURL)
                Link("Privacy Policy", destination: LuminaConfig.backendURL.appendingPathComponent("privacy.html"))
                Link("Terms of Service", destination: LuminaConfig.backendURL.appendingPathComponent("terms.html"))
                Text("All AI requests go through Lumina's backend, which owns the provider credentials — no keys are stored in the app. Conversations are saved on this device and, while you're signed in, to your Lumina account so they appear on all your devices. Lumina Code sessions and images stay on this device.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 8)
            }
            .padding(24)
            .frame(maxWidth: .infinity)
            .card()
            .padding(18)
        }
        .background { Theme.background.ignoresSafeArea() }
        .navigationTitle("About")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// A small preview of a theme: its background with its surface and text.
private struct ThemeSwatch: View {
    let id: String
    var body: some View {
        let p = Theme.preview(id)
        RoundedRectangle(cornerRadius: 7, style: .continuous)
            .fill(Color(hex: p.background))
            .frame(width: 30, height: 30)
            .overlay(alignment: .bottomTrailing) {
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(Color(hex: p.bubble))
                    .frame(width: 15, height: 9)
                    .padding(4)
            }
            .overlay(alignment: .topLeading) {
                Capsule().fill(Color(hex: p.text)).frame(width: 12, height: 3).padding(6)
            }
            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Theme.borderStrong, lineWidth: 1))
            .accessibilityHidden(true)
    }
}
