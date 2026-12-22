import SwiftUI

/// What the Face ID lock (Shared/AppLock.swift) puts over the app: Lumi
/// asleep on the theme's background, plus the unlock button once it's
/// really locked.
struct LockView: View {
    private let lock = AppLock.shared

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            VStack(spacing: 18) {
                AvatarView(companion: Companion.presets[0], mood: .sleepy, size: 150, animate: lock.locked)
                    .accessibilityHidden(true)
                if lock.locked {
                    Text(verbatim: String(localized: "Lumina Bot is locked"))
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

/// You › Face ID lock.
struct LockSettings: View {
    /// Notifications are worded differently while the lock is on.
    var onChange: () -> Void = {}
    @State private var lock = AppLock.shared

    var body: some View {
        Form {
            Group {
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
                    Text("Asks for Face ID when you open Lumina Bot or come back to it. Your iPhone's passcode always works too, so you can't get locked out.\n\nWith the lock on, your chats are hidden in the app switcher, the daily check-in's notification doesn't show what it says, and a call's captions stay off the Lock Screen. Reminders still show their title.")
                }
            }
            }
            .themedRows()
        }
        .scrollContentBackground(.hidden)
        .background(AmbientBackground())
        .navigationTitle(Text(verbatim: lock.title))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { lock.problem = nil }
        .onChange(of: lock.isOn) { _, _ in onChange() }
    }
}
