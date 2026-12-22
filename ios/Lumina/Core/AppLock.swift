import LocalAuthentication
import Observation
import SwiftUI
import UIKit

/// The Face ID lock (Settings › Face ID lock). The same file is in both
/// apps: ios/Lumina/Core and ios-bot/LuminaBot/Shared. Keep them in step.
///
/// What it promises:
/// - It never locks you out. It asks iOS for "device owner" sign-in, which
///   is Face ID or Touch ID with the iPhone's passcode as the way back in.
///   With no passcode on the phone there is nothing to check against, so
///   the lock can't be turned on, and one that was on lets you in.
/// - It covers everything. The cover is a window of its own above the app,
///   so sheets, menus and a call screen are under it too.
/// - Nothing shows in the app switcher: the cover goes up as soon as the
///   app stops being the one in front, even before the lock's delay is up.
///
/// The app never sees your face, fingerprint or passcode: iOS answers yes or no.
@MainActor
@Observable
final class AppLock {
    static let shared = AppLock()

    /// Turned on in Settings.
    private(set) var isOn: Bool
    /// The app is waiting for Face ID or the passcode.
    private(set) var locked = false
    /// iOS is showing its Face ID or passcode prompt for us.
    private(set) var asking = false
    /// Why the switch in Settings didn't move.
    var problem: String? = nil
    /// Minutes away from the app before it locks (0 is at once).
    var delay: Int { didSet { if !demo { UserDefaults.standard.set(delay, forKey: Self.delayKey) } } }

    static let delays = [0, 1, 5, 15, 60]

    // Not under "set.", so resetting the app's settings can't switch the lock off.
    private static let onKey = "lock.on"
    private static let delayKey = "lock.delay"

    /// Screenshot mode, except for the run that tries the real prompt.
    private let demo = DemoMode.isOn && DemoMode.screen != "lock-live"

    @ObservationIgnored private var started = false
    /// Ask once on the way back in, not each time the prompt closes (closing
    /// it makes the app active again, which would ask in a loop).
    @ObservationIgnored private var askWhenActive = false
    /// When the app went to the background, on a clock that keeps counting
    /// while the phone sleeps and that changing the time can't fool.
    @ObservationIgnored private var leftAt: ContinuousClock.Instant?
    @ObservationIgnored private var covers: [ObjectIdentifier: UIWindow] = [:]

    private init() {
        if DemoMode.isOn {
            isOn = ["lock", "lock-live", "settings-lock"].contains(DemoMode.screen)
            delay = 0
        } else {
            isOn = UserDefaults.standard.bool(forKey: Self.onKey)
            delay = UserDefaults.standard.integer(forKey: Self.delayKey)
        }
    }

    // MARK: - What the phone has

    enum Method { case faceID, touchID, passcode, none }

    /// How this phone would unlock the app right now.
    var method: Method {
        if demo { return .faceID }
        let c = LAContext()
        guard c.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return .none }
        // biometryType is filled in by the check above. Face ID can be there
        // but switched off for this app; then the passcode is what's asked.
        guard c.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return .passcode }
        switch c.biometryType {
        case .faceID, .opticID: return .faceID
        case .touchID: return .touchID
        default: return .passcode
        }
    }

    // MARK: - Turning it on and off

    /// Both ways ask first: on, so you know it works before you rely on it;
    /// off, so someone holding your unlocked phone can't remove it.
    func setOn(_ on: Bool) async {
        guard on != isOn, !asking else { return }
        problem = nil
        if demo { isOn = on; return }
        switch await ask(on ? String(localized: "Turn on the lock") : String(localized: "Turn off the lock")) {
        case .yes:
            save(on)
        case .noPasscode:
            if on { problem = String(localized: "Set a passcode on your iPhone first (Settings › Face ID & Passcode). The lock uses it as the way back in.") }
            else { save(false) }
        case .cancelled:
            break
        case .no:
            problem = String(localized: "That didn't work. Try again.")
        }
    }

    private func save(_ on: Bool) {
        isOn = on
        UserDefaults.standard.set(on, forKey: Self.onKey)
        if !on { locked = false; uncoverAll() }
    }

    // MARK: - Locking

    /// Called once, before the first window, so a locked app never shows a
    /// frame of its chats.
    func start() {
        guard !started else { return }
        started = true
        if isOn && DemoMode.screen != "settings-lock" {
            locked = true
            askWhenActive = !demo
        }
        observe(UIScene.willConnectNotification) { lock, scene in
            if lock.locked { lock.cover(scene) }
        }
        observe(UIScene.willDeactivateNotification) { lock, scene in
            // Not for our own Face ID prompt over Settings.
            if lock.isOn, !lock.asking { lock.cover(scene) }
        }
        observe(UIScene.didActivateNotification) { lock, scene in lock.cameBack(scene) }
        observe(UIScene.didDisconnectNotification) { lock, scene in
            lock.covers[ObjectIdentifier(scene)] = nil
        }
        observe(UIApplication.didEnterBackgroundNotification) { lock, _ in lock.left() }
        observe(UIApplication.willEnterForegroundNotification) { lock, _ in lock.lockIfAwayLongEnough() }
    }

    private func observe(_ name: Notification.Name, _ run: @escaping @MainActor (AppLock, UIWindowScene) -> Void) {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { note in
            // UIKit posts these on the main thread; answering in place (not in
            // a Task) puts the cover up before iOS takes the switcher's picture.
            nonisolated(unsafe) let object = note.object
            MainActor.assumeIsolated {
                if let scene = object as? UIWindowScene {
                    run(AppLock.shared, scene)
                } else if object is UIApplication,
                          let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first {
                    run(AppLock.shared, scene)
                }
            }
        }
    }

    private func left() {
        guard isOn, !demo else { return }
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes { cover(scene) }
        leftAt = ContinuousClock.now
        if delay == 0 { locked = true }
        if locked { askWhenActive = true }
    }

    private func lockIfAwayLongEnough() {
        guard isOn, !locked, let leftAt else { return }
        if ContinuousClock.now - leftAt >= .seconds(delay * 60) {
            locked = true
            askWhenActive = true
        }
    }

    private func cameBack(_ scene: UIWindowScene) {
        guard locked else { uncover(scene); return }
        cover(scene)
        guard askWhenActive else { return }
        askWhenActive = false
        Task { await unlock() }
    }

    /// The prompt, from the lock screen's button or on the way back in.
    func unlock() async {
        guard locked, !demo else { return }
        switch await ask(String(localized: "Unlock your chats")) {
        case .yes:
            locked = false
            uncoverAll()
        case .noPasscode:
            // The passcode was taken off the phone (that needs the passcode),
            // so there's nothing left to check: let the owner in, lock off.
            save(false)
        case .cancelled, .no:
            break // stays locked, with the button to try again
        }
    }

    // MARK: - Asking iOS

    private enum Answer { case yes, no, cancelled, noPasscode }

    private func ask(_ reason: String) async -> Answer {
        guard !asking else { return .cancelled }
        asking = true
        defer { asking = false }
        let context = LAContext()
        do {
            return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) ? .yes : .no
        } catch let e as LAError {
            switch e.code {
            case .passcodeNotSet: return .noPasscode
            case .userCancel, .systemCancel, .appCancel: return .cancelled
            default: return .no
            }
        } catch {
            return .no
        }
    }

    // MARK: - The cover

    private func cover(_ scene: UIWindowScene) {
        let id = ObjectIdentifier(scene)
        guard covers[id] == nil else { return }
        let w = UIWindow(windowScene: scene)
        w.windowLevel = .alert + 1
        let host = UIHostingController(rootView: LockView())
        host.overrideUserInterfaceStyle = Theme.isDark ? .dark : .light
        w.rootViewController = host
        w.accessibilityViewIsModal = true
        w.isHidden = false
        host.view.layoutIfNeeded()
        covers[id] = w
    }

    private func uncover(_ scene: UIWindowScene) {
        guard let w = covers.removeValue(forKey: ObjectIdentifier(scene)) else { return }
        UIView.animate(withDuration: 0.18, animations: { w.alpha = 0 }) { _ in w.isHidden = true }
    }

    private func uncoverAll() {
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes { uncover(scene) }
    }

    // MARK: - Words

    /// "Face ID lock", named after what the phone has.
    var title: String {
        switch method {
        case .faceID: return String(localized: "Face ID lock")
        case .touchID: return String(localized: "Touch ID lock")
        case .passcode, .none: return String(localized: "Passcode lock")
        }
    }

    var icon: String {
        switch method {
        case .faceID: return "faceid"
        case .touchID: return "touchid"
        case .passcode, .none: return "lock"
        }
    }

    var unlockLabel: String {
        switch method {
        case .faceID: return String(localized: "Unlock with Face ID")
        case .touchID: return String(localized: "Unlock with Touch ID")
        case .passcode, .none: return String(localized: "Unlock with passcode")
        }
    }

    static func delayName(_ minutes: Int) -> String {
        switch minutes {
        case 0: return String(localized: "Right away")
        case 1: return String(localized: "After 1 minute")
        case 60: return String(localized: "After 1 hour")
        default: return String(localized: "After \(minutes) minutes")
        }
    }
}
