import SwiftUI
import PhotosUI
import UIKit
import UniformTypeIdentifiers

enum AttachSource: Equatable { case photos, camera, files }

/// The + button: Photos, Take photo, Files (PDFs, text and code), like
/// the website's attach menu. Shared by Chat, Lumina Code and Lumina Bot.
struct AttachButton<Label: View>: View {
    @Binding var attachments: [Attachment]
    @Binding var busy: Bool
    /// Set to open a picker from outside (welcome chips).
    @Binding var trigger: AttachSource?
    var disabled = false
    @ViewBuilder var label: () -> Label

    @State private var showPhotos = false
    @State private var showCamera = false
    @State private var showFiles = false
    @State private var picks: [PhotosPickerItem] = []
    @State private var error: String?

    private var imageCount: Int { attachments.filter { $0.kind == .image }.count }
    private var roomForImages: Int { max(0, min(AttachmentStore.maxImages - imageCount, AttachmentStore.maxFiles - attachments.count)) }

    var body: some View {
        Menu {
            Button { showPhotos = true } label: { SwiftUI.Label("Photos", systemImage: "photo.on.rectangle") }
                .disabled(roomForImages == 0)
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { showCamera = true } label: { SwiftUI.Label("Take photo", systemImage: "camera") }
                    .disabled(roomForImages == 0)
            }
            Button { showFiles = true } label: { SwiftUI.Label("Files", systemImage: "doc") }
                .disabled(attachments.count >= AttachmentStore.maxFiles)
        } label: {
            label()
        }
        .disabled(disabled || busy)
        .accessibilityLabel("Add photos and files")
        .photosPicker(isPresented: $showPhotos, selection: $picks, maxSelectionCount: max(1, roomForImages), matching: .images)
        .onChange(of: picks) { _, items in
            guard !items.isEmpty else { return }
            picks = []
            Task { await loadPhotos(items) }
        }
        .fileImporter(isPresented: $showFiles, allowedContentTypes: AttachmentStore.fileTypes, allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { loadFiles(urls) }
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraPicker { data in
                if let data { add { try AttachmentStore.image(from: data, name: "photo.jpg") } }
            }
            .ignoresSafeArea()
        }
        .onChange(of: trigger) { _, t in
            guard let t else { return }
            trigger = nil
            switch t {
            case .photos: showPhotos = true
            case .camera: showCamera = true
            case .files: showFiles = true
            }
        }
        .alert("Couldn't add that file", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) { error = nil }
        } message: {
            Text(verbatim: error ?? "")
        }
    }

    private func add(_ make: () throws -> Attachment) {
        do { attachments.append(try make()) } catch { self.error = APIError.describe(error) }
    }

    private func loadPhotos(_ items: [PhotosPickerItem]) async {
        busy = true
        defer { busy = false }
        for item in items {
            guard imageCount < AttachmentStore.maxImages, attachments.count < AttachmentStore.maxFiles else { break }
            if let data = try? await item.loadTransferable(type: Data.self) {
                add { try AttachmentStore.image(from: data) }
            }
        }
    }

    private func loadFiles(_ urls: [URL]) {
        busy = true
        defer { busy = false }
        for url in urls {
            guard attachments.count < AttachmentStore.maxFiles else {
                error = String(localized: "You can attach up to 6 files at a time.")
                break
            }
            add { try AttachmentStore.file(at: url) }
        }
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
