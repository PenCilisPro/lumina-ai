import QuickLook
import SwiftUI
import UIKit

/// A file or an image Lumina made, in the reply that made it: tap to open
/// it, or share it.
struct MadeFileCard: View {
    let file: MadeFile
    @Environment(ImagesStore.self) private var images
    @State private var url: URL?
    @State private var preview: URL?

    private var image: GeneratedImage? { images.items.first { $0.id == file.imageID } }

    var body: some View {
        Group {
            if file.kind == .image { picture } else { card }
        }
        .quickLookPreview($preview)
        .task(id: file.id) {
            guard file.kind != .image else { return }
            url = await file.url()
            // Screenshot mode: the PDF opened, as a tap would.
            if DemoMode.screen == "chat-file-open", file.kind == .pdf { preview = url }
        }
    }

    private var card: some View {
        HStack(spacing: 12) {
            Button { Task { url = await file.url(); preview = url } } label: {
                HStack(spacing: 12) {
                    Icon("doc.text", size: 22)
                        .foregroundStyle(Theme.accent)
                        .frame(width: 44, height: 44)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Theme.accent.opacity(0.14)))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: file.name)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.text)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Text(verbatim: file.meta)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.muted)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .accessibilityHint(Text("Opens the file"))
            if let url { share(url) }
        }
        .padding(12)
        .frame(maxWidth: 420)
        .card(radius: 18)
    }

    @ViewBuilder private var picture: some View {
        if let item = image, let ui = images.image(item) {
            Button { preview = images.fileURL(item) } label: {
                Image(uiImage: ui)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: 320, maxHeight: 380, alignment: .leading)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel(Text(verbatim: item.prompt))
            .overlay(alignment: .bottomTrailing) {
                share(images.fileURL(item))
                    .background(Circle().fill(.ultraThinMaterial))
                    .padding(8)
            }
        } else {
            Text("This image isn't on this iPhone.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
        }
    }

    private func share(_ url: URL) -> some View {
        ShareLink(item: url) {
            Icon("square.and.arrow.up", size: 19)
                .foregroundStyle(Theme.textSecondary)
                .frame(width: 40, height: 40)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text("Share"))
    }
}
