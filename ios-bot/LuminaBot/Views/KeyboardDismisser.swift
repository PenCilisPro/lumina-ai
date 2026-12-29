import SwiftUI
import UIKit

/// Puts the keyboard away when you tap anywhere outside a text box.
///
/// A SwiftUI tap gesture on the chat wasn't enough on a real iPhone: the
/// messages fill most of the screen and each one has its own hold gesture,
/// which takes the tap first, and a finger that moves a little starts a tiny
/// scroll instead of a tap. In the Simulator a mouse click lands cleanly on
/// the empty background, so it looked fine there.
///
/// This watches every tap on the window itself and lets it carry on to
/// whatever was tapped (buttons still work). Taps inside a text box, or inside
/// an area marked with `.keepsKeyboard(_:)` (the composer), leave it up.
@MainActor
final class KeyboardDismisser: NSObject, UIGestureRecognizerDelegate {
    static let shared = KeyboardDismisser()

    /// Window-space frames where a tap keeps the keyboard up, by name.
    var keepAreas: [String: CGRect] = [:]
    private var windows: [ObjectIdentifier: UITapGestureRecognizer] = [:]

    func attach(to window: UIWindow) {
        let key = ObjectIdentifier(window)
        guard windows[key] == nil else { return }
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        tap.cancelsTouchesInView = false
        tap.delaysTouchesBegan = false
        tap.delaysTouchesEnded = false
        tap.requiresExclusiveTouchType = false
        tap.delegate = self
        window.addGestureRecognizer(tap)
        windows[key] = tap
    }

    @objc private func tapped(_ g: UITapGestureRecognizer) {
        guard g.state == .ended, let window = g.view as? UIWindow else { return }
        let point = g.location(in: window)
        if keepAreas.values.contains(where: { $0.contains(point) }) { return }
        if let hit = window.hitTest(point, with: nil), Self.isTextInput(hit) { return }
        // The photo and camera panel reaches past the message box, to the screen's edge.
        if AttachDock.shared.isOpen, let box = keepAreas["composer"], point.y >= box.minY { return }
        window.endEditing(true)
        AttachDock.shared.close()
    }

    private static func isTextInput(_ view: UIView) -> Bool {
        var v: UIView? = view
        while let cur = v {
            if cur is UITextField || cur is UITextView || cur is UISearchBar { return true }
            v = cur.superview
        }
        return false
    }

    // Never get in the way of scrolling, buttons or the hold-for-menu gesture.
    func gestureRecognizer(_ g: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    func gestureRecognizer(_ g: UIGestureRecognizer,
                           shouldRequireFailureOf other: UIGestureRecognizer) -> Bool { false }
    func gestureRecognizer(_ g: UIGestureRecognizer,
                           shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool { false }
}

/// Puts the dismisser on the window this view ends up in.
private struct KeyboardDismissInstaller: UIViewRepresentable {
    final class Probe: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if let window { KeyboardDismisser.shared.attach(to: window) }
        }
    }
    func makeUIView(context: Context) -> Probe {
        let v = Probe()
        v.isUserInteractionEnabled = false
        v.backgroundColor = .clear
        return v
    }
    func updateUIView(_ uiView: Probe, context: Context) {}
}

extension View {
    /// Tap outside a text box anywhere in this window to hide the keyboard.
    func dismissesKeyboardOnTap() -> some View {
        background(KeyboardDismissInstaller().allowsHitTesting(false))
    }

    /// Taps inside this view don't hide the keyboard (the composer and reply bar).
    func keepsKeyboard(_ name: String) -> some View {
        background(GeometryReader { g in
            Color.clear
                .onAppear { KeyboardDismisser.shared.keepAreas[name] = g.frame(in: .global) }
                .onChange(of: g.frame(in: .global)) { _, f in KeyboardDismisser.shared.keepAreas[name] = f }
                .onDisappear { KeyboardDismisser.shared.keepAreas[name] = nil }
        })
    }
}
