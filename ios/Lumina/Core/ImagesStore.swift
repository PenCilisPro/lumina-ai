import Foundation
import Observation
import UIKit

/// One generated image (js/images.js). The picture itself is a file in
/// Application Support/Images; this is its index entry.
struct GeneratedImage: Identifiable, Codable, Equatable {
    var id: String
    var prompt: String
    var aspect: String
    var style: String
    var seed: Int?
    var width: Int
    var height: Int
    var created: Date
    var file: String
}

struct PendingImage: Equatable {
    let prompt: String
    let aspect: ImageAspect
}

/// Shapes and styles, the same ids the server takes (server/images.js).
enum ImageAspect: String, CaseIterable, Identifiable {
    case square = "1:1", wide = "16:9", tall = "9:16", landscape = "4:3", portrait = "3:4"
    var id: String { rawValue }
    var ratio: CGFloat {
        switch self {
        case .square: return 1
        case .wide: return 16.0 / 9.0
        case .tall: return 9.0 / 16.0
        case .landscape: return 4.0 / 3.0
        case .portrait: return 3.0 / 4.0
        }
    }
    var label: LocalizedStringResource {
        switch self {
        case .square: return "Square"
        case .wide: return "Wide"
        case .tall: return "Tall"
        case .landscape: return "Landscape"
        case .portrait: return "Portrait"
        }
    }
    static func from(_ id: String) -> ImageAspect { ImageAspect(rawValue: id) ?? .square }
}

enum ImageStyle: String, CaseIterable, Identifiable {
    /// No Photo: Auto (the model's own look) is already photographic.
    case none, illustration, anime, threeD = "3d", watercolor, pixel
    var id: String { rawValue }
    var label: LocalizedStringResource {
        switch self {
        case .none: return "Auto"
        case .illustration: return "Illustration"
        case .anime: return "Anime"
        case .threeD: return "3D"
        case .watercolor: return "Watercolor"
        case .pixel: return "Pixel art"
        }
    }
}

/// Images: describe a picture, POST /api/images, keep the result on this
/// device. Like the website, the library isn't synced between devices.
@MainActor
@Observable
final class ImagesStore {
    private(set) var items: [GeneratedImage] = []
    /// The prompt and shape being generated right now, if any.
    private(set) var pending: PendingImage? = nil

    @ObservationIgnored private let dir: URL
    @ObservationIgnored private let indexURL: URL
    /// Decoded pictures; filled while views draw, so not observed.
    @ObservationIgnored private var cache: [String: UIImage] = [:]

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        dir = base.appendingPathComponent("Images", isDirectory: true)
        indexURL = dir.appendingPathComponent("index.json")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let data = try? Data(contentsOf: indexURL),
           let list = try? JSONDecoder.iso.decode([GeneratedImage].self, from: data) {
            items = list.filter { FileManager.default.fileExists(atPath: dir.appendingPathComponent($0.file).path) }
        }
    }

    var isGenerating: Bool { pending != nil }

    func image(_ item: GeneratedImage) -> UIImage? {
        if let hit = cache[item.id] { return hit }
        guard let img = UIImage(contentsOfFile: fileURL(item).path) else { return nil }
        cache[item.id] = img
        return img
    }

    func fileURL(_ item: GeneratedImage) -> URL { dir.appendingPathComponent(item.file) }

    /// Generates one image and puts it first in the library.
    func generate(prompt: String, aspect: ImageAspect, style: ImageStyle, auth: AuthService) async throws {
        let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, pending == nil else { return }
        pending = PendingImage(prompt: text, aspect: aspect)
        defer { pending = nil }

        let token = try await auth.validAccessToken()
        let data = try await LuminaAPI.request("POST", "api/images",
                                               body: ["prompt": text, "aspect": aspect.rawValue, "style": style.rawValue],
                                               token: token, timeout: 75)
        let json = LuminaAPI.json(data)
        guard let url = json["image"] as? String,
              let comma = url.firstIndex(of: ","),
              let bytes = Data(base64Encoded: String(url[url.index(after: comma)...])) else {
            throw APIError.message(String(localized: "The image service returned no image. Try again."))
        }
        let ext = url.hasPrefix("data:image/png") ? "png" : url.hasPrefix("data:image/webp") ? "webp" : "jpg"
        let id = UUID().uuidString
        let item = GeneratedImage(
            id: id, prompt: text,
            aspect: json["aspect"] as? String ?? aspect.rawValue,
            style: json["style"] as? String ?? style.rawValue,
            seed: (json["seed"] as? NSNumber)?.intValue,
            width: (json["width"] as? NSNumber)?.intValue ?? 1024,
            height: (json["height"] as? NSNumber)?.intValue ?? 1024,
            created: Date(), file: id + "." + ext)
        try bytes.write(to: fileURL(item), options: .atomic)
        items.insert(item, at: 0)
        save()
    }

    func delete(_ item: GeneratedImage) {
        try? FileManager.default.removeItem(at: fileURL(item))
        cache[item.id] = nil
        items.removeAll { $0.id == item.id }
        save()
    }

    private func save() {
        if let data = try? JSONEncoder.iso.encode(items) {
            try? data.write(to: indexURL, options: .atomic)
        }
    }
}

private extension JSONEncoder {
    static let iso: JSONEncoder = { let e = JSONEncoder(); e.dateEncodingStrategy = .iso8601; return e }()
}

private extension JSONDecoder {
    static let iso: JSONDecoder = { let d = JSONDecoder(); d.dateDecodingStrategy = .iso8601; return d }()
}
