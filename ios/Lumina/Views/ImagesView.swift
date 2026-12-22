import SwiftUI
import UIKit

/// Images (js/images.js): describe a picture, pick a shape and a style,
/// and Lumina generates it. Pictures are saved to the account once
/// lumina_images exists (ImagesStore), and show in Library too.
struct ImagesView: View {
    @Environment(AuthService.self) private var auth
    @Environment(ImagesStore.self) private var images
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router

    @State private var prompt = ""
    @State private var aspect: ImageAspect = .square
    @State private var style: ImageStyle = .none
    @State private var opened: GeneratedImage?
    @State private var toast: String?
    @FocusState private var focused: Bool

    private let ideas = [
        "A lighthouse on a cliff at dusk, waves crashing, warm light in the window",
        "A cozy reading nook in a treehouse, rain on the windows",
        "A red fox curled up asleep in fresh snow, morning light",
        "A futuristic night market in Bangkok, neon signs reflecting on wet streets"
    ]

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    header.id("top")
                    composer
                    if images.items.isEmpty && images.pending == nil {
                        empty
                    } else {
                        grid
                        Text(images.cloudOn
                             ? "Each image uses your daily limit like a few chat messages. Images are saved to your account until you delete them."
                             : "Each image uses your daily limit like a few chat messages. Images stay on this device until you delete them.")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.muted)
                            .frame(maxWidth: .infinity)
                    }
                }
                .foregroundStyle(Theme.text)
                .padding(16)
                .frame(maxWidth: 900)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .overlay(alignment: .bottom) {
                if let toast {
                    Text(verbatim: toast)
                        .font(.system(size: 14, weight: .medium))
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .glass(Capsule(), tint: 0.8)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 12)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .onAppear { takeDraft(proxy) }
            .onChange(of: router.imageDraft) { _, _ in takeDraft(proxy) }
            .sheet(item: $opened) { item in
                ImageDetailSheet(item: item,
                                 onAgain: { again(item) },
                                 onEdit: {
                                     use(item)
                                     prompt = item.prompt
                                     withAnimation { proxy.scrollTo("top", anchor: .top) }
                                     focused = true
                                 })
                    .environment(images)
                    .themedSheet()
            }
        }
    }

    // MARK: pieces

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Images").font(.system(size: 26, weight: .bold))
            Text("Describe a picture and Lumina will make it.")
                .font(.system(size: 14)).foregroundStyle(Theme.muted)
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 12) {
            TextField("Describe your image", text: $prompt, prompt: .hint("Describe your image"), axis: .vertical)
                .lineLimit(3...6)
                .font(.system(size: 16))
                .focused($focused)
                .submitLabel(.return)

            styleCards

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(ImageAspect.allCases) { a in
                        Button { aspect = a } label: {
                            HStack(spacing: 6) {
                                RoundedRectangle(cornerRadius: 2.5)
                                    .strokeBorder(lineWidth: 1.5)
                                    .frame(width: a.ratio >= 1 ? 16 : 16 * a.ratio, height: a.ratio >= 1 ? 16 / a.ratio : 16)
                                    .frame(width: 16, height: 16)
                                Text(verbatim: a.rawValue).font(.system(size: 13, weight: .semibold))
                            }
                            .padding(.horizontal, 11)
                            .frame(height: 34)
                            .foregroundStyle(aspect == a ? Theme.onText : Theme.textSecondary)
                            .background(Capsule().fill(aspect == a ? Theme.text : Color.clear))
                            .overlay(Capsule().strokeBorder(aspect == a ? Color.clear : Theme.edge, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Text(a.label))
                        .accessibilityAddTraits(aspect == a ? .isSelected : [])
                    }
                }
            }

            HStack(spacing: 10) {
                Spacer(minLength: 0)
                Button { start(prompt, aspect, style) } label: {
                    HStack(spacing: 6) {
                        if images.isGenerating { ProgressView().controlSize(.small).tint(Theme.onText) }
                        else { Image(systemName: "sparkles") }
                        Text(LocalizedStringKey(images.isGenerating ? "Generating…" : "Generate"))
                    }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(images.isGenerating || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(14)
        .card(radius: 22)
    }

    /// Styles as sample pictures: the same fox in each style
    /// (Assets.xcassets/style-*), so you can see what a style does.
    private var styleCards: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(ImageStyle.allCases) { s in
                    let on = style == s
                    Button { style = s } label: {
                        VStack(spacing: 5) {
                            Image("style-" + s.rawValue)
                                .resizable()
                                .scaledToFill()
                                .frame(width: 78, height: 78)
                                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .overlay {
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .strokeBorder(on ? Theme.accent : Theme.edge, lineWidth: on ? 2.5 : 1)
                                }
                            Text(s.label)
                                .font(.system(size: 12, weight: on ? .semibold : .medium))
                                .foregroundStyle(on ? Theme.text : Theme.textSecondary)
                                .lineLimit(1)
                        }
                        .frame(width: 78)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(s.label))
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .animation(.easeOut(duration: 0.15), value: on)
                }
            }
            .padding(.vertical, 2)
        }
    }

    private var empty: some View {
        VStack(spacing: 10) {
            Image(systemName: "photo.on.rectangle.angled")
                .font(.system(size: 26))
                .foregroundStyle(Theme.accent)
                .frame(width: 56, height: 56)
                .card()
            Text("Nothing here yet").font(.system(size: 19, weight: .semibold))
            Text("Try one of these, or write your own above.")
                .font(.system(size: 14)).foregroundStyle(Theme.muted)
            VStack(spacing: 8) {
                ForEach(ideas, id: \.self) { idea in
                    Button {
                        prompt = idea
                        focused = true
                    } label: {
                        Text(LocalizedStringKey(idea))
                            .font(.system(size: 14))
                            .foregroundStyle(Theme.textSecondary)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .card(radius: 16)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.top, 6)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
    }

    private var grid: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 10)], spacing: 10) {
            if let p = images.pending {
                Color.clear
                    .aspectRatio(1, contentMode: .fit)
                    .overlay {
                        VStack(spacing: 8) {
                            ProgressView()
                            Text("Creating…").font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Theme.textSecondary)
                        }
                    }
                    .card(radius: 16)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text("Generating \(p.prompt)"))
            }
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
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.edge, lineWidth: 1))
                        .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: item.prompt))
                .contextMenu {
                    Button { again(item) } label: { Label("Generate again", systemImage: "arrow.clockwise") }
                    Button { UIPasteboard.general.string = item.prompt } label: { Label("Copy prompt", systemImage: "doc.on.doc") }
                    Button(role: .destructive) { images.delete(item) } label: { Label("Delete", systemImage: "trash") }
                }
            }
        }
    }

    // MARK: actions

    /// "Edit prompt" from Library or Creations: put it in the composer.
    private func takeDraft(_ proxy: ScrollViewProxy) {
        guard let item = router.imageDraft else { return }
        let run = router.imageDraftRun
        router.imageDraft = nil
        router.imageDraftRun = false
        withAnimation { proxy.scrollTo("top", anchor: .top) }
        if run {
            again(item)
        } else {
            use(item)
            prompt = item.prompt
            focused = true
        }
    }

    private func use(_ item: GeneratedImage) {
        aspect = ImageAspect.from(item.aspect)
        style = ImageStyle(rawValue: item.style) ?? .none
    }

    private func again(_ item: GeneratedImage) {
        use(item)
        start(item.prompt, ImageAspect.from(item.aspect), ImageStyle(rawValue: item.style) ?? .none)
    }

    private func start(_ text: String, _ a: ImageAspect, _ s: ImageStyle) {
        guard !images.isGenerating else { return }
        guard account.canUse(space: "images") else {
            router.upgrade(String(localized: "Images is included with Pro and above."))
            return
        }
        focused = false
        Task {
            do {
                try await images.generate(prompt: text, aspect: a, style: s, auth: auth)
            } catch let e as APIError where e.code == "plan_required" {
                router.upgrade(e.message)
            } catch {
                show(APIError.describe(error))
            }
            await account.refresh(auth: auth)
        }
    }

    private func show(_ msg: String) {
        withAnimation { toast = msg }
        Task {
            try? await Task.sleep(for: .seconds(3.5))
            withAnimation { toast = nil }
        }
    }
}

/// One image, full size: share or save, generate again, edit or copy the
/// prompt, delete.
struct ImageDetailSheet: View {
    @Environment(ImagesStore.self) private var images
    @Environment(\.dismiss) private var dismiss

    let item: GeneratedImage
    let onAgain: () -> Void
    let onEdit: () -> Void

    @State private var confirmDelete = false
    @State private var copied = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let ui = images.image(item) {
                        Image(uiImage: ui)
                            .resizable()
                            .scaledToFit()
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .frame(maxWidth: .infinity)
                    }
                    Text(verbatim: item.prompt)
                        .font(.system(size: 15))
                        .textSelection(.enabled)
                    Text(meta)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.muted)

                    if let ui = images.image(item) {
                        ShareLink(item: Image(uiImage: ui),
                                  preview: SharePreview(Text(verbatim: item.prompt), image: Image(uiImage: ui))) {
                            Label("Save or share", systemImage: "square.and.arrow.up")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(PrimaryButtonStyle())
                    }
                    HStack(spacing: 10) {
                        Button {
                            dismiss()
                            onAgain()
                        } label: { Label("Generate again", systemImage: "arrow.clockwise").frame(maxWidth: .infinity) }
                        Button {
                            dismiss()
                            onEdit()
                        } label: { Label("Edit prompt", systemImage: "pencil").frame(maxWidth: .infinity) }
                    }
                    .buttonStyle(GhostButtonStyle())
                    HStack(spacing: 10) {
                        Button {
                            UIPasteboard.general.string = item.prompt
                            copied = true
                        } label: {
                            Label(LocalizedStringKey(copied ? "Copied" : "Copy prompt"), systemImage: copied ? "checkmark" : "doc.on.doc")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(GhostButtonStyle())
                        Button(role: .destructive) { confirmDelete = true } label: {
                            Label("Delete", systemImage: "trash").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(GhostButtonStyle())
                        .foregroundStyle(Theme.danger)
                    }
                }
                .foregroundStyle(Theme.text)
                .padding(16)
            }
            .sheetBackground()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Close")
                }
            }
            .confirmationDialog("Delete this image?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) {
                    images.delete(item)
                    dismiss()
                }
            } message: {
                Text("It will be removed from this device.")
            }
        }
        .presentationDetents([.large])
        .preferredColorScheme(Theme.scheme)
    }

    private var meta: String {
        let a = ImageAspect.from(item.aspect)
        var parts = [String(localized: a.label) + " · " + a.rawValue]
        if let s = ImageStyle(rawValue: item.style), s != .none { parts.append(String(localized: s.label)) }
        parts.append(item.created.formatted(date: .abbreviated, time: .shortened))
        return parts.joined(separator: " · ")
    }
}
