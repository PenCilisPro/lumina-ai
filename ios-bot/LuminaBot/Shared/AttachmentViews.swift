// Copied from ios/Lumina/Views/AttachmentViews.swift (PR 9, ios-quiet-standard) for Lumina Bot.
// Keep the two in step when one changes.

import SwiftUI
import PhotosUI
import UIKit
import UniformTypeIdentifiers

enum AttachSource: Equatable { case photos, camera, files }

/// The + button. It opens a short sheet: Camera, Photos and Files as
/// three tiles, then (in Chat) the composer's tools, so the message box
/// itself stays to +, the model and send. Shared by Chat, Lumina Code and
/// Lumina Bot; Code and Bot have no tools.
struct AttachButton<Label: View>: View {
    @Binding var attachments: [Attachment]
    @Binding var busy: Bool
    /// Set to open a picker from outside (welcome cards).
    @Binding var trigger: AttachSource?
    /// Photos and the camera open here, under the message box (AttachPanel).
    let panel: AttachPanel
    var disabled = false
    /// Extra rows under the tiles (Chat's web search, Deep Think, skill).
    var tools: AnyView? = nil
    /// Screenshot mode: start with the sheet open.
    var demoOpen = false
    /// Set to show your own menu instead of the sheet; the menu opens a
    /// picker through `trigger`.
    var onTap: (() -> Void)? = nil
    /// On a call: iPhone's own small menu, with Camera, Photos and Files.
    var asMenu = false
    @ViewBuilder var label: () -> Label

    @State private var showSheet = false
    @State private var pending: AttachSource?
    @State private var showFiles = false
    @State private var error: String?
    /// Photos being read right now; `busy` while there are any.
    @State private var reading = 0
    @State private var loadingPicks = false

    private var imageCount: Int { attachments.filter { $0.kind == .image }.count }
    private var roomForImages: Int { max(0, min(AttachmentStore.maxImages - imageCount, AttachmentStore.maxFiles - attachments.count)) }
    private var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }

    var body: some View {
        @Bindable var panel = panel
        ZStack { opener }
        .disabled(disabled || busy)
        .accessibilityLabel(panel.isOpen ? Text("Close") : Text("Add photos and files"))
        .onAppear { if demoOpen && DemoMode.screen == "attach" { showSheet = true } }
        .sheet(isPresented: $showSheet, onDismiss: openPending) {
            AttachSheet(hasCamera: hasCamera,
                        imagesFull: roomForImages == 0,
                        filesFull: attachments.count >= AttachmentStore.maxFiles,
                        tools: tools) { source in
                pending = source
                showSheet = false
            }
        }
        // The whole library, from the panel: the same ticks as in it.
        .photosPicker(isPresented: $panel.showLibrary, selection: $panel.picks, maxSelectionCount: panel.most,
                      selectionBehavior: .ordered, matching: .images, photoLibrary: .shared())
        .onChange(of: panel.picks) { _, _ in picksChanged() }
        .onChange(of: panel.shots) { _, shots in
            guard !shots.isEmpty else { return }
            panel.shots = []
            Task { for data in shots { await addShot(data) } }
        }
        .onChange(of: attachments.map(\.id), initial: true) { _, _ in attachmentsChanged() }
        .fileImporter(isPresented: $showFiles, allowedContentTypes: AttachmentStore.fileTypes, allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { loadFiles(urls) }
        }
        .fullScreenCover(isPresented: $panel.showCamera) {
            CameraPicker { data in
                if let data { panel.shots.append(data) }
            }
            .ignoresSafeArea()
        }
        .onChange(of: trigger) { _, t in
            guard let t else { return }
            trigger = nil
            open(t)
        }
        .alert("Couldn't add that file", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) { error = nil }
        } message: {
            Text(verbatim: error ?? "")
        }
    }

    @ViewBuilder private var opener: some View {
        if asMenu && !panel.isOpen {
            Menu {
                if hasCamera {
                    Button { open(.camera) } label: { SwiftUI.Label("Camera", systemImage: "camera") }
                }
                Button { open(.photos) } label: { SwiftUI.Label("Photos", systemImage: "photo") }
                Button { open(.files) } label: { SwiftUI.Label("Files", systemImage: "paperclip") }
            } label: { label() }
        } else {
            Button {
                if asMenu { panel.close() } else if let onTap { onTap() } else { showSheet = true }
            } label: { label() }
        }
    }

    /// A picker opens only once the sheet has gone, or iOS refuses it.
    private func openPending() {
        guard let p = pending else { return }
        pending = nil
        open(p)
    }

    private func open(_ source: AttachSource) {
        switch source {
        case .photos: panel.open(.photos)
        case .camera: if hasCamera { panel.open(.camera) }
        case .files:
            panel.close()
            showFiles = true
        }
    }

    private func add(_ make: () throws -> Attachment) {
        do { attachments.append(try make()) } catch { self.error = APIError.describe(error) }
    }

    // MARK: photos

    /// Reads a photo off the main thread, so the panel stays smooth.
    private func read(_ data: Data) async -> Result<Attachment, Error> {
        await Task.detached(priority: .userInitiated) { Result { try AttachmentStore.image(from: data) } }.value
    }

    private func whileReading(_ work: () async -> Void) async {
        reading += 1
        busy = true
        await work()
        reading -= 1
        busy = reading > 0
    }

    private func addShot(_ data: Data) async {
        await whileReading {
            switch await read(data) {
            case .success(let a):
                if roomForImages > 0 { attachments.append(a) } else { AttachmentStore.remove([a.id]) }
            case .failure(let e): error = APIError.describe(e)
            }
        }
    }

    /// A photo ticked in the panel joins the message at once; unticked, it leaves.
    private func picksChanged() {
        let ticked = Set(panel.picks.map(AttachPanel.key))
        let gone = panel.made.filter { !ticked.contains($0.key) }
        if !gone.isEmpty {
            let ids = Set(gone.values)
            for key in gone.keys { panel.made[key] = nil }
            AttachmentStore.remove(Array(ids))
            attachments.removeAll { ids.contains($0.id) }
        }
        guard !loadingPicks else { return }
        loadingPicks = true
        Task {
            while let next = panel.picks.first(where: { panel.made[AttachPanel.key($0)] == nil }) {
                await whileReading { await load(next) }
            }
            loadingPicks = false
        }
    }

    private func load(_ item: PhotosPickerItem) async {
        let key = AttachPanel.key(item)
        func stillTicked() -> Bool { panel.picks.contains { AttachPanel.key($0) == key } }
        func untick(_ why: String) {
            panel.picks.removeAll { AttachPanel.key($0) == key }
            error = why
        }
        guard roomForImages > 0 else {
            untick(String(localized: "You can attach up to 4 photos at a time."))
            return
        }
        let data = try? await item.loadTransferable(type: Data.self)
        guard stillTicked() else { return }
        guard let data else {
            untick(String(localized: "Couldn't read that image."))
            return
        }
        switch await read(data) {
        case .success(let a):
            if stillTicked() && roomForImages > 0 {
                panel.made[key] = a.id
                attachments.append(a)
            } else {
                AttachmentStore.remove([a.id])
            }
        case .failure(let e): untick(APIError.describe(e))
        }
    }

    /// Removed with ✕, or sent: the panel lets go of those photos too.
    private func attachmentsChanged() {
        let here = Set(attachments.map(\.id))
        let gone = Set(panel.made.filter { !here.contains($0.value) }.keys)
        if !gone.isEmpty {
            for key in gone { panel.made[key] = nil }
            panel.picks.removeAll { gone.contains(AttachPanel.key($0)) }
        }
        panel.most = max(1, panel.made.count + roomForImages)
        panel.full = roomForImages == 0
    }

    private func loadFiles(_ urls: [URL]) {
        for url in urls {
            guard attachments.count < AttachmentStore.maxFiles else {
                error = String(localized: "You can attach up to 6 files at a time.")
                break
            }
            add { try AttachmentStore.file(at: url) }
        }
    }
}

/// The + sheet: three tiles for where to add from, then any tools.
struct AttachSheet: View {
    let hasCamera: Bool
    let imagesFull: Bool
    let filesFull: Bool
    let tools: AnyView?
    let onPick: (AttachSource) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 10) {
                if hasCamera {
                    tile("Camera", icon: "camera", disabled: imagesFull) { onPick(.camera) }
                }
                tile("Photos", icon: "photo.on.rectangle", disabled: imagesFull) { onPick(.photos) }
                tile("Files", icon: "paperclip", disabled: filesFull) { onPick(.files) }
            }
            if let tools { tools }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.top, 26)
        .presentationDetents([.height(tools == nil ? 170 : 360)])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(28)
        .presentationBackground(Theme.background)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }

    private func tile(_ title: LocalizedStringKey, icon: String, disabled: Bool,
                      action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 8) {
                Image(systemName: icon)
                    .font(.system(size: 22, weight: .regular))
                    .frame(height: 26)
                Text(title)
                    .font(.system(size: 14, weight: .medium))
            }
            .foregroundStyle(Theme.text)
            .frame(maxWidth: .infinity)
            .frame(height: 84)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.4 : 1)
    }
}

/// A row of the + sheet's tools card: icon, name and what it does, and an
/// on/off switch.
struct AttachToolToggle: View {
    let title: LocalizedStringKey
    let detail: LocalizedStringKey
    let icon: String
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 17))
                    .foregroundStyle(isOn ? Theme.accent : Theme.textSecondary)
                    .frame(width: 24)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.system(size: 16)).foregroundStyle(Theme.text)
                    Text(detail).font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
            }
        }
        .tint(Theme.accent)
        .padding(.horizontal, 14)
        .frame(minHeight: 58)
    }
}

/// The chips above the text box, with ✕ to remove.
struct AttachTray: View {
    @Binding var attachments: [Attachment]
    var busy = false

    var body: some View {
        if !attachments.isEmpty || busy {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(attachments) { a in
                        AttachmentChip(attachment: a)
                            .overlay(alignment: .topTrailing) {
                                Button {
                                    AttachmentStore.remove([a.id])
                                    attachments.removeAll { $0.id == a.id }
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .symbolRenderingMode(.palette)
                                        .foregroundStyle(.white, .black.opacity(0.7))
                                }
                                .offset(x: 6, y: -6)
                                .accessibilityLabel("Remove")
                            }
                    }
                    if busy { ProgressView().padding(.horizontal, 12) }
                }
                .padding(.top, 6)
                .padding(.trailing, 6)
            }
        }
    }
}

/// A photo thumbnail, or a file card ("menu.pdf · PDF · 3 pages").
struct AttachmentChip: View {
    let attachment: Attachment
    var big = false

    var body: some View {
        if attachment.kind == .image {
            thumb
                .frame(width: big ? 120 : 64, height: big ? 120 : 64)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.edge, lineWidth: 1))
        } else {
            HStack(spacing: 10) {
                Group {
                    if let d = attachment.thumbData, let ui = UIImage(data: d) {
                        Image(uiImage: ui).resizable().scaledToFill()
                    } else {
                        Image(systemName: attachment.kind == .pdf ? "doc.richtext" : "chevron.left.forwardslash.chevron.right")
                            .font(.system(size: 16))
                            .foregroundStyle(Theme.accent)
                    }
                }
                .frame(width: 36, height: 44)
                .background(Theme.elevated)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: attachment.name)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(1)
                    Text(verbatim: attachment.meta)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
            }
            .padding(8)
            .frame(maxWidth: 230, alignment: .leading)
            .card(radius: 12)
        }
    }

    @ViewBuilder private var thumb: some View {
        if let data = AttachmentStore.payload(attachment.id) ?? attachment.thumbData, let ui = UIImage(data: data) {
            Image(uiImage: ui).resizable().scaledToFill()
        } else {
            Rectangle().fill(Theme.elevated)
                .overlay(Image(systemName: "photo").foregroundStyle(Theme.muted))
        }
    }
}

/// Photos and files inside a sent message; tap a photo to see it large.
struct MessageAttachments: View {
    let message: ChatMessage
    var alignment: HorizontalAlignment = .trailing
    @State private var viewing: Attachment?

    var body: some View {
        if message.hasAttachments {
            VStack(alignment: alignment, spacing: 6) {
                if !message.images.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(message.images) { a in
                            Button { viewing = a } label: { AttachmentChip(attachment: a, big: message.images.count == 1) }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Open image")
                        }
                    }
                }
                ForEach(message.files) { AttachmentChip(attachment: $0) }
            }
            .fullScreenCover(item: $viewing) { a in ImageViewer(attachment: a) }
        }
    }
}

struct ImageViewer: View {
    let attachment: Attachment
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            if let data = AttachmentStore.payload(attachment.id) ?? attachment.thumbData, let ui = UIImage(data: data) {
                Image(uiImage: ui)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(.white.opacity(0.15)))
            }
            .padding()
            .accessibilityLabel("Close")
        }
        .onTapGesture { dismiss() }
    }
}

/// The camera, for "Take photo".
struct CameraPicker: UIViewControllerRepresentable {
    let onDone: (Data?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let p = UIImagePickerController()
        p.sourceType = .camera
        p.delegate = context.coordinator
        return p
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onDone: (Data?) -> Void
        init(onDone: @escaping (Data?) -> Void) { self.onDone = onDone }

        func imagePickerController(_ picker: UIImagePickerController,
                                   didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            let image = info[.originalImage] as? UIImage
            onDone(image?.jpegData(compressionQuality: 0.9))
            picker.dismiss(animated: true)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onDone(nil)
            picker.dismiss(animated: true)
        }
    }
}
