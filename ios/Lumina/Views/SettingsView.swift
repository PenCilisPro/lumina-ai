import SwiftUI
import UIKit

struct SettingsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ConversationStore.self) private var store

    @State private var usage: UsageInfo?
    @State private var usageError: String?
    @State private var confirmSignOut = false
    @State private var confirmClear = false
    @State private var confirmDelete = false
    @State private var busy = false
    @State private var error: String?

    private var appVersion: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        return "\(v) (\(b))"
    }

    /// The language the app is actually shown in, named in that language ("Deutsch").
    private static var currentLanguageName: String {
        let code = Bundle.main.preferredLocalizations.first ?? "en"
        return Locale(identifier: code).localizedString(forIdentifier: code)?.localizedCapitalized ?? code
    }

    var body: some View {
        Form {
            Section("Account") {
                LabeledContent("Email", value: auth.email)
                LabeledContent("Plan", value: usage?.planLabel ?? "…")
            }

            Section {
                if let usage, let fraction = usage.fraction {
                    ProgressView(value: fraction) {
                        Text("Today's usage")
                    } currentValueLabel: {
                        Text("\(Int((fraction * 100).rounded()))% used · resets at 00:00 UTC")
                    }
                    .tint(fraction >= 0.9 ? Color.orange : Color.accentColor)
                } else if let usageError {
                    Text(usageError).foregroundStyle(.secondary)
                } else if usage != nil {
                    Text("Usage isn't tracked for this account.").foregroundStyle(.secondary)
                } else {
                    ProgressView()
                }
            } header: {
                Text("Usage")
            } footer: {
                Text("Bigger models use your daily limit faster. Plans are managed on the Lumina website.")
            }

            Section {
                Button("Delete all chats", role: .destructive) { confirmClear = true }
                    .disabled(store.conversations.isEmpty)
            } header: {
                Text("Chats")
            } footer: {
                Text("Chats are stored on this device only.")
            }

            Section {
                Button {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                } label: {
                    LabeledContent("Language", value: Self.currentLanguageName)
                }
                .foregroundStyle(.primary)
            } footer: {
                Text("Lumina follows your iPhone's language. To use a different one just for Lumina, pick it in Settings › Lumina › Language.")
            }

            Section("About") {
                Link("Lumina on the web", destination: LuminaConfig.backendURL)
                LabeledContent("Version", value: appVersion)
            }

            Section {
                Button("Sign out") { confirmSignOut = true }
                Button("Delete account", role: .destructive) { confirmDelete = true }
            } footer: {
                if let error {
                    Text(error).foregroundStyle(.red)
                }
            }
        }
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.inline)
        .disabled(busy)
        .overlay { if busy { ProgressView().controlSize(.large) } }
        .task { await loadUsage() }
        .refreshable { await loadUsage() }
        .confirmationDialog("Sign out of Lumina?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { await auth.signOut() } }
        }
        .confirmationDialog("Delete all chats on this device?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Delete all chats", role: .destructive) { store.eraseAll() }
        }
        .confirmationDialog("Delete your account?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete account", role: .destructive) { Task { await deleteAccount() } }
        } message: {
            Text("Your Lumina account and usage history will be permanently deleted, and chats on this device will be erased. This can't be undone.")
        }
    }

    private func loadUsage() async {
        do {
            let token = try await auth.validAccessToken()
            usage = try await LuminaAPI.usage(token: token)
            usageError = nil
        } catch {
            usageError = APIError.describe(error)
        }
    }

    private func deleteAccount() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await auth.deleteAccount()
            store.eraseAll()
        } catch {
            self.error = APIError.describe(error)
        }
    }
}
