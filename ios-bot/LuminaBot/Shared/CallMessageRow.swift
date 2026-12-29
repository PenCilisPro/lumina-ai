import SwiftUI

// The message box on a call. Both iPhone apps carry this file and it must
// be the same in both (test/ios-shared.test.js).

/// Under what's being said on a call: + for photos, the camera and files, a
/// box to type in, then the call's own buttons. What you send is answered
/// out loud like anything you say. A photo with nothing typed goes along
/// with the next thing you say. The + opens the chat's own + menu; the call's
/// panel shows it (`menuOpen`), over the face and everything else.
struct CallMessageRow<Controls: View>: View {
    @Binding var draft: String
    @Binding var attachments: [Attachment]
    /// A photo is being read.
    @Binding var busy: Bool
    let panel: AttachPanel
    /// Lumina Code shows what's attached above its prompt already.
    var showsTray = true
    /// Sent while an answer was on its way: it goes as soon as it's your turn.
    let waiting: Bool
    @Binding var menuOpen: Bool
    /// Set by the menu: which picker to open.
    @Binding var trigger: AttachSource?
    let typing: FocusState<Bool>.Binding
    let onSend: () -> Void
    @ViewBuilder let controls: () -> Controls
    @Environment(\.accessibilityReduceMotion) private var systemStill

    private var hasSomething: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty
    }

    var body: some View {
        VStack(spacing: 8) {
            if showsTray, !attachments.isEmpty || busy {
                AttachTray(attachments: $attachments, busy: busy)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(alignment: .bottom, spacing: 8) {
                AttachButton(attachments: $attachments, busy: $busy, trigger: $trigger, panel: panel,
                             disabled: waiting, onTap: plusTapped) {
                    Icon("plus", size: 22)
                        .foregroundStyle(Theme.text)
                        .rotationEffect(.degrees(menuOpen || panel.isOpen ? 45 : 0))
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(Theme.surface))
                        .contentShape(Circle())
                }
                box
                controls()
            }
        }
        .onAppear { panel.onCall = true }
        .onDisappear { panel.onCall = false }
        .onChange(of: typing.wrappedValue) { _, on in
            if on, menuOpen { withAnimation(MenuLook.motion(MenuLook.still(systemStill))) { menuOpen = false } }
        }
    }

    private func plusTapped() {
        if panel.isOpen { panel.close(); return }
        // The keyboard leaves its room to the menu.
        if !menuOpen { typing.wrappedValue = false }
        AttachDock.tap()
        withAnimation(MenuLook.motion(MenuLook.still(systemStill))) { menuOpen.toggle() }
    }

    private var box: some View {
        HStack(alignment: .bottom, spacing: 2) {
            TextField("Type a message", text: $draft, prompt: .hint("Type a message"), axis: .vertical)
                .font(.system(size: 16))
                .foregroundStyle(Theme.text)
                .tint(Theme.accent)
                .lineLimit(1...3)
                .focused(typing)
                .submitLabel(.send)
                .onChange(of: draft) { old, new in sendIfReturn(old, new) }
                .padding(.leading, 14)
                .padding(.trailing, hasSomething ? 0 : 14)
                .padding(.vertical, 11.5)
            if hasSomething { send.transition(.scale(scale: 0.5).combined(with: .opacity)) }
        }
        .frame(maxWidth: .infinity, minHeight: 44)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Theme.surface))
        .animation(.easeOut(duration: 0.15), value: hasSomething)
    }

    private var send: some View {
        Button(action: onSend) {
            Group {
                if waiting {
                    ProgressView().controlSize(.small).tint(.white)
                } else {
                    Image(systemName: "arrow.up").font(.system(size: 15, weight: .bold)).foregroundStyle(.white)
                }
            }
            .frame(width: 34, height: 34)
            .background(Circle().fill(Theme.gradient))
            .frame(width: 40, height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(waiting ? "Don't send" : "Send"))
        .padding(.trailing, 2)
    }

    /// Return sends: on a call a message is a line, not a letter.
    private func sendIfReturn(_ old: String, _ new: String) {
        guard new.count == old.count + 1, new.hasSuffix("\n"), new.dropLast() == Substring(old) else { return }
        draft = old
        if hasSomething, !waiting { onSend() }
    }
}
