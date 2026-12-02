import SwiftUI

struct AuthView: View {
    @Environment(AuthService.self) private var auth

    private enum Mode: String, CaseIterable { case signIn = "Sign in", signUp = "Create account" }
    private enum Field { case email, password }

    @State private var mode: Mode = .signIn
    @State private var email = ""
    @State private var password = ""
    @State private var busy = false
    @State private var error: String?
    @State private var info: String?
    @FocusState private var focus: Field?

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                VStack(spacing: 12) {
                    Image("Logo")
                        .resizable()
                        .frame(width: 64, height: 64)
                    Text("Lumina")
                        .font(.largeTitle.bold())
                    Text("Think, create, and explore.")
                        .foregroundStyle(.secondary)
                }
                .padding(.top, 56)

                Picker("", selection: $mode) {
                    ForEach(Mode.allCases, id: \.self) { Text(LocalizedStringKey($0.rawValue)) }
                }
                .pickerStyle(.segmented)

                VStack(spacing: 12) {
                    TextField("Email", text: $email)
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focus, equals: .email)
                        .submitLabel(.next)
                        .onSubmit { focus = .password }
                        .fieldStyle()

                    SecureField("Password", text: $password)
                        .textContentType(mode == .signIn ? .password : .newPassword)
                        .focused($focus, equals: .password)
                        .submitLabel(.go)
                        .onSubmit { Task { await submit() } }
                        .fieldStyle()
                }

                if let error {
                    Label(error, systemImage: "exclamationmark.circle")
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if let info {
                    Label(info, systemImage: "envelope")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                Button {
                    Task { await submit() }
                } label: {
                    Group {
                        if busy { ProgressView().tint(.black) } else { Text(LocalizedStringKey(mode.rawValue)).fontWeight(.semibold) }
                    }
                    .foregroundStyle(.black)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background(.white, in: Capsule())
                    .opacity(email.isEmpty || password.isEmpty ? 0.5 : 1)
                }
                .buttonStyle(.plain)
                .disabled(busy || email.isEmpty || password.isEmpty)

                if mode == .signIn {
                    Button("Forgot password?") { Task { await forgot() } }
                        .font(.footnote)
                        .disabled(busy)
                }
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: 460)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.background.ignoresSafeArea())
    }

    private func submit() async {
        guard !busy, !email.isEmpty, !password.isEmpty else { return }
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
                guard password.count >= 6 else {
                    error = String(localized: "Use at least 6 characters for your password.")
                    return
                }
                let signedIn = try await auth.signUp(email: mail, password: password)
                if !signedIn {
                    info = String(localized: "Check your email and tap the confirmation link, then sign in here.")
                    mode = .signIn
                }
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
    func fieldStyle() -> some View {
        padding(.horizontal, 16)
            .frame(height: 50)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14))
    }
}
