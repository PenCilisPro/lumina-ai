// Both iPhone apps carry this file and it must be the same in each:
// ios/Lumina/Views/SignIn.swift and ios-bot/LuminaBot/Shared/SignIn.swift.
// test/ios-shared.test.js checks it.

import SwiftUI

/// The first screen, signed out: the app's own picture filling the night,
/// what it's for, and two ways in. "Continue with email" opens
/// `EmailSignIn` on top. The website's front page and sign-in are the same
/// idea (landing.html, login.html; DESIGN.md, "The front door").
struct WelcomeScreen<Art: View>: View {
    let title: LocalizedStringKey
    var subtitle: LocalizedStringKey? = nil
    /// Things people ask, shown one after another as the message you'd send.
    var asks: [LocalizedStringKey] = []
    let signInTitle: LocalizedStringKey
    @ViewBuilder var art: Art

    @Environment(AuthService.self) private var auth
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var emailOpen = false
    @State private var googleBusy = false
    @State private var error: String?
    @State private var ask = 0

    /// The edge of the picture (css/stage.css has the same). Always night,
    /// whatever the theme: it carries on from the launch screen.
    static var night: Color { Color(hex: 0x070916) }
    private let ink = Color(hex: 0xf4f5fb)

    var body: some View {
        ZStack(alignment: .bottom) {
            Self.night.ignoresSafeArea()
            art
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .ignoresSafeArea()
                .accessibilityHidden(true)
            // The words and buttons always sit on plain night.
            LinearGradient(stops: [.init(color: Self.night.opacity(0), location: 0),
                                   .init(color: Self.night.opacity(0.9), location: 0.42),
                                   .init(color: Self.night, location: 0.62)],
                           startPoint: .top, endPoint: .bottom)
                .frame(height: 520)
                .ignoresSafeArea()
                .allowsHitTesting(false)

            VStack(alignment: .leading, spacing: 0) {
                if !asks.isEmpty {
                    Text(asks[ask % asks.count])
                        .font(.system(size: 17))
                        .padding(.horizontal, 18)
                        .padding(.vertical, 11)
                        .background(Color(hex: Theme.mix(Theme.accentA, 0x070916, 0.5)),
                                    in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                        .id(ask)
                        .transition(.asymmetric(insertion: .opacity.combined(with: .offset(y: 14)),
                                                removal: .opacity.combined(with: .offset(y: -10))))
                        .frame(maxWidth: .infinity, minHeight: 72, alignment: .bottomTrailing)
                        .accessibilityHidden(true)
                        .padding(.bottom, 22)
                }
                Text(title)
                    .font(.system(size: 42, weight: .bold))
                    .tracking(-0.8)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let subtitle {
                    Text(subtitle)
                        .font(.system(size: 18))
                        .foregroundStyle(ink.opacity(0.76))
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 8)
                }
                if let error {
                    Text(error)
                        .font(.system(size: 15))
                        .foregroundStyle(Color(hex: 0xfca5a5))
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 14)
                }
                VStack(spacing: 10) {
                    Button { Task { await google() } } label: {
                        HStack(spacing: 10) {
                            if googleBusy {
                                ProgressView().tint(Self.night)
                            } else {
                                Image("GoogleG").resizable().scaledToFit().frame(width: 20, height: 20)
                            }
                            Text("Continue with Google")
                        }
                        .wideButton()
                        .foregroundStyle(Self.night)
                        .background(ink, in: Capsule())
                    }
                    .disabled(googleBusy)
                    Button { error = nil; emailOpen = true } label: {
                        Text("Continue with email")
                            .wideButton()
                            .foregroundStyle(ink)
                            .background(ink.opacity(0.13), in: Capsule())
                    }
                }
                .buttonStyle(PressableStyle())
                .padding(.top, 26)
                AgreementLine(color: ink.opacity(0.66), linkColor: ink.opacity(0.9))
                    .padding(.top, 14)
            }
            .foregroundStyle(ink)
            .padding(.horizontal, 24)
            .padding(.bottom, 10)
            .frame(maxWidth: 520)
        }
        .sheet(isPresented: $emailOpen) {
            EmailSignIn(title: signInTitle).environment(auth)
        }
        .onAppear { if DemoMode.screen.hasPrefix("signin-") { emailOpen = true } }
        .task {
            guard asks.count > 1, !reduceMotion, !DemoMode.isOn else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3.2))
                guard !Task.isCancelled else { return }
                withAnimation(.spring(response: 0.5, dampingFraction: 0.86)) { ask = (ask + 1) % asks.count }
            }
        }
    }

    /// Signs in, or creates the account the first time (same as the website).
    private func google() async {
        guard !googleBusy else { return }
        googleBusy = true
        error = nil
        defer { googleBusy = false }
        do {
            try await auth.signInWithGoogle()
        } catch is CancellationError {
            // closed the sheet: nothing to say
        } catch {
            self.error = SignInWords.describe(error)
        }
    }
}

/// Email first, then the password: signing in, creating an account and a
/// forgotten password, in one sheet (js/login.js on the website).
struct EmailSignIn: View {
    let title: LocalizedStringKey

    @Environment(AuthService.self) private var auth
    @Environment(\.dismiss) private var dismiss

    private enum Mode { case signIn, signUp, forgot }
    private enum Step { case email, password, sent }
    private enum Field { case email, password }

    @State private var mode: Mode = .signIn
    @State private var step: Step = .email
    @State private var email = ""
    @State private var password = ""
    @State private var showPassword = false
    @State private var busy = false
    @State private var error: String?
    @State private var note: String?
    @FocusState private var focus: Field?

    private var address: String { email.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button { back() } label: {
                    Image(systemName: step == .password || mode == .forgot ? "chevron.left" : "xmark")
                        .circleButton(size: 44)
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel(Text(step == .password || mode == .forgot ? "Back" : "Close"))
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.top, 16)

            ScrollView {
                VStack(spacing: 14) {
                    Text(heading)
                        .font(.system(size: 30, weight: .bold))
                        .tracking(-0.4)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    if let detail {
                        Text(detail)
                            .font(.system(size: 16))
                            .foregroundStyle(Theme.textSecondary)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let note {
                        Text(note)
                            .font(.system(size: 15))
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(14)
                            .background(Theme.success.opacity(0.16), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    if step == .sent { sentActions } else { form }
                }
                .padding(.horizontal, 24)
                .padding(.top, 20)
                .padding(.bottom, 32)
                .frame(maxWidth: 460)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .foregroundStyle(Theme.text)
        .tint(Theme.accent)
        .background(Theme.background.ignoresSafeArea())
        .presentationBackground(Theme.background)
        .presentationCornerRadius(28)
        .preferredColorScheme(Theme.scheme)
        .interactiveDismissDisabled(busy)
        .onAppear(perform: begin)
    }

    // MARK: Pieces

    private var form: some View {
        VStack(spacing: 14) {
            HStack(spacing: 8) {
                TextField("Email", text: $email, prompt: .hint("Email"))
                    .textContentType(.username)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($focus, equals: .email)
                    .submitLabel(mode == .forgot ? .send : .continue)
                    .onSubmit { Task { await go() } }
                    .disabled(step == .password)
                    .foregroundStyle(step == .password ? Theme.textSecondary : Theme.text)
                if step == .password {
                    Button("Edit") { back() }
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.text)
                        .frame(minWidth: 44, minHeight: 44)
                }
            }
            .signInField(bad: error != nil && step == .email, on: focus == .email)

            if step == .password {
                HStack(spacing: 8) {
                    Group {
                        if showPassword {
                            TextField("Password", text: $password, prompt: .hint(passwordHint))
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                        } else {
                            SecureField("Password", text: $password, prompt: .hint(passwordHint))
                        }
                    }
                    .textContentType(mode == .signUp ? .newPassword : .password)
                    .focused($focus, equals: .password)
                    .submitLabel(.go)
                    .onSubmit { Task { await go() } }
                    Button { showPassword.toggle() } label: {
                        Image(systemName: showPassword ? "eye.slash" : "eye")
                            .foregroundStyle(Theme.muted)
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(Text(showPassword ? "Hide password" : "Show password"))
                }
                .signInField(bad: error != nil, on: focus == .password)
            }

            if let error {
                Text(error)
                    .font(.system(size: 15))
                    .foregroundStyle(Color(hex: Theme.isDark ? 0xfca5a5 : 0xb42318))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            primary(buttonTitle) { await go() }

            if mode == .signIn && step == .password {
                quiet("Forgot password?") { switchTo(.forgot) }
            }
            HStack(spacing: 2) {
                if mode != .forgot {
                    Text(mode == .signIn ? "New to Lumina?" : "Already have an account?").foregroundStyle(Theme.textSecondary)
                }
                quiet(mode == .signIn ? "Create account" : mode == .signUp ? "Sign in" : "Back to sign in") {
                    switchTo(mode == .signIn ? .signUp : .signIn)
                }
            }
            .font(.system(size: 16))
            AgreementLine(color: Theme.muted, linkColor: Theme.textSecondary)
        }
        .padding(.top, 12)
    }

    private var sentActions: some View {
        VStack(spacing: 8) {
            primary("Send it again") { await sendAgain() }
            quiet("Back to sign in") { switchTo(.signIn) }
        }
        .padding(.top, 12)
    }

    private func primary(_ label: LocalizedStringKey, _ action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: {
            Group {
                if busy { ProgressView().tint(Theme.background) } else { Text(label) }
            }
            .wideButton()
            .foregroundStyle(Theme.background)
            .background(Theme.text, in: Capsule())
        }
        .buttonStyle(PressableStyle())
        .disabled(busy)
    }

    private func quiet(_ label: LocalizedStringKey, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 16, weight: .semibold))
                .fixedSize()
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 6)
                .frame(minHeight: 44)
        }
        .buttonStyle(PressableStyle())
        .disabled(busy)
    }

    // MARK: Words

    private var heading: LocalizedStringKey {
        if step == .sent { return "Check your inbox" }
        switch mode {
        case .signIn: return step == .password ? "Enter your password" : title
        case .signUp: return step == .password ? "Choose a password" : "Create your account"
        case .forgot: return "Reset your password"
        }
    }

    private var detail: String? {
        if step == .sent {
            return mode == .forgot
                ? SignInWords.fill(String(localized: "If {email} has an account, a reset link is on its way."), address)
                : SignInWords.fill(String(localized: "We sent a confirmation link to {email}. Open it to finish creating your account."), address)
        }
        return mode == .forgot ? String(localized: "Enter the email on your account and we'll send you a link to reset your password.") : nil
    }

    private var passwordHint: LocalizedStringKey { mode == .signUp ? "At least 8 characters" : "Password" }

    private var buttonTitle: LocalizedStringKey {
        if mode == .forgot { return "Send reset link" }
        if step == .email { return "Continue" }
        return mode == .signUp ? "Create account" : "Sign in"
    }

    // MARK: Steps

    private func begin() {
        // Pictures of each step (-LuminaScreen signin-email, signin-password, signin-new, signin-sent)
        switch DemoMode.screen {
        case "signin-email": break
        case "signin-password": email = "alex@example.com"; step = .password
        case "signin-new": email = "alex@example.com"; mode = .signUp; step = .password
        case "signin-sent": email = "alex@example.com"; mode = .signUp; step = .sent
        default: focus = .email
        }
    }

    private func move(_ to: Step) {
        withAnimation(.easeOut(duration: 0.2)) { step = to }
        error = nil
        note = nil
        switch to {
        case .email: password = ""; focus = .email
        case .password: focus = .password
        case .sent: password = ""; focus = nil
        }
    }

    private func back() {
        if step == .password { move(.email) }
        else if mode == .forgot { switchTo(.signIn) }
        else { dismiss() }
    }

    private func switchTo(_ m: Mode) {
        withAnimation(.easeOut(duration: 0.2)) { mode = m }
        password = ""
        // Between signing in and creating an account, keep the email they typed.
        move(step == .password && m != .forgot ? .password : .email)
    }

    private func go() async {
        guard !busy else { return }
        error = nil
        note = nil
        guard address.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#, options: .regularExpression) != nil else {
            error = String(localized: "Please enter a valid email address.")
            focus = .email
            return
        }
        if mode == .forgot {
            await run { try await auth.sendPasswordReset(email: address); move(.sent) }
            return
        }
        if step == .email { move(.password); return }
        if mode == .signIn {
            guard !password.isEmpty else { error = String(localized: "Please enter your password."); focus = .password; return }
            await run { try await auth.signIn(email: address, password: password) }
            return
        }
        guard password.count >= 8 else {
            error = String(localized: "Use at least 8 characters for your password.")
            focus = .password
            return
        }
        await run {
            switch try await auth.signUp(email: address, password: password) {
            case .signedIn: break
            case .confirmByEmail: move(.sent)
            case .alreadyExists:
                switchTo(.signIn)
                note = String(localized: "You already have an account with this email. Sign in with its password.")
            }
        }
    }

    private func sendAgain() async {
        guard !busy else { return }
        note = nil
        await run {
            if mode == .forgot { try await auth.sendPasswordReset(email: address) } else { try await auth.resendSignUp(email: address) }
            note = String(localized: "Sent. It can take a minute to arrive.")
        }
        if step == .sent, let error { note = error; self.error = nil }
    }

    private func run(_ work: () async throws -> Void) async {
        busy = true
        defer { busy = false }
        do { try await work() } catch { self.error = SignInWords.describe(error) }
    }
}

/// "By continuing, you agree to:" with the two pages, on the website.
struct AgreementLine: View {
    let color: Color
    let linkColor: Color

    var body: some View {
        VStack(spacing: 2) {
            Text("By continuing, you agree to:").foregroundStyle(color)
            HStack(spacing: 6) {
                link("Terms of Service", "terms.html")
                Text(verbatim: "·").foregroundStyle(color)
                link("Privacy Policy", "privacy.html")
            }
        }
        .font(.system(size: 13))
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
    }

    private func link(_ label: LocalizedStringKey, _ page: String) -> some View {
        Link(destination: LuminaConfig.backendURL.appendingPathComponent(page)) {
            Text(label).underline().foregroundStyle(linkColor).frame(minHeight: 32)
        }
    }
}

/// Supabase's own error texts, said plainly (js/auth.js friendlyError).
enum SignInWords {
    static func describe(_ error: Error) -> String {
        let raw = APIError.describe(error)
        let low = raw.lowercased()
        if low.contains("invalid login credentials") { return String(localized: "Wrong email or password.") }
        if low.contains("email not confirmed") { return String(localized: "Please confirm your email first. Check your inbox.") }
        if low.contains("already registered") { return String(localized: "You already have an account with this email. Sign in with its password.") }
        if low.contains("email rate limit") { return String(localized: "Too many emails sent. Please wait a minute and try again.") }
        if low.contains("rate limit") || low.contains("for security purposes") { return String(localized: "Too many attempts. Please wait a moment and try again.") }
        return raw
    }

    /// The website's strings carry {email}; both share one translation.
    static func fill(_ text: String, _ email: String) -> String { text.replacingOccurrences(of: "{email}", with: email) }
}

private extension View {
    func wideButton() -> some View {
        font(.system(size: 17, weight: .semibold))
            .frame(maxWidth: .infinity)
            .frame(minHeight: 54)
            .contentShape(Capsule())
    }

    func signInField(bad: Bool, on: Bool) -> some View {
        font(.system(size: 17))
            .padding(.leading, 20)
            .padding(.trailing, 8)
            .frame(minHeight: 54)
            .overlay(Capsule().strokeBorder(bad ? Theme.danger : on ? Theme.accent : Theme.borderStrong, lineWidth: on ? 2 : 1))
            .contentShape(Capsule())
    }
}
