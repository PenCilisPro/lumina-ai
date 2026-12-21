import SwiftUI
import Photos
import SafariServices
import UIKit

enum AddRoute: Hashable { case connectors, skills, models }

/// The + sheet, in Claude Duet's style: Camera, Photos and Files as three
/// big tiles, your recent photos under them, then Connectors, Skills and
/// the model. Picking Camera, Photos or Add files
/// closes the sheet and hands the choice back through `onPick`, because
/// iOS only opens a picker once the sheet has gone.
struct AddToChatSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(\.dismiss) private var dismiss

    let connectors: ConnectorStore
    @Binding var attachments: [Attachment]
    /// Group chats: connectors and skills don't apply there, so only the model shows.
    var inGroup = false
    let onPick: (AttachSource) -> Void
    /// Opens the VM's live screen; nil when no VM is set up.
    let onScreen: (() -> Void)?

    @State private var path: [AddRoute]
    @State private var recent = RecentPhotos()
    @State private var picked: [String]
    @State private var adding = false

    init(connectors: ConnectorStore, attachments: Binding<[Attachment]>, inGroup: Bool = false,
         onScreen: (() -> Void)? = nil,
         onPick: @escaping (AttachSource) -> Void) {
        self.connectors = connectors
        _attachments = attachments
        self.inGroup = inGroup
        self.onPick = onPick
        self.onScreen = onScreen
        var start: [AddRoute] = []
        switch DemoMode.screen {
        case "connectors": start = [.connectors]
        case "skills": start = [.skills]
        case "models": start = [.models]
        default: break
        }
        _path = State(initialValue: start)
        _picked = State(initialValue: DemoMode.screen == "attach" ? ["demo0", "demo2"] : [])
    }

    private var imageCount: Int { attachments.filter { $0.kind == .image }.count }
    private var roomForImages: Int {
        max(0, min(AttachmentStore.maxImages - imageCount, AttachmentStore.maxFiles - attachments.count))
    }
    private var filesFull: Bool { attachments.count >= AttachmentStore.maxFiles }
    private var hasCamera: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) || DemoMode.isOn }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(spacing: 14) {
                    HStack(spacing: 10) {
                        tile("Camera", icon: "camera", off: roomForImages == 0 || !hasCamera) { onPick(.camera) }
                        tile("Photos", icon: "photo.on.rectangle", off: roomForImages == 0) { onPick(.photos) }
                        tile("Files", icon: "paperclip", off: filesFull) { onPick(.files) }
                    }
                    photoStrip
                    card {
                        if !inGroup {
                            NavigationLink(value: AddRoute.connectors) { connectorsRow }
                                .buttonStyle(.plain)
                            divider
                            NavigationLink(value: AddRoute.skills) {
                                row("Skills", icon: "square.stack.3d.up",
                                    detail: BotSkill.key(settings.skill)?.label ?? String(localized: "None"), chevron: true)
                            }
                            .buttonStyle(.plain)
                            divider
                        }
                        NavigationLink(value: AddRoute.models) {
                            row("Model", icon: "cpu", detail: settings.modelInfo.shortName, chevron: true)
                        }
                        .buttonStyle(.plain)
                    }
                    if let onScreen {
                        card {
                            Button { onScreen() } label: { row("Your VM's screen", icon: "display", detail: String(localized: "Watch or take control")) }
                                .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 24)
            }
            .scrollBounceBehavior(.basedOnSize)
            .background(Theme.background)
            .navigationTitle("Add to chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: {
                        Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.text)
                    }
                    .accessibilityLabel("Close")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    // Photos is a tile now: this only shows once recent photos are picked.
                    if !picked.isEmpty {
                        Button { addPicked() } label: {
                            if adding { ProgressView() } else { Text("Add \(picked.count)").fontWeight(.semibold) }
                        }
                        .disabled(adding)
                    }
                }
            }
            .navigationDestination(for: AddRoute.self) { route in
                switch route {
                case .connectors: ConnectorsView(store: connectors)
                case .skills: SkillsView()
                case .models: ModelsView()
                }
            }
        }
        .task {
            await recent.load()
            await connectors.load(auth: auth)
        }
        .presentationDetents(DemoMode.isOn ? [.large] : [.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(28)
        .presentationBackground(Theme.background)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }

    // MARK: - Recent photos

    @ViewBuilder private var photoStrip: some View {
        switch recent.state {
        case .ready where !recent.items.isEmpty:
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(recent.items) { item in thumb(item) }
                }
                .padding(.horizontal, 16)
            }
            .padding(.horizontal, -16)
        case .needsAccess:
            Button { Task { await recent.requestAccess() } } label: {
                HStack(spacing: 12) {
                    Image(systemName: "photo.stack").font(.system(size: 20)).foregroundStyle(Theme.text)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Show your recent photos").font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.text)
                        Text("Pick one with a tap instead of opening Photos.").font(.system(size: 13)).foregroundStyle(Theme.muted)
                    }
                    Spacer(minLength: 0)
                }
                .padding(14)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            }
            .buttonStyle(.plain)
        default:
            EmptyView()
        }
    }

    private func thumb(_ item: RecentPhotos.Item) -> some View {
        let on = picked.contains(item.id)
        let blocked = !on && picked.count >= roomForImages
        return Button { toggle(item.id) } label: {
            ZStack(alignment: .topTrailing) {
                Group {
                    if let img = item.image {
                        Image(uiImage: img).resizable().scaledToFill()
                    } else {
                        Theme.surface
                    }
                }
                .frame(width: 104, height: 104)
                .clipped()
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay {
                    if on {
                        RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.accent, lineWidth: 3)
                    }
                }
                Circle()
                    .fill(on ? Theme.accent : Color.black.opacity(0.28))
                    .overlay(Circle().stroke(Color.white, lineWidth: 1.5))
                    .overlay {
                        if on {
                            Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
                        }
                    }
                    .frame(width: 22, height: 22)
                    .padding(7)
            }
        }
        .buttonStyle(.plain)
        .disabled(blocked || adding)
        .opacity(blocked ? 0.45 : 1)
        .accessibilityLabel(on ? "Photo, selected" : "Photo")
    }

    private func toggle(_ id: String) {
        if let i = picked.firstIndex(of: id) { picked.remove(at: i) } else { picked.append(id) }
    }

    private func addPicked() {
        adding = true
        let ids = picked
        Task {
            for id in ids {
                guard attachments.filter({ $0.kind == .image }).count < AttachmentStore.maxImages,
                      attachments.count < AttachmentStore.maxFiles else { break }
                if let data = await recent.data(for: id), let a = try? AttachmentStore.image(from: data) {
                    attachments.append(a)
                }
            }
            adding = false
            picked = []
            dismiss()
        }
    }

    // MARK: - Rows

    private var connectorsRow: some View {
        HStack(spacing: 12) {
            Image(systemName: "square.grid.2x2").font(.system(size: 18)).foregroundStyle(Theme.text).frame(width: 24)
            Text("Connectors").font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            let on = connectors.connected
            if !on.isEmpty {
                HStack(spacing: -7) {
                    ForEach(on.prefix(4)) { info in
                        ConnectorLogo(info: info, size: 24)
                            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Theme.surface, lineWidth: 2))
                    }
                }
                Text(verbatim: settings.useConnectors && account.canUse(space: "connectors")
                     ? String(localized: "On") : String(localized: "Off"))
                    .font(.system(size: 15)).foregroundStyle(Theme.muted)
            } else {
                Text("Add").font(.system(size: 15)).foregroundStyle(Theme.muted)
            }
            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.muted)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 54)
        .contentShape(Rectangle())
    }

    private func row(_ title: LocalizedStringKey, icon: String, detail: String? = nil, chevron: Bool = false) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).font(.system(size: 18)).foregroundStyle(Theme.text).frame(width: 24)
            Text(title).font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            if let detail {
                Text(verbatim: detail).font(.system(size: 15)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            if chevron {
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.muted)
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 54)
        .contentShape(Rectangle())
    }

    /// One of the three big tiles: the icon over its name, in the text color.
    private func tile(_ title: LocalizedStringKey, icon: String, off: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 8) {
                Image(systemName: icon)
                    .font(.system(size: 22, weight: .regular))
                    .frame(height: 26)
                Text(title).font(.system(size: 15, weight: .medium))
            }
            .foregroundStyle(Theme.text)
            .frame(maxWidth: .infinity)
            .frame(height: 92)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(TilePressStyle())
        .disabled(off)
        .opacity(off ? 0.4 : 1)
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(spacing: 0) { content() }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private var divider: some View {
        Rectangle().fill(Theme.muted.opacity(0.22)).frame(height: 0.5).padding(.leading, 50)
    }
}

/// A tile dims and shrinks a touch while pressed.
private struct TilePressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .opacity(configuration.isPressed ? 0.75 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

// MARK: - Connectors

struct ConnectorsView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account
    let store: ConnectorStore
    @State private var confirm: ConnectedRow?

    private var allowed: Bool { account.canUse(space: "connectors") }

    var body: some View {
        @Bindable var settings = settings
        List {
            Section {
                Toggle(isOn: $settings.useConnectors) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Use in chat").foregroundStyle(Theme.text)
                        Text("Your companion reads from your apps when a message mentions one, like email, a repo or a doc. Other replies skip them so they start faster.")
                            .font(.system(size: 13)).foregroundStyle(Theme.muted)
                    }
                }
                .tint(Theme.accent)
                .disabled(!allowed || store.count == 0)
                .listRowBackground(Theme.surface)
            } footer: {
                if !allowed {
                    Text("Connectors come with Pro. Your free plan can still see what's available.")
                } else if !store.serverReady {
                    Text("Connectors aren't set up on the Lumina server yet.")
                } else if let e = store.error {
                    Text(verbatim: e)
                } else {
                    Text("Connectors are shared with Lumina on the web and on iPhone.")
                }
            }

            if store.count > 0 {
                Section("Connected") {
                    ForEach(store.connected) { info in item(info, row: store.row(for: info)) }
                    ForEach(store.custom) { r in item(Self.customInfo(r), row: r) }
                }
            }

            Section("Add a connector") {
                ForEach(store.available) { info in item(info, row: nil) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Connectors")
        .navigationBarTitleDisplayMode(.inline)
        .task { await store.load(auth: auth) }
        .sheet(isPresented: Binding(get: { store.signInURL != nil },
                                    set: { if !$0 { store.signInURL = nil; Task { await store.load(auth: auth) } } })) {
            if let u = store.signInURL { SafariView(url: u).ignoresSafeArea() }
        }
        .confirmationDialog(Text(verbatim: confirm.map { String(localized: "Disconnect \($0.label)?") } ?? ""),
                            isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }),
                            titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) {
                if let c = confirm { Task { await store.disconnect(c, auth: auth) } }
                confirm = nil
            }
        } message: {
            Text("It's removed from Lumina on every device.")
        }
    }

    private func item(_ info: ConnectorInfo, row: ConnectedRow?) -> some View {
        HStack(spacing: 12) {
            ConnectorLogo(info: info, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: info.label).font(.system(size: 16)).foregroundStyle(Theme.text)
                Text(verbatim: (row?.account).flatMap { $0.isEmpty ? nil : $0 } ?? info.summary)
                    .font(.system(size: 13)).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            if store.busy == info.id || (row != nil && store.busy == row?.id) {
                ProgressView()
            } else if let row {
                Menu {
                    Button("Disconnect", role: .destructive) { confirm = row }
                } label: {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 21)).foregroundStyle(Theme.accent)
                }
                .accessibilityLabel("Connected")
            } else if allowed && store.needsSetup(info) {
                Button("Set up") { store.signInURL = ConnectorStore.setupURL }
                    .font(.system(size: 14, weight: .semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.textSecondary)
                    .disabled(!store.serverReady)
                    .accessibilityHint("Opens Lumina's website, where this connector is set up")
            } else {
                Button("Connect") { Task { await store.connect(info, auth: auth) } }
                    .font(.system(size: 14, weight: .semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.accent)
                    .disabled(!allowed || !store.serverReady)
            }
        }
        .padding(.vertical, 2)
        .listRowBackground(Theme.surface)
    }

    static func customInfo(_ r: ConnectedRow) -> ConnectorInfo {
        ConnectorInfo(id: r.id, kind: "mcp", label: r.label, summary: r.url ?? "", url: r.url ?? "",
                      color: "#6366F1", hasLogo: false)
    }
}

/// A connector's logo on a white tile, so dark marks (GitHub, Notion,
/// Vercel) read on every theme. Services with no bundled mark get a
/// coloured letter.
struct ConnectorLogo: View {
    let info: ConnectorInfo
    var size: CGFloat = 32

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
        shape.fill(Color.white)
            .overlay {
                if info.id == "google" {
                    Image("GoogleG").resizable().scaledToFit().padding(size * 0.2)
                } else if info.hasLogo {
                    Image("Connectors/\(info.id)").resizable().scaledToFit().padding(size * 0.2)
                } else {
                    Text(verbatim: String(info.label.prefix(1)).uppercased())
                        .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
                        .foregroundStyle(Color(hex: UInt32(info.color.dropFirst(), radix: 16) ?? 0x6366F1))
                }
            }
            .overlay(shape.stroke(Color.black.opacity(0.08), lineWidth: 0.5))
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

// MARK: - Skills

struct SkillsView: View {
    @Environment(BotSettings.self) private var settings

    var body: some View {
        List {
            Section {
                pick(nil)
                ForEach(BotSkill.all) { pick($0) }
            } footer: {
                Text("A skill changes how your companion answers until you turn it off. It keeps its own name and personality.")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Skills")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func pick(_ s: BotSkill?) -> some View {
        let chosen = settings.skill == (s?.key ?? "")
        return Button { settings.skill = s?.key ?? "" } label: {
            HStack(spacing: 12) {
                Image(systemName: s?.icon ?? "circle.slash")
                    .font(.system(size: 17)).foregroundStyle(s == nil ? Theme.textSecondary : Theme.accent).frame(width: 26)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: s?.label ?? String(localized: "No skill")).font(.system(size: 16)).foregroundStyle(Theme.text)
                    if let s {
                        Text(verbatim: s.summary).font(.system(size: 13)).foregroundStyle(Theme.muted)
                    }
                }
                Spacer(minLength: 8)
                if chosen {
                    Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Theme.surface)
    }
}

// MARK: - Model

struct ModelsView: View {
    @Environment(BotSettings.self) private var settings
    @Environment(AccountState.self) private var account

    var body: some View {
        List {
            Section {
                ForEach(BotSettings.models) { m in pick(m) }
            } footer: {
                Text("Your companion uses this model for every reply. Usage is shared with Lumina.")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Model")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func pick(_ m: LuminaModel) -> some View {
        let open = account.canUse(model: m.id)
        let chosen = settings.model == m.id
        return Button { if open { settings.model = m.id } } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: m.name).font(.system(size: 16)).foregroundStyle(Theme.text)
                    Text(verbatim: m.summary).font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 8)
                if !open {
                    Label("Pro", systemImage: "lock.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.textSecondary)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(Theme.muted.opacity(0.18), in: Capsule())
                } else if chosen {
                    Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.accent)
                }
            }
            .contentShape(Rectangle())
            .opacity(open ? 1 : 0.6)
        }
        .buttonStyle(.plain)
        .disabled(!open)
        .listRowBackground(Theme.surface)
    }
}

// MARK: - Recent photos

/// The newest photos in the library, for the strip at the top of the sheet.
/// Asks for photo access only when the user taps "Show your recent photos".
@MainActor
@Observable
final class RecentPhotos {
    enum Access { case unknown, needsAccess, denied, ready }

    struct Item: Identifiable {
        let id: String
        var image: UIImage?
        let asset: PHAsset?
    }

    var state: Access = .unknown
    var items: [Item] = []

    func load() async {
        if DemoMode.isOn {
            items = (0..<8).map { Item(id: "demo\($0)", image: Self.demoImage($0), asset: nil) }
            state = .ready
            return
        }
        switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
        case .authorized, .limited: fetch()
        case .notDetermined: state = .needsAccess
        default: state = .denied
        }
    }

    func requestAccess() async {
        let s = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        if s == .authorized || s == .limited { fetch() } else { state = .denied }
    }

    private func fetch() {
        let opts = PHFetchOptions()
        opts.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        opts.fetchLimit = 24
        let result = PHAsset.fetchAssets(with: .image, options: opts)
        var list: [Item] = []
        result.enumerateObjects { a, _, _ in list.append(Item(id: a.localIdentifier, image: nil, asset: a)) }
        items = list
        state = .ready
        let o = PHImageRequestOptions()
        o.deliveryMode = .opportunistic
        o.isNetworkAccessAllowed = true
        for item in list {
            guard let a = item.asset else { continue }
            let id = item.id
            PHImageManager.default().requestImage(for: a, targetSize: CGSize(width: 260, height: 260),
                                                  contentMode: .aspectFill, options: o) { [weak self] img, _ in
                guard let img else { return }
                Task { @MainActor in
                    guard let self, let i = self.items.firstIndex(where: { $0.id == id }) else { return }
                    self.items[i].image = img
                }
            }
        }
    }

    /// The full photo, for sending.
    func data(for id: String) async -> Data? {
        guard let item = items.first(where: { $0.id == id }) else { return nil }
        guard let a = item.asset else { return item.image?.jpegData(compressionQuality: 0.85) }
        let o = PHImageRequestOptions()
        o.isNetworkAccessAllowed = true
        o.deliveryMode = .highQualityFormat
        return await withCheckedContinuation { c in
            PHImageManager.default().requestImageDataAndOrientation(for: a, options: o) { data, _, _, _ in
                c.resume(returning: data)
            }
        }
    }

    /// Stand-in photos for screenshot mode.
    static func demoImage(_ i: Int) -> UIImage {
        let looks: [(UInt32, UInt32, String)] = [
            (0xF59E0B, 0xEF4444, "sun.horizon.fill"), (0x0EA5E9, 0x6366F1, "mountain.2.fill"),
            (0x22C55E, 0x0D9488, "leaf.fill"), (0xA855F7, 0xEC4899, "sparkles"),
            (0x78350F, 0xD97706, "cup.and.saucer.fill"), (0x334155, 0x0F172A, "building.2.fill"),
            (0xF472B6, 0xFB923C, "pawprint.fill"), (0x14B8A6, 0x3B82F6, "water.waves")
        ]
        let (a, b, symbol) = looks[i % looks.count]
        let size = CGSize(width: 300, height: 300)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let colors = [UIColor(rgb: a).cgColor, UIColor(rgb: b).cgColor] as CFArray
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
                ctx.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
            }
            let cfg = UIImage.SymbolConfiguration(pointSize: 110, weight: .regular)
            if let s = UIImage(systemName: symbol, withConfiguration: cfg)?.withTintColor(.white.withAlphaComponent(0.85), renderingMode: .alwaysOriginal) {
                s.draw(at: CGPoint(x: (size.width - s.size.width) / 2, y: (size.height - s.size.height) / 2))
            }
        }
    }
}

private extension UIColor {
    convenience init(rgb: UInt32) {
        self.init(red: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255,
                  blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
    }
}
