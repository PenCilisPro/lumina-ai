import SwiftUI
import UIKit

/// Copied from ios/Lumina/Views/AuthView.swift (PR 9), with Lumina Bot's
/// avatar on top. Sign in / Create account / Forgot password, laid out like the
/// website's login.html: the brand, a glass card with tabs, labelled
/// fields with show-password, and the gradient button.
struct AuthView: View {
    @Environment(AuthService.self) private var auth

    private enum Mode { case signIn, signUp, forgot }
    private enum Field { case email, password, confirm }

    @State private var mode: Mode = .signIn
    @State private var email = ""
    @State private var password = ""
    @State private var confirm = ""
    @State private var showPassword = false
    @State private var busy = false
    @State private var googleBusy = false
    @State private var error: String?
    @State private var info: String?
    @FocusState private var focus: Field?

    var body: some View {
        ZStack {
            AmbientBackground()
            ScrollView {
                VStack(spacing: 22) {
                    VStack(spacing: 6) {
                        AvatarView(companion: Companion.presets[0], mood: .happy, size: 132)
                        Text(verbatim: "Lumina Bot").font(.system(size: 24, weight: .bold))
                        Text("Your companion that keeps your day on track.")
                            .font(.system(size: 15))
                            .foregroundStyle(Theme.muted)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.top, 28)

                    card
                }
                .padding(.horizontal, 20)
                .frame(maxWidth: 460)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .foregroundStyle(Theme.text)
        .tint(Theme.accent)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text(title).font(.system(size: 26, weight: .bold))
                Text(subtitle).font(.system(size: 15)).foregroundStyle(Theme.muted)
            }

            if mode != .forgot {
                googleButton
                HStack(spacing: 12) {
                    Rectangle().fill(Theme.borderStrong).frame(height: 1)
                    Text("or").font(.system(size: 13)).foregroundStyle(Theme.muted)
                    Rectangle().fill(Theme.borderStrong).frame(height: 1)
                }
                .accessibilityHidden(true)

                HStack(spacing: 4) {
                    tab("Sign in", .signIn)
                    tab("Create account", .signUp)
                }
                .padding(4)
                .background(Theme.elevated, in: Capsule())
            }

            if let error {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.system(size: 14))
                    .foregroundStyle(Color(hex: 0xf8a5a5))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let info {
                Label(info, systemImage: "envelope")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.textSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            field("Email") {
                TextField("you@example.com", text: $email, prompt: .hint("you@example.com"))
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($focus, equals: .email)
                    .submitLabel(mode == .forgot ? .send : .next)
                    .onSubmit { if mode == .forgot { Task { await forgot() } } else { focus = .password } }
            }

            if mode != .forgot {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Password").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.textSecondary)
                        Spacer()
                        if mode == .signIn {
                            Button("Forgot password?") { switchTo(.forgot) }
                                .font(.system(size: 13, weight: .medium))
                        }
                    }
                    passwordField($password, placeholder: LocalizedStringKey(mode == .signUp ? "At least 8 characters" : "Your password"),
                             field: .password, content: mode == .signIn ? .password : .newPassword)
                }
                if mode == .signUp {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Confirm password").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.textSecondary)
                        passwordField($confirm, placeholder: "Repeat your password", field: .confirm, content: .newPassword)
                    }
                }
            }

            Button {
                Task { if mode == .forgot { await forgot() } else { await submit() } }
            } label: {
                Group {
                    if busy { ProgressView().tint(.white) } else { Text(buttonTitle) }
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(busy || !ready)
            .opacity(ready ? 1 : 0.55)

            if mode == .forgot {
                Button("← Back to sign in") { switchTo(.signIn) }
                    .font(.system(size: 14, weight: .medium))
                    .frame(maxWidth: .infinity)
            }
        }
        .padding(22)
        .glass(RoundedRectangle(cornerRadius: 26, style: .continuous), tint: 0.6)
    }

    /// Signs in, or creates the account the first time (same as the website).
    private var googleButton: some View {
        Button {
            Task { await google() }
        } label: {
            HStack(spacing: 10) {
                if googleBusy {
                    ProgressView().tint(Theme.text)
                } else {
                    Image("GoogleG").resizable().scaledToFit().frame(width: 18, height: 18)
                }
                Text("Continue with Google").font(.system(size: 16, weight: .semibold))
            }
            .frame(maxWidth: .infinity)
            .frame(height: 50)
            .background(Theme.elevated, in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.borderStrong, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(busy || googleBusy)
    }

    private func google() async {
        guard !busy, !googleBusy else { return }
        googleBusy = true
        error = nil
        info = nil
        defer { googleBusy = false }
        do {
            try await auth.signInWithGoogle()
        } catch is CancellationError {
            // closed the sheet: nothing to say
        } catch {
            self.error = APIError.describe(error)
        }
    }

    private var title: LocalizedStringKey {
        switch mode {
        case .signIn: return "Welcome back"
        case .signUp: return "Create your account"
        case .forgot: return "Reset your password"
        }
    }

    private var subtitle: LocalizedStringKey {
        switch mode {
        case .forgot: return "Enter the email on your account and we'll send you a link to reset your password."
        default: return "Use your Lumina account, or create a new one."
        }
    }

    private var buttonTitle: LocalizedStringKey {
        switch mode {
        case .signIn: return "Sign in"
        case .signUp: return "Create account"
        case .forgot: return "Send reset link"
        }
    }

    private var ready: Bool {
        let hasMail = !email.trimmingCharacters(in: .whitespaces).isEmpty
        switch mode {
        case .forgot: return hasMail
        case .signIn: return hasMail && !password.isEmpty
        case .signUp: return hasMail && !password.isEmpty && !confirm.isEmpty
        }
    }

    private func tab(_ label: LocalizedStringKey, _ m: Mode) -> some View {
        Button { switchTo(m) } label: {
            Text(label)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(mode == m ? Theme.text : Theme.muted)
                .frame(maxWidth: .infinity)
                .frame(height: 38)
                .background { if mode == m { Capsule().fill(Theme.hover) } }
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    private func field<C: View>(_ label: LocalizedStringKey, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.textSecondary)
            content().inputStyle()
        }
    }

    private func passwordField(_ text: Binding<String>, placeholder: LocalizedStringKey, field: Field,
                          content: UITextContentType) -> some View {
        HStack {
            Group {
                if showPassword {
                    TextField(placeholder, text: text, prompt: .hint(verbatim: placeholder))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } else {
                    SecureField(placeholder, text: text, prompt: .hint(verbatim: placeholder))
                }
            }
            .textContentType(content)
            .focused($focus, equals: field)
            .submitLabel(field == .password && mode == .signUp ? .next : .go)
            .onSubmit {
                if field == .password && mode == .signUp { focus = .confirm } else { Task { await submit() } }
            }
            Button { showPassword.toggle() } label: {
                Image(systemName: showPassword ? "eye.slash" : "eye").foregroundStyle(Theme.muted)
            }
            .accessibilityLabel(LocalizedStringKey(showPassword ? "Hide password" : "Show password"))
        }
        .inputStyle()
    }

    private func switchTo(_ m: Mode) {
        withAnimation(.easeOut(duration: 0.15)) { mode = m }
        error = nil
        if m != .forgot { info = nil }
        confirm = ""
    }

    private func submit() async {
        guard !busy, ready else { return }
        busy = true
        error = nil
        info = nil
        defer { busy = false }
        let mail = email.trimmingCharacters(in: .whitespaces)
        do {
            switch mode {
            case .signIn:
                try await auth.signIn(email: mail, password: password)
            case .signUp:
                guard password.count >= 8 else {
                    error = String(localized: "Use at least 8 characters for your password.")
                    return
                }
                guard password == confirm else {
                    error = String(localized: "The passwords don't match.")
                    return
                }
                let signedIn = try await auth.signUp(email: mail, password: password)
                if !signedIn {
                    switchTo(.signIn)
                    info = String(localized: "Check your email and tap the confirmation link, then sign in here.")
                }
            case .forgot:
                break
            }
        } catch {
            self.error = APIError.describe(error)
        }
    }

    private func forgot() async {
        let mail = email.trimmingCharacters(in: .whitespaces)
        guard !mail.isEmpty else {
            error = String(localized: "Enter your email first.")
            focus = .email
            return
        }
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await auth.sendPasswordReset(email: mail)
            info = String(localized: "We sent a reset link to \(mail). Set a new password there, then sign in here.")
        } catch {
            self.error = APIError.describe(error)
        }
    }
}

private extension View {
    func inputStyle() -> some View {
        padding(.horizontal, 14)
            .frame(minHeight: 48)
            .background(Theme.elevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.borderStrong, lineWidth: 1))
    }
}
