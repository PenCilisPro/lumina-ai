import SwiftUI
import PhotosUI
import UIKit

struct ComposerView: View {
    @Binding var draft: String
    @Binding var images: [Data]
    @Binding var webSearch: Bool
    let isStreaming: Bool
    let onSend: () -> Void
    let onStop: () -> Void

    @State private var picks: [PhotosPickerItem] = []
    @FocusState private var focused: Bool

    private var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !images.isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !images.isEmpty { thumbnails }

            TextField("Message Lumina", text: $draft, axis: .vertical)
                .lineLimit(1...6)
                .focused($focused)

            HStack(spacing: 16) {
                PhotosPicker(selection: $picks,
                             maxSelectionCount: max(1, LuminaConfig.maxImages - images.count),
                             matching: .images) {
                    Image(systemName: "photo.on.rectangle")
                }
                .disabled(images.count >= LuminaConfig.maxImages)
                .accessibilityLabel("Attach photos")

                Button {
                    webSearch.toggle()
                } label: {
                    Label("Search", systemImage: "globe")
                        .font(.subheadline.weight(.medium))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(webSearch ? Color.accentColor.opacity(0.2) : .clear, in: Capsule())
                }
                .foregroundStyle(webSearch ? Color.accentColor : .secondary)
                .accessibilityValue(webSearch ? LocalizedStringKey("On") : LocalizedStringKey("Off"))

                Spacer()

                if isStreaming {
                    Button(action: onStop) {
                        Image(systemName: "stop.circle.fill").font(.system(size: 32))
                    }
                    .foregroundStyle(.white)
                    .accessibilityLabel("Stop")
                } else {
                    Button(action: onSend) {
                        Image(systemName: "arrow.up.circle.fill").font(.system(size: 32))
                    }
                    .foregroundStyle(canSend ? Color.white : Color.gray.opacity(0.5))
                    .disabled(!canSend)
                    .accessibilityLabel("Send")
                }
            }
            .font(.system(size: 19))
            .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        .padding(.horizontal, 10)
        .padding(.bottom, 6)
        .frame(maxWidth: 780)
        .onChange(of: picks) { _, items in
            guard !items.isEmpty else { return }
            picks = []
            Task { await load(items) }
        }
    }

    private var thumbnails: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Array(images.enumerated()), id: \.offset) { index, data in
                    if let ui = UIImage(data: data) {
                        Image(uiImage: ui)
                            .resizable()
                            .scaledToFill()
                            .frame(width: 64, height: 64)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .overlay(alignment: .topTrailing) {
                                Button {
                                    images.remove(at: index)
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .symbolRenderingMode(.palette)
                                        .foregroundStyle(.white, .black.opacity(0.7))
                                }
                                .offset(x: 6, y: -6)
                                .accessibilityLabel("Remove photo")
                            }
                    }
                }
            }
            .padding(.top, 6)
            .padding(.trailing, 6)
        }
    }

    private func load(_ items: [PhotosPickerItem]) async {
        for item in items {
            guard images.count < LuminaConfig.maxImages else { break }
            if let data = try? await item.loadTransferable(type: Data.self),
               let jpeg = ImageTools.jpeg(from: data) {
                images.append(jpeg)
            }
        }
    }
}

enum ImageTools {
    /// Downscales to at most `maxSide` px and re-encodes as JPEG so a
    /// message stays well under the server's 6 MB request limit.
    static func jpeg(from data: Data, maxSide: CGFloat = 1280, quality: CGFloat = 0.75) -> Data? {
        guard let image = UIImage(data: data) else { return nil }
        let longest = max(image.size.width, image.size.height)
        guard longest > 0 else { return nil }
        let scale = min(1, maxSide / longest)
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        return resized.jpegData(compressionQuality: quality)
    }
}
