import SwiftUI

/// What the Face ID lock (Core/AppLock.swift) puts over the app: the moon on
/// the theme's background, plus the unlock button once it's really locked.
struct LockView: View {
    private let lock = AppLock.shared

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            VStack(spacing: 18) {
                LuminaLogo(size: 72)
                if lock.locked {
                    Text(verbatim: String(localized: "Lumina is locked"))
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(Theme.text)
                }
            }
            // Above the middle, where iOS puts its Face ID box.
            .offset(y: -150)
        }
        .overlay(alignment: .bottom) {
            if lock.locked {
                Button { Task { await lock.unlock() } } label: {
                    Label { Text(verbatim: lock.unlockLabel) } icon: { Image(systemName: lock.icon) }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(lock.asking)
                .padding(.bottom, 40)
            }
        }
    }
}

/// Settings › Face ID lock.
struct LockSettings: View {
    @State private var lock = AppLock.shared

    var body: some View {
        List {
            Section {
                Toggle(isOn: Binding(get: { lock.isOn }, set: { on in Task { await lock.setOn(on) } })) {
                    Text(verbatim: lock.title)
                }
                .disabled(lock.asking)
                if lock.isOn {
                    Picker("Lock", selection: $lock.delay) {
                        ForEach(AppLock.delays, id: \.self) { Text(verbatim: AppLock.delayName($0)).tag($0) }
                    }
                }
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    if let problem = lock.problem { Text(verbatim: problem).foregroundStyle(Theme.danger) }
                    Text("Asks for Face ID when you open Lumina or come back to it. Your iPhone's passcode always works too, so you can't get locked out. Your chats are also hidden in the app switcher.")
                }
            }
            .themedRows()
        }
        .themedList()
        .navigationTitle(Text(verbatim: lock.title))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { lock.problem = nil }
    }
}
