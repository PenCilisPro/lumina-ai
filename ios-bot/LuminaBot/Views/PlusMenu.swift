import SwiftUI
import UIKit

/// The + menu, the main Lumina app's: Camera, Photos and Files, then Plugins
/// and the VM's screen, with the effort slider at the bottom. The same one in
/// the chat and on a call.
struct PlusMenu: View {
    @Environment(BotSettings.self) private var settings

    let attachments: [Attachment]
    var onCall = false
    /// Opens Plugins; nil in a group, where connectors and skills don't apply.
    let onPlugins: (() -> Void)?
    /// Opens the VM's live screen; nil when no VM is set up.
    var onScreen: (() -> Void)? = nil
    let onPick: (AttachSource) -> Void

    private var filesFull: Bool { attachments.count >= AttachmentStore.maxFiles }
    private var imagesFull: Bool { filesFull || attachments.filter { $0.kind == .image }.count >= AttachmentStore.maxImages }
    private var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }

    var body: some View {
        FloatingMenu(aura: settings.effort == .ultra) {
            if hasCamera {
                MenuRow(Text("Camera"), icon: "camera", off: imagesFull, big: true) { onPick(.camera) }
            }
            MenuRow(Text("Photos"), icon: "photo", off: imagesFull, big: true) { onPick(.photos) }
            MenuRow(Text("Files"), icon: "doc", off: filesFull, big: true) { onPick(.files) }
            MenuLine()
            if onPlugins != nil || onScreen != nil {
                if let onPlugins {
                    MenuRow(Text("Plugins"), icon: "square.grid.2x2", big: true, action: onPlugins)
                }
                if let onScreen {
                    MenuRow(Text("Lumina's screen"), icon: "display", big: true, action: onScreen)
                }
                MenuLine()
            }
            EffortSlider(effort: Binding(get: { settings.effort }, set: { settings.effort = $0 }),
                         note: onCall ? "Calls always answer fast. This is for your chats." : nil)
                .padding(.horizontal, MenuLook.edge)
        }
        // A tap on Photos opens the panel; it isn't a tap beside it.
        .keepsKeyboard("add-menu")
    }
}
