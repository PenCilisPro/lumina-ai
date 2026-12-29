import SwiftUI

/// Library, opened from the sidebar: your images, your skills, your
/// connectors and the skills marketplace (the last three are the same
/// screens as Lumina Code's + sheet).
struct LibrarySheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(AppSettings.self) private var settings
    @Environment(SkillStore.self) private var skills
    @Environment(ConnectorStore.self) private var connectors
    @Environment(ImagesStore.self) private var images
    @Environment(\.dismiss) private var dismiss

    @State private var path: [CodeAddRoute]

    init() {
        var start: [CodeAddRoute] = []
        switch DemoMode.screen {
        case "library-connectors": start = [.connectors]
        case "library-skills": start = [.skills]
        case "library-market": start = [.market]
        case "library-images", "library-image": start = [.images]
        default: break
        }
        _path = State(initialValue: start)
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    NavigationLink(value: CodeAddRoute.images) { imagesRow }
                } footer: {
                    Text(LocalizedStringKey(images.cloudOn
                        ? "Every image you've made, saved to your account."
                        : "Every image you've made on this iPhone."))
                }
                .listRowBackground(Theme.surface)

                Section {
                    NavigationLink(value: CodeAddRoute.skills) {
                        row("Skills", icon: "square.stack.3d.up",
                            detail: skills.get(settings.codeSkill)?.name ?? String(localized: "Off"))
                    }
                    NavigationLink(value: CodeAddRoute.connectors) { connectorsRow }
                } footer: {
                    Text("Skills shape how Lumina Code works. Connectors let Lumina read from your apps, and they're shared with the web, the desktop app and Lumina Bot.")
                }
                .listRowBackground(Theme.surface)

                Section {
                    NavigationLink(value: CodeAddRoute.market) {
                        row("Browse skills", icon: "arrow.down.circle",
                            detail: skills.market.isEmpty ? "" : String(localized: "\(skills.market.count) skills"))
                    }
                } header: {
                    Text("Marketplace")
                } footer: {
                    Text("Install a skill and it shows up under Skills. Only install ones you trust.")
                }
                .listRowBackground(Theme.surface)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.background)
            .navigationTitle("Library")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Icon("xmark", size: 17) }
                        .accessibilityLabel("Close")
                }
            }
            .navigationDestination(for: CodeAddRoute.self) { route in
                switch route {
                case .connectors: CodeConnectorsView()
                case .skills: CodeSkillsView()
                case .market: SkillMarketView()
                case .images: LibraryImagesView()
                }
            }
        }
        .task { await connectors.load(auth: auth) }
        .presentationBackground(Theme.background)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }

    private func row(_ title: LocalizedStringKey, icon: String, detail: String) -> some View {
        HStack(spacing: 12) {
            Icon(icon, size: 19).foregroundStyle(Theme.textSecondary).frame(width: 24)
            Text(title).font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            Text(verbatim: detail).font(.system(size: 15)).foregroundStyle(Theme.muted).lineLimit(1)
        }
        .frame(minHeight: 44)
    }

    private var imagesRow: some View {
        HStack(spacing: 12) {
            Icon("photo.on.rectangle", size: 19).foregroundStyle(Theme.textSecondary).frame(width: 24)
            Text("Images").font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            if images.items.isEmpty {
                Text("None yet").font(.system(size: 15)).foregroundStyle(Theme.muted)
            } else {
                HStack(spacing: -7) {
                    ForEach(images.items.prefix(4)) { item in
                        Group {
                            if let ui = images.image(item) {
                                Image(uiImage: ui).resizable().scaledToFill()
                            } else {
                                Theme.surface
                            }
                        }
                        .frame(width: 24, height: 24)
                        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Theme.surface, lineWidth: 2))
                    }
                }
                Text(verbatim: "\(images.items.count)").font(.system(size: 15)).foregroundStyle(Theme.muted)
            }
        }
        .frame(minHeight: 44)
    }

    private var connectorsRow: some View {
        HStack(spacing: 12) {
            Icon("square.grid.2x2", size: 19).foregroundStyle(Theme.textSecondary).frame(width: 24)
            Text("Connectors").font(.system(size: 16)).foregroundStyle(Theme.text)
            Spacer(minLength: 8)
            let on = connectors.connected
            if on.isEmpty {
                Text("Add").font(.system(size: 15)).foregroundStyle(Theme.muted)
            } else {
                HStack(spacing: -7) {
                    ForEach(on.prefix(4)) { info in
                        ConnectorLogo(info: info, size: 24)
                            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Theme.surface, lineWidth: 2))
                    }
                }
                Text(verbatim: "\(connectors.count)").font(.system(size: 15)).foregroundStyle(Theme.muted)
            }
        }
        .frame(minHeight: 44)
    }
}

/// Library > Images: every picture made with Images, newest first. Open
/// one to save, share, copy or delete it; "Generate again" and "Edit
/// prompt" take it to Creations > Images. Readable on any plan, so past
/// pictures stay reachable after a plan change.
struct LibraryImagesView: View {
    @Environment(ImagesStore.self) private var images
    @Environment(AppRouter.self) private var router
    @State private var opened: GeneratedImage?

    var body: some View {
        ScrollView {
            if images.items.isEmpty {
                VStack(spacing: 12) {
                    Icon("photo.on.rectangle", size: 36).foregroundStyle(Theme.muted)
                    Text("No images yet").font(.system(size: 19, weight: .semibold))
                    Text("Pictures you make in Creations show up here.")
                        .font(.system(size: 15)).foregroundStyle(Theme.muted)
                        .multilineTextAlignment(.center)
                }
                .foregroundStyle(Theme.text)
                .padding(32)
                .frame(maxWidth: .infinity)
                .padding(.top, 60)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 4)], spacing: 4) {
                    ForEach(images.items) { item in
                        Button { opened = item } label: {
                            Color.clear
                                .aspectRatio(1, contentMode: .fit)
                                .overlay {
                                    if let ui = images.image(item) {
                                        Image(uiImage: ui).resizable().scaledToFill()
                                    } else {
                                        Image(systemName: "photo").foregroundStyle(Theme.muted)
                                    }
                                }
                                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Text(verbatim: item.prompt))
                    }
                }
                .padding(.horizontal, 4)
                Text(LocalizedStringKey(images.cloudOn
                    ? "Saved to your account. Delete a picture to remove it everywhere."
                    : "Saved on this iPhone."))
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity)
                    .padding(16)
            }
        }
        .background(Theme.background)
        .navigationTitle("Images")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await images.syncNow() }
        .sheet(item: $opened) { item in
            ImageDetailSheet(item: item,
                             onAgain: { open(item, run: true) },
                             onEdit: { open(item, run: false) })
                .environment(images)
                .themedSheet()
        }
        .onAppear {
            if opened == nil, DemoMode.screen == "library-image" { opened = images.items.first }
        }
    }

    private func open(_ item: GeneratedImage, run: Bool) {
        router.imageDraftRun = run
        router.imageDraft = item
        router.tab = .creations
        router.sheet = nil
    }
}

/// "Get Lumina Bot" in the sidebar. Lumina Bot is its own app now; until
/// it's on the App Store this says so instead of linking anywhere.
struct GetBotSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                Icon("face.smiling", size: 44)
                    .foregroundStyle(.white)
                    .frame(width: 84, height: 84)
                    .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Theme.gradient))
                    .padding(.top, 12)
                Text(verbatim: "Lumina Bot")
                    .font(.system(size: 24, weight: .bold))
                Text("Your companion and to-do helper, now in its own app: voice calls, your calendar and reminders, and check-ins through the day. It uses your Lumina account.")
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.muted)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 8)
                if let url = LuminaConfig.luminaBotAppStoreURL {
                    Button { openURL(url) } label: {
                        Text("Get it on the App Store")
                            .font(.system(size: 16, weight: .semibold))
                            .frame(maxWidth: .infinity).frame(height: 50)
                            .foregroundStyle(Theme.onText)
                            .background(Capsule().fill(Theme.text))
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 8)
                } else {
                    Text("Not on the App Store yet.")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.textSecondary)
                        .padding(.horizontal, 14).frame(height: 34)
                        .background(Capsule().fill(Theme.surface))
                        .padding(.top, 8)
                }
                Spacer()
            }
            .foregroundStyle(Theme.text)
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Icon("xmark", size: 17) }
                        .accessibilityLabel("Close")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .preferredColorScheme(Theme.scheme)
        .tint(Theme.accent)
    }
}
