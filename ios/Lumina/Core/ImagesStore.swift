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
    /// The account this picture is saved to (lumina_images). nil = only on
    /// this device so far; the next sync uploads it to whoever is signed in.
    var owner: String? = nil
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
/// device and save it to the account (supabase/migrations/
/// 20261212010000_lumina_images.sql): the file goes to the private
/// lumina-images bucket under <user id>/, its details to lumina_images.
/// - Pull on start and when the app comes back: pictures saved from another
///   iPhone show up here.
/// - Pictures made before this existed (owner nil) upload on the first sync.
/// - Deletes travel as a deleted mark plus removing the file.
/// - Until the migration has run, it all stays on this device, quietly.
@MainActor
@Observable
final class ImagesStore {
    private(set) var items: [GeneratedImage] = []
    /// The prompt and shape being generated right now, if any.
    private(set) var pending: PendingImage? = nil
    /// True once a sync with the account has worked.
    private(set) var cloudOn = false

    @ObservationIgnored private weak var auth: AuthService?
    @ObservationIgnored private var uid = ""
    @ObservationIgnored private var cloudOff = false
    @ObservationIgnored private var syncing = false
    @ObservationIgnored private var again = false
    @ObservationIgnored private let defaults = UserDefaults.standard
    /// Deleted here, not yet deleted in the account: id -> file path there.
    private var cloudDeletes: [String: String] {
        get { defaults.dictionary(forKey: "images.deletes") as? [String: String] ?? [:] }
        set { defaults.set(newValue, forKey: "images.deletes") }
    }

    @ObservationIgnored private let dir: URL
    @ObservationIgnored private let indexURL: URL
    /// Decoded pictures; filled while views draw, so not observed.
    @ObservationIgnored private var cache: [String: UIImage] = [:]

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        dir = base.appendingPathComponent("Images", isDirectory: true)
        indexURL = dir.appendingPathComponent("index.json")
        if DemoMode.isOn {
            // Screenshot mode: a few gradient pictures held in memory.
            let now = Date()
            let demo: [(String, String, UInt32, UInt32)] = [
                ("A lighthouse on a cliff at dusk, warm light in the window", "4:3", 0xf59e0b, 0x7c3aed),
                ("A red fox asleep in fresh snow, morning light", "1:1", 0x60a5fa, 0xe0f2fe),
                ("A night market in Bangkok, neon on wet streets", "3:4", 0xec4899, 0x1e1b4b)
            ]
            for (n, d) in demo.enumerated() {
                let id = "demo-image-\(n)"
                items.append(GeneratedImage(id: id, prompt: d.0, aspect: d.1, style: "none", seed: nil,
                                            width: 1024, height: 1024,
                                            created: now.addingTimeInterval(Double(-(n + 1)) * 4 * 3600),
                                            file: id + ".png"))
                cache[id] = Self.gradient(d.2, d.3)
            }
            return
        }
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
    @discardableResult
    func generate(prompt: String, aspect: ImageAspect, style: ImageStyle, auth: AuthService) async throws -> GeneratedImage? {
        let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, pending == nil else { return nil }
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
        Task { await syncNow() }
        return item
    }

    func delete(_ item: GeneratedImage) {
        try? FileManager.default.removeItem(at: fileURL(item))
        cache[item.id] = nil
        items.removeAll { $0.id == item.id }
        save()
        if let owner = item.owner {
            var d = cloudDeletes
            d[item.id] = owner + "/" + item.file
            cloudDeletes = d
            Task { await syncNow() }
        }
    }

    // MARK: - Account

    /// Signed in: pull the account's pictures and upload this device's.
    /// Another account signing in takes the previous one's pictures off this
    /// device (they stay in that account).
    func startSync(auth: AuthService) async {
        guard !DemoMode.isOn, let id = auth.userID else { return }
        self.auth = auth
        if uid != id {
            uid = id
            let others = items.filter { $0.owner != nil && $0.owner != id }
            for item in others {
                try? FileManager.default.removeItem(at: fileURL(item))
                cache[item.id] = nil
            }
            if !others.isEmpty {
                items.removeAll { $0.owner != nil && $0.owner != id }
                save()
            }
            cloudDeletes = cloudDeletes.filter { $0.value.hasPrefix(id + "/") }
        }
        await syncNow()
    }

    func stopSync() {
        auth = nil
        uid = ""
        cloudOn = false
    }

    func syncNow() async {
        guard !DemoMode.isOn, !cloudOff, auth != nil, !uid.isEmpty else { return }
        if syncing { again = true; return }
        syncing = true
        defer { syncing = false }
        repeat {
            again = false
            do {
                try await pushDeletes()
                try await pull()
                try await pushNew()
                cloudOn = true
            } catch is Missing {
                cloudOff = true   // migration not run yet: stay on this device
                cloudOn = false
                return
            } catch {
                return            // offline or a passing error: try again next time
            }
        } while again
    }

    private struct Missing: Error {}

    private func pushDeletes() async throws {
        for (id, path) in cloudDeletes {
            _ = try await call("PATCH", "rest/v1/lumina_images?user_id=eq.\(uid)&id=eq.\(Self.enc(id))",
                               json: ["deleted": true], prefer: "return=minimal")
            _ = try? await call("DELETE", "storage/v1/object/lumina-images/" + path)
            var d = cloudDeletes
            d[id] = nil
            cloudDeletes = d
        }
    }

    private func pull() async throws {
        let q = "rest/v1/lumina_images?select=id,prompt,aspect,style,seed,width,height,path,created_at,deleted"
            + "&user_id=eq.\(uid)&order=created_at.desc&limit=2000"
        let data = try await call("GET", q)
        let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
        var changed = false
        let skip = cloudDeletes
        for row in rows {
            guard let id = row["id"] as? String, skip[id] == nil else { continue }
            let here = items.firstIndex { $0.id == id }
            if (row["deleted"] as? Bool) == true {
                if let i = here {
                    try? FileManager.default.removeItem(at: fileURL(items[i]))
                    cache[id] = nil
                    items.remove(at: i)
                    changed = true
                }
                continue
            }
            if let i = here {
                if items[i].owner == nil { items[i].owner = uid; changed = true }
                continue
            }
            guard let path = row["path"] as? String, path.hasPrefix(uid + "/") else { continue }
            let file = String(path.dropFirst(uid.count + 1))
            guard !file.isEmpty, !file.contains("/"), !file.contains("..") else { continue }
            guard let bytes = try? await call("GET", "storage/v1/object/authenticated/lumina-images/" + path),
                  UIImage(data: bytes) != nil else { continue }
            let item = GeneratedImage(
                id: id, prompt: row["prompt"] as? String ?? "",
                aspect: row["aspect"] as? String ?? "1:1",
                style: row["style"] as? String ?? "none",
                seed: (row["seed"] as? NSNumber)?.intValue,
                width: (row["width"] as? NSNumber)?.intValue ?? 1024,
                height: (row["height"] as? NSNumber)?.intValue ?? 1024,
                created: Date(timeIntervalSince1970: ((row["created_at"] as? NSNumber)?.doubleValue ?? 0) / 1000),
                file: file, owner: uid)
            guard (try? bytes.write(to: fileURL(item), options: .atomic)) != nil else { continue }
            items.append(item)
            changed = true
        }
        if changed {
            items.sort { $0.created > $1.created }
            save()
        }
    }

    /// Uploads pictures that are only on this device, past ones included.
    private func pushNew() async throws {
        for item in items where item.owner == nil {
            guard let bytes = try? Data(contentsOf: fileURL(item)) else { continue }
            let path = uid + "/" + item.file
            let type = item.file.hasSuffix(".png") ? "image/png" : item.file.hasSuffix(".webp") ? "image/webp" : "image/jpeg"
            _ = try await call("POST", "storage/v1/object/lumina-images/" + path, raw: bytes, type: type,
                               headers: ["x-upsert": "true"])
            let row: [String: Any] = [
                "id": item.id, "prompt": String(item.prompt.prefix(2000)), "aspect": item.aspect,
                "style": item.style, "seed": item.seed.map { NSNumber(value: $0) } ?? NSNull(),
                "width": item.width, "height": item.height, "path": path,
                "created_at": NSNumber(value: Int64(item.created.timeIntervalSince1970 * 1000)), "deleted": false
            ]
            _ = try await call("POST", "rest/v1/lumina_images?on_conflict=user_id,id", json: [row],
                               prefer: "resolution=merge-duplicates,return=minimal")
            if let i = items.firstIndex(where: { $0.id == item.id }) {
                items[i].owner = uid
                save()
            }
        }
    }

    private func call(_ method: String, _ path: String, json: Any? = nil, raw: Data? = nil,
                      type: String = "application/json", prefer: String? = nil,
                      headers: [String: String] = [:]) async throws -> Data {
        guard let auth, let url = URL(string: LuminaConfig.supabaseURL.absoluteString + "/" + path) else {
            throw CancellationError()
        }
        let token = try await auth.validAccessToken()
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 60
        req.setValue(LuminaConfig.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue(type, forHTTPHeaderField: "Content-Type")
        if let prefer { req.setValue(prefer, forHTTPHeaderField: "Prefer") }
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        if let json { req.httpBody = try JSONSerialization.data(withJSONObject: json) }
        if let raw { req.httpBody = raw }
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if !(200..<300).contains(status) {
            let text = String(data: data, encoding: .utf8) ?? ""
            if text.contains("42P01") || text.contains("PGRST205") || text.contains("Bucket not found")
                || (path.hasPrefix("rest/") && (status == 404 || text.contains("does not exist"))) {
                throw Missing()
            }
            throw APIError.from(status: status, data: data)
        }
        return data
    }

    private static func enc(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? s
    }

    private static func gradient(_ a: UInt32, _ b: UInt32) -> UIImage {
        func ui(_ v: UInt32) -> UIColor {
            UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255,
                    blue: CGFloat(v & 0xff) / 255, alpha: 1)
        }
        let size = CGSize(width: 512, height: 512)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let colors = [ui(a).cgColor, ui(b).cgColor] as CFArray
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
                ctx.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
            }
        }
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
