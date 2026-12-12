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
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    NavigationLink { AccountSettings() } label: {
                        HStack(spacing: 12) {
                            Text(verbatim: String(auth.displayName.prefix(1)).uppercased())
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(.white)
                                .frame(width: 34, height: 34)
                                .background(Circle().fill(Theme.gradient))
                            Text("Account")
                            Spacer()
                            Text(verbatim: auth.email).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
                Section {
                    NavigationLink { GeneralSettings() } label: {
                        row("General", icon: "gearshape", value: language.displayName)
                    }
                    NavigationLink { AppearanceSettings() } label: {
                        row("Appearance", icon: "paintpalette", value: Theme.themes.first { $0.id == settings.theme }?.name ?? "")
                    }
                    NavigationLink { AISettings() } label: {
                        row("AI", icon: "sparkles", value: responseLabel(settings.responseLength))
                    }
                }
                Section {
                    NavigationLink { DataSettings() } label: { row("Data controls", icon: "externaldrive", value: nil) }
                    NavigationLink { ChangelogView() } label: { row("What's new", icon: "doc.text", value: nil) }
                    NavigationLink { AboutView() } label: { row("About", icon: "info.circle", value: "Beta \(Self.version)") }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }.accessibilityLabel("Close")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink { AboutView() } label: { Image(systemName: "info.circle") }.accessibilityLabel("About")
                }
            }
        }
        .tint(Theme.accent)
    }

    private func row(_ title: LocalizedStringKey, icon: String, value: String?) -> some View {
        HStack {
            Label(title, systemImage: icon)
            Spacer()
            if let value { Text(verbatim: value).foregroundStyle(.secondary).lineLimit(1) }
        }
    }

    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
    }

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
            Section {
                Button("Delete account", role: .destructive) { confirmDelete = true }
            } footer: {
                VStack(alignment: .leading) {
                    Text("Permanently deletes your account, your saved chats and usage history. This can't be undone.")
                    if let error { Text(verbatim: error).foregroundStyle(.red) }
                }
            }
        }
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

    var body: some View {
        List {
            Section {
                Picker("Interface language", selection: Binding(get: { language.choice }, set: { language.set($0) })) {
                    Text("Auto (iPhone language)").tag("auto")
                    ForEach(AppLanguage.all, id: \.code) { l in
                        VStack(alignment: .leading, spacing: 1) {
                            Text(verbatim: l.native)
                            if l.code != "en" {
                                Text(LocalizedStringKey(l.english)).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                        .tag(l.code)
                    }
                }
                .pickerStyle(.navigationLink)
            } footer: {
                Text("Language of menus, buttons and settings. Changing it reloads Lumina.")
            }
        }
        .navigationTitle("General")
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
                        HStack {
                            Text(LocalizedStringKey(t.name)).foregroundStyle(.primary)
                            Spacer()
                            if settings.theme == t.id { Image(systemName: "checkmark").foregroundStyle(Theme.accent) }
                        }
                    }
                }
            } header: {
                Text("Theme")
            } footer: {
                Text("Base color palette for the whole interface.")
            }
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
        }
        .navigationTitle("Appearance")
    }
}

// MARK: - AI

struct AISettings: View {
    @Environment(AppSettings.self) private var settings

    var body: some View {
        @Bindable var s = settings
        List {
            Section {
                Toggle("Show legacy models", isOn: $s.showLegacyModels)
            } footer: {
                Text("List older Lumina models (Aurora 2.0, Eclipse 3.0) under “More models” in the model picker.")
            }
            Section {
                TextField("e.g. You are a concise, friendly assistant. Prefer examples over long explanations.",
                          text: $s.systemPrompt, axis: .vertical)
                    .lineLimit(4...12)
            } header: {
                Text("System prompt")
            } footer: {
                Text("Optional instructions sent to the model at the start of every conversation.")
            }
            Section {
                Picker("Response length", selection: $s.responseLength) {
                    Text("Concise").tag("concise")
                    Text("Balanced").tag("balanced")
                    Text("Detailed").tag("detailed")
                }
            } footer: {
                Text("Guidance given to the model about how long replies should be.")
            }
        }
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
            if hasOldBots {
                Section {
                    Button("Delete old bots", role: .destructive) { confirmBots = true }
                } footer: {
                    Text("Bots from the old Bot tab and their chats, kept on this device only. Lumina Bot is its own app now and can't open them.")
                }
            }
        }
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
        .navigationTitle("About")
        .navigationBarTitleDisplayMode(.inline)
    }
}
