import SwiftUI
import UIKit
import PhotosUI

/// Lumina Bot (js/bot.js, css/bot.css): your bots, each one texts like a
/// real person. The list first; tap a bot to open its chat (as on phones).
struct BotView: View {
    @Environment(BotStore.self) private var bots
    @State private var showChat = false
    @State private var creating = false
    @State private var query = ""

    var body: some View {
        Group {
            if showChat, let bot = bots.active {
                BotChatView(bot: bot, onBack: { withAnimation(.easeOut(duration: 0.2)) { showChat = false } })
                    .transition(.move(edge: .trailing))
            } else {
                list.transition(.move(edge: .leading))
            }
        }
        .sheet(isPresented: $creating) {
            CreateBotSheet { id in
                bots.activeID = id
                showChat = true
            }
            .environment(bots)
        }
    }

    private var filtered: [BotProfile] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return bots.bots.filter { q.isEmpty || $0.name.lowercased().contains(q) }
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Your bots").font(.system(size: 22, weight: .bold))
                Spacer()
                Button { creating = true } label: {
                    Label("New bot", systemImage: "plus")
                }
                .buttonStyle(PrimaryButtonStyle())
            }
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
                TextField("Search bots", text: $query).autocorrectionDisabled()
            }
            .padding(.horizontal, 14)
            .frame(height: 42)
            .card(radius: 14)

            if bots.bots.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "face.smiling").font(.system(size: 36)).foregroundStyle(Theme.gradient)
                    Text("No bot here yet").font(.system(size: 20, weight: .semibold))
                    Text("Create a bot, tell it who it is, and start talking to it like you would with a person.")
                        .multilineTextAlignment(.center).foregroundStyle(Theme.muted)
                    Button("Create your first bot") { creating = true }.buttonStyle(GhostButtonStyle())
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 50)
            } else if filtered.isEmpty {
                Text("No bots match “\(query)”.").foregroundStyle(Theme.muted).padding(.top, 10)
            }

            ScrollView {
                LazyVStack(spacing: 4) {
                    ForEach(filtered) { b in
                        Button {
                            bots.activeID = b.id
                            withAnimation(.easeOut(duration: 0.2)) { showChat = true }
                        } label: { row(b) }
                        .buttonStyle(.plain)
                    }
                }
            }
            Text("Your bots and chats live on this device only.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
                .frame(maxWidth: .infinity)
        }
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }

    private func row(_ b: BotProfile) -> some View {
        let last = b.messages.last
        let preview: String = {
            guard let last else { return String(localized: "Say hi — they're waiting.") }
            let text = last.content.replacingOccurrences(of: #"[#*_`>\-]+"#, with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return (last.role == .user ? String(localized: "You: ") : "") + String(text.prefix(46))
        }()
        return HStack(spacing: 12) {
            BotAvatar(bot: b, size: 46)
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(verbatim: b.name).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                    Spacer()
                    Text(verbatim: Self.listTime(Date(millis: last?.createdAt ?? b.updatedAt)))
                        .font(.system(size: 12)).foregroundStyle(Theme.muted)
                }
                Text(verbatim: preview).font(.system(size: 14)).foregroundStyle(Theme.muted).lineLimit(1)
            }
        }
        .padding(10)
        .background(b.id == bots.activeID ? Theme.hover : Color.clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .contentShape(Rectangle())
    }

    static func listTime(_ d: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(d) { return d.formatted(date: .omitted, time: .shortened) }
        if cal.isDateInYesterday(d) { return String(localized: "Yesterday") }
        if d > Date().addingTimeInterval(-7 * 86400) { return d.formatted(.dateTime.weekday(.wide)) }
        return d.formatted(.dateTime.month(.defaultDigits).day())
    }
}

/// One bot's conversation.
struct BotChatView: View {
    @Environment(AuthService.self) private var auth
    @Environment(BotStore.self) private var bots
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router

    let bot: BotProfile
    let onBack: () -> Void

    @State private var draft = ""
    @State private var attachments: [Attachment] = []
    @State private var attachBusy = false
    @State private var attachTrigger: AttachSource?
    @State private var photoPick: PhotosPickerItem?
    @State private var confirmDelete = false

    private var typing: Bool { bots.generatingID == bot.id }

    private let suggestions = ["hey! what's up?", "give me your honest opinion on something",
                               "help me plan my week, keep it chill", "tell me a fun fact about yourself"]

    var body: some View {
        VStack(spacing: 0) {
            head
            if bot.messages.isEmpty { welcome } else { messages }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { composer }
        .confirmationDialog("Delete “\(bot.name)” and the whole conversation?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                bots.delete(bot.id)
                onBack()
            }
        }
        .onChange(of: photoPick) { _, item in
            guard let item else { return }
            photoPick = nil
            Task {
                if let data = try? await item.loadTransferable(type: Data.self), let small = BotStore.avatar(from: data) {
                    bots.setPhoto(small, for: bot.id)
                }
            }
        }
    }

    private var head: some View {
        HStack(spacing: 10) {
            Button(action: onBack) {
                Image(systemName: "chevron.left").font(.system(size: 18, weight: .semibold)).frame(width: 36, height: 40)
            }
            .accessibilityLabel("Back to bot list")
            PhotosPicker(selection: $photoPick, matching: .images) {
                BotAvatar(bot: bot, size: 38)
            }
            .accessibilityLabel("Change photo")
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: bot.name).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                Text(LocalizedStringKey(typing ? "typing…" : "always up for a chat"))
                    .font(.system(size: 12))
                    .foregroundStyle(typing ? Theme.accent : Theme.muted)
            }
            Spacer()
            Menu {
                if bot.photo != nil {
                    Button("Remove photo", systemImage: "person.crop.circle.badge.xmark") { bots.setPhoto(nil, for: bot.id) }
                }
                Button("Delete this bot", systemImage: "trash", role: .destructive) { confirmDelete = true }
            } label: {
                Image(systemName: "ellipsis").font(.system(size: 17)).frame(width: 40, height: 40)
            }
        }
        .foregroundStyle(Theme.text)
        .padding(.horizontal, 10)
        .padding(.bottom, 6)
    }

    private var welcome: some View {
        VStack(spacing: 14) {
            Spacer()
            BotAvatar(bot: bot, size: 72)
            (Text("Hey, I'm ") + Text(verbatim: bot.name).foregroundStyle(Theme.gradient))
                .font(.system(size: 24, weight: .bold))
            Text("Talk to me like you'd text a friend — casual, quick, and when you want something done, I just do it.")
                .font(.system(size: 15))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
            FlowLayout(spacing: 8) {
                ForEach(suggestions, id: \.self) { s in
                    Button { send(s) } label: {
                        Text(LocalizedStringKey(s))
                            .font(.system(size: 14))
                            .padding(.horizontal, 14)
                            .frame(height: 36)
                            .glass(Capsule(), tint: 0.35)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            Spacer()
        }
        .foregroundStyle(Theme.text)
        .frame(maxWidth: .infinity)
    }

    private var messages: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    ForEach(bot.messages) { m in
                        if m.role == .user {
                            MessageView(message: m, isStreaming: false)
                        } else {
                            botMessage(m)
                        }
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: bot.messages.last?.content) { proxy.scrollTo("bottom", anchor: .bottom) }
            .onChange(of: bot.messages.count) { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
        }
    }

    private func botMessage(_ m: ChatMessage) -> some View {
        let streaming = typing && m.id == bot.messages.last?.id
        return HStack(alignment: .top, spacing: 10) {
            BotAvatar(bot: bot, size: 30)
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: bot.name).font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.muted)
                if streaming && m.content.isEmpty {
                    StatusPulse(text: String(localized: "typing"), note: nil)
                }
                if !m.content.isEmpty {
                    MarkdownText(m.content)
                        .font(.system(size: 16))
                        .lineSpacing(5)
                        .foregroundStyle(Theme.text)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                }
                if let e = m.error {
                    ErrorCard(error: e, onUpgrade: { router.upgrade() }, onRetry: nil)
                }
            }
            Spacer(minLength: 40)
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 8) {
            AttachTray(attachments: $attachments, busy: attachBusy)
            TextField("Message \(bot.name)...", text: $draft, axis: .vertical)
                .font(.system(size: 17))
                .lineLimit(1...6)
                .padding(.horizontal, 8)
                .padding(.top, 4)
            HStack(spacing: 8) {
                AttachButton(attachments: $attachments, busy: $attachBusy, trigger: $attachTrigger, disabled: typing) {
                    Image(systemName: "plus").circleButton()
                }
                Text("Bots talk like people — casual, quick, no lectures.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 4)
                SendButton(canSend: !attachBusy && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty),
                           isStreaming: typing, onSend: { send(draft) }, onStop: { bots.stop() })
            }
            .buttonStyle(.plain)
        }
        .foregroundStyle(Theme.text)
        .padding(10)
        .glass(RoundedRectangle(cornerRadius: 30, style: .continuous), tint: 0.7)
        .padding(.horizontal, 8)
        .padding(.bottom, 8)
    }

    private func send(_ raw: String) {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !attachments.isEmpty, !typing, !attachBusy else { return }
        guard account.canUse(space: "bot") else {
            router.upgrade(String(localized: "Lumina Bot is included with Pro and above."))
            return
        }
        let atts = attachments
        attachments = []
        draft = ""
        bots.send(text, attachments: atts, to: bot.id, settings: settings, auth: auth, account: account)
    }
}

/// The bot's photo, or its letter on a coloured blob.
struct BotAvatar: View {
    let bot: BotProfile
    var size: CGFloat = 40

    var body: some View {
        if let data = bot.photo, let ui = UIImage(data: data) {
            Image(uiImage: ui)
                .resizable()
                .scaledToFill()
                .frame(width: size, height: size)
                .clipShape(Circle())
        } else {
            let p = BotStore.palette[max(0, min(BotStore.palette.count - 1, bot.palette))]
            Text(verbatim: String(bot.name.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased())
                .font(.system(size: size * 0.42, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: size, height: size)
                .background(BlobShape(radii: p.radii).fill(Color(hex: p.color)))
        }
    }
}

/// CSS border-radius with separate horizontal / vertical radii, in %.
struct BlobShape: Shape {
    /// TL TR BR BL horizontal, then TL TR BR BL vertical.
    let radii: [CGFloat]

    func path(in rect: CGRect) -> Path {
        let w = rect.width, h = rect.height
        func radius(_ i: Int) -> CGFloat { radii.count > i ? radii[i] : 50 }
        var hx: [CGFloat] = (0..<4).map { (i: Int) -> CGFloat in radius(i) / 100 * w }
        var vy: [CGFloat] = (0..<4).map { (i: Int) -> CGFloat in radius(i + 4) / 100 * h }
        // CSS: scale everything down if adjacent radii overlap.
        // Split up: as one expression Xcode 26's type checker gives up on it.
        let top: CGFloat = w / (hx[0] + hx[1])
        let bottom: CGFloat = w / (hx[3] + hx[2])
        let left: CGFloat = h / (vy[0] + vy[3])
        let right: CGFloat = h / (vy[1] + vy[2])
        let f: CGFloat = min(1, min(min(top, bottom), min(left, right)))
        hx = hx.map { $0 * f }
        vy = vy.map { $0 * f }
        let k: CGFloat = 0.5523
        let x0 = rect.minX, y0 = rect.minY, x1 = rect.maxX, y1 = rect.maxY
        var p = Path()
        p.move(to: CGPoint(x: x0 + hx[0], y: y0))
        p.addLine(to: CGPoint(x: x1 - hx[1], y: y0))
        p.addCurve(to: CGPoint(x: x1, y: y0 + vy[1]),
                   control1: CGPoint(x: x1 - hx[1] + hx[1] * k, y: y0),
                   control2: CGPoint(x: x1, y: y0 + vy[1] - vy[1] * k))
        p.addLine(to: CGPoint(x: x1, y: y1 - vy[2]))
        p.addCurve(to: CGPoint(x: x1 - hx[2], y: y1),
                   control1: CGPoint(x: x1, y: y1 - vy[2] + vy[2] * k),
                   control2: CGPoint(x: x1 - hx[2] + hx[2] * k, y: y1))
        p.addLine(to: CGPoint(x: x0 + hx[3], y: y1))
        p.addCurve(to: CGPoint(x: x0, y: y1 - vy[3]),
                   control1: CGPoint(x: x0 + hx[3] - hx[3] * k, y: y1),
                   control2: CGPoint(x: x0, y: y1 - vy[3] + vy[3] * k))
        p.addLine(to: CGPoint(x: x0, y: y0 + vy[0]))
        p.addCurve(to: CGPoint(x: x0 + hx[0], y: y0),
                   control1: CGPoint(x: x0, y: y0 + vy[0] - vy[0] * k),
                   control2: CGPoint(x: x0 + hx[0] - hx[0] * k, y: y0))
        p.closeSubpath()
        return p
    }
}

/// "Create a new bot": name, who they are, photo, avatar colour.
struct CreateBotSheet: View {
    @Environment(BotStore.self) private var bots
    @Environment(\.dismiss) private var dismiss
    let onCreated: (String) -> Void

    @State private var name = ""
    @State private var persona = ""
    @State private var palette = Int.random(in: 0..<BotStore.palette.count)
    @State private var photo: Data?
    @State private var pick: PhotosPickerItem?

    var body: some View {
        NavigationStack {
            Form {
                Section("Name") {
                    TextField("e.g. Coach Sam, Aunt Mei, Code Buddy", text: $name)
                        .onChange(of: name) { _, v in if v.count > 32 { name = String(v.prefix(32)) } }
                }
                Section("Who are they? How do they talk?") {
                    TextField("e.g. Your chill best friend — sarcastic, loves games, always keeps it real but has your back.",
                              text: $persona, axis: .vertical)
                        .lineLimit(3...6)
                        .onChange(of: persona) { _, v in if v.count > 400 { persona = String(v.prefix(400)) } }
                }
                Section("Photo (optional)") {
                    HStack(spacing: 14) {
                        BotAvatar(bot: preview, size: 56)
                        PhotosPicker(selection: $pick, matching: .images) {
                            Text(LocalizedStringKey(photo == nil ? "Add photo" : "Change photo"))
                        }
                        if photo != nil {
                            Button("Remove", role: .destructive) { photo = nil }
                        }
                    }
                    .buttonStyle(.borderless)
                }
                Section("Avatar") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 5), spacing: 12) {
                        ForEach(0..<BotStore.palette.count, id: \.self) { i in
                            Button { palette = i } label: {
                                BlobShape(radii: BotStore.palette[i].radii)
                                    .fill(Color(hex: BotStore.palette[i].color))
                                    .frame(width: 40, height: 40)
                                    .overlay {
                                        if i == palette {
                                            Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(.white)
                                        }
                                    }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Avatar color \(i + 1)")
                        }
                    }
                    .padding(.vertical, 6)
                }
            }
            .navigationTitle("Create a new bot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create bot") {
                        let id = bots.create(name: name, persona: persona, palette: palette, photo: photo)
                        dismiss()
                        onCreated(id)
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onChange(of: pick) { _, item in
                guard let item else { return }
                pick = nil
                Task {
                    if let data = try? await item.loadTransferable(type: Data.self) { photo = BotStore.avatar(from: data) }
                }
            }
        }
    }

    private var preview: BotProfile {
        BotProfile(id: "preview", name: name.isEmpty ? "B" : name, persona: "", palette: palette, photo: photo,
                   messages: [], createdAt: 0, updatedAt: 0)
    }
}
