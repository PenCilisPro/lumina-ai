import SwiftUI
import PhotosUI
import UIKit

/// The web's glass message box: text on top, then + (photos), 🌐 (web
/// search), 💡 (Deep Think), the model picker and the send button.
struct ComposerView: View {
    @Binding var draft: String
    @Binding var images: [Data]
    @Binding var webSearch: Bool
    @Binding var deepThink: Bool
    @Binding var modelID: String
    @Binding var effort: Effort
    @Binding var pickPhotos: Bool
    let plan: String?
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

            TextField("Ask anything", text: $draft, axis: .vertical)
                .font(.system(size: 17))
                .foregroundStyle(Theme.text)
                .tint(Theme.accent)
                .lineLimit(1...7)
                .focused($focused)
                .padding(.horizontal, 8)
                .padding(.top, 6)

            HStack(spacing: 8) {
                Button { pickPhotos = true } label: { Image(systemName: "plus") }
                    .circleButton()
                    .disabled(images.count >= LuminaConfig.maxImages)
                    .accessibilityLabel("Attach photos")

                Button { webSearch.toggle() } label: { Image(systemName: "globe") }
                    .circleButton(active: webSearch)
                    .accessibilityLabel("Search the web")
                    .accessibilityValue(webSearch ? LocalizedStringKey("On") : LocalizedStringKey("Off"))

                Button { deepThink.toggle() } label: { Image(systemName: "lightbulb") }
                    .circleButton(active: deepThink)
                    .accessibilityLabel("Deep Think")
                    .accessibilityValue(deepThink ? LocalizedStringKey("On") : LocalizedStringKey("Off"))

                Spacer(minLength: 4)

                modelMenu

                sendButton
            }
            .buttonStyle(.plain)
        }
        .padding(10)
        .glass(RoundedRectangle(cornerRadius: 30, style: .continuous), tint: 0.70)
        .overlay {
            if focused {
                RoundedRectangle(cornerRadius: 30, style: .continuous)
                    .strokeBorder(Theme.accent.opacity(0.45), lineWidth: 1)
            }
        }
        .padding(.horizontal, 8)
        .padding(.bottom, 8)
        .frame(maxWidth: 780)
        .animation(.easeOut(duration: 0.15), value: focused)
        .sensoryFeedback(.selection, trigger: webSearch)
        .sensoryFeedback(.selection, trigger: deepThink)
        .photosPicker(isPresented: $pickPhotos, selection: $picks,
                      maxSelectionCount: max(1, LuminaConfig.maxImages - images.count),
                      matching: .images)
        .onChange(of: picks) { _, items in
            guard !items.isEmpty else { return }
            picks = []
            Task { await load(items) }
        }
    }

    private var sendButton: some View {
        Group {
            if isStreaming {
                Button(action: onStop) {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(.black)
                        .frame(width: 40, height: 40)
                        .background(Circle().fill(Theme.text))
                }
                .accessibilityLabel("Stop")
            } else {
                Button(action: onSend) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(canSend ? Color.black : Theme.muted)
                        .frame(width: 40, height: 40)
                        .background(Circle().fill(canSend ? Theme.text : Color.white.opacity(0.10)))
                        .overlay(Circle().strokeBorder(canSend ? Color.clear : Theme.edge, lineWidth: 1))
                }
                .disabled(!canSend)
                .accessibilityLabel("Send")
            }
        }
        .animation(.easeOut(duration: 0.15), value: canSend)
    }

    /// "Aurora 1.0 ⌄": model and thinking effort, like the web's picker.
    private var modelMenu: some View {
        Menu {
            Picker("Model", selection: $modelID) {
                ForEach(LuminaModel.all) { m in
                    if m.isAvailable(on: plan) {
                        Text(m.name).tag(m.id)
                    } else {
                        Label(m.name, systemImage: "lock").tag(m.id)
                    }
                }
            }
            .pickerStyle(.inline)

            Picker(selection: $effort) {
                ForEach(Effort.allCases) { Text($0.label).tag($0) }
            } label: {
                Label("Thinking effort: \(effort.label)", systemImage: "brain")
            }
            .pickerStyle(.menu)
        } label: {
            HStack(spacing: 5) {
                Text(verbatim: LuminaModel.named(modelID).name.replacingOccurrences(of: "Lumina ", with: ""))
                    .font(.system(size: 16, weight: .medium))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.muted)
            }
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 8)
            .frame(height: 40)
            .contentShape(Rectangle())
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
