import SwiftUI

/// Pick who you talk to, or make your own.
struct CompanionsView: View {
    @Environment(CompanionStore.self) private var companions
    @Environment(BotSettings.self) private var settings
    @Environment(\.dismiss) private var dismiss
    @State private var editing: Companion? = nil
    @State private var creating = false
    @State private var editingGroup: BotGroup? = nil
    @State private var creatingGroup = false

    private let columns = [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)]

    var body: some View {
        NavigationStack {
            ScrollView {
                groupsSection
                    .padding(.horizontal, 16)
                    .padding(.top, 16)
                Text("Companions")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.muted)
                    .textCase(.uppercase)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.top, 20)
                LazyVGrid(columns: columns, spacing: 12) {
                    ForEach(companions.all) { c in
                        card(c)
                    }
                    Button { creating = true } label: {
                        VStack(spacing: 10) {
                            Image(systemName: "plus")
                                .font(.system(size: 26, weight: .medium))
                                .frame(width: 84, height: 84)
                                .background(Circle().strokeBorder(Theme.borderStrong, style: StrokeStyle(lineWidth: 1.5, dash: [5, 5])))
                            Text("New companion").font(.system(size: 15, weight: .semibold))
                            Text("Give them a name and a vibe")
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.muted)
                                .multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity, minHeight: 210)
                        .card()
                    }
                    .buttonStyle(PressableStyle())
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 16)
            }
            .background(AmbientBackground())
            .navigationTitle("Companions")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .sheet(isPresented: $creating) { CompanionEditor(companion: nil).sheetBackground() }
            .sheet(item: $editing) { c in CompanionEditor(companion: c).sheetBackground() }
            .sheet(isPresented: $creatingGroup) { GroupEditor(group: nil).sheetBackground() }
            .sheet(item: $editingGroup) { g in GroupEditor(group: g).sheetBackground() }
            .task {
                // Screenshot mode: open the editor for a new companion or group.
                guard ["companion-edit", "companion-look", "group-edit"].contains(DemoMode.screen) else { return }
                try? await Task.sleep(for: .milliseconds(700))
                if DemoMode.screen == "group-edit" { creatingGroup = true } else { creating = true }
            }
        }
        .tint(Theme.accent)
        .foregroundStyle(Theme.text)
    }

    /// Group chats: tap one to talk to everyone in it.
    private var groupsSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Group chats")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.muted)
                .textCase(.uppercase)
                .padding(.horizontal, 4)
            ForEach(companions.groups) { g in
                let active = g.id == companions.activeGroupID
                Button {
                    companions.activeGroupID = g.id
                    dismiss()
                } label: {
                    HStack(spacing: 12) {
                        GroupFaces(members: companions.members(of: g), size: 34)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: g.name).font(.system(size: 16, weight: .semibold))
                            Text(verbatim: ListFormatter.localizedString(byJoining: companions.members(of: g).map(\.name)))
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.textSecondary)
                                .lineLimit(1)
                        }
                        Spacer()
                        if active { Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.accent) }
                    }
                    .padding(12)
                    .card()
                    .overlay {
                        if active {
                            RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.accent.opacity(0.7), lineWidth: 1.5)
                        }
                    }
                }
                .buttonStyle(PressableStyle())
                .contextMenu {
                    Button { editingGroup = g } label: { Label("Edit", systemImage: "pencil") }
                    Button(role: .destructive) { companions.deleteGroup(g.id) } label: { Label("Delete", systemImage: "trash") }
                }
            }
            Button { creatingGroup = true } label: {
                Label("New group chat", systemImage: "person.3")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .strokeBorder(Theme.borderStrong, style: StrokeStyle(lineWidth: 1.5, dash: [5, 5])))
            }
            .buttonStyle(PressableStyle())
        }
    }

    private func card(_ c: Companion) -> some View {
        let active = c.id == companions.activeID && companions.activeGroupID == nil
        return Button {
            companions.activeID = c.id
            companions.activeGroupID = nil
            Notifier.scheduleCheckIns(settings: settings, companion: c)
        } label: {
            VStack(spacing: 8) {
                AvatarView(companion: c, mood: active ? .happy : .idle, size: 92, animate: active)
                HStack(spacing: 4) {
                    Text(verbatim: c.name).font(.system(size: 16, weight: .semibold))
                    if active { Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.accent) }
                }
                Text(verbatim: c.vibe)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .frame(maxWidth: .infinity)
            }
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: 210, alignment: .top)
            .card()
            .overlay {
                if active {
                    RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.accent.opacity(0.7), lineWidth: 1.5)
                }
            }
        }
        .buttonStyle(PressableStyle())
        .contextMenu {
            if !c.builtIn {
                Button { editing = c } label: { Label("Edit", systemImage: "pencil") }
                Button(role: .destructive) { companions.delete(c.id) } label: { Label("Delete", systemImage: "trash") }
            }
        }
    }
}

/// Name, vibe, face and colour for a companion you make.
struct CompanionEditor: View {
    @Environment(CompanionStore.self) private var companions
    @Environment(\.dismiss) private var dismiss
    let companion: Companion?

    @State private var name = ""
    @State private var vibe = ""
    @State private var color = 0
    @State private var face = 0

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
            Form {
                Group {
                Section {
                    HStack {
                        Spacer()
                        AvatarView(companion: preview, mood: .idle, size: 120)
                        Spacer()
                    }
                    .listRowBackground(Color.clear)
                }
                Section("Name") {
                    TextField("Name", text: $name, prompt: .hint("Name"))
                }
                Section {
                    TextField("Who are they? How do they talk?", text: $vibe, prompt: .hint("Who are they? How do they talk?"), axis: .vertical)
                        .lineLimit(3...8)
                } header: {
                    Text("Vibe")
                } footer: {
                    Text("For example: \"A chill older sister who roasts me a little but always has my back.\"")
                }
                Section("Face") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 5), spacing: 8) {
                        ForEach(FaceStyle.all.indices, id: \.self) { i in
                            Button { face = i } label: {
                                AvatarView(companion: Companion(id: "face-\(i)", name: FaceStyle.all[i].name, vibe: "",
                                                                color: color, face: i),
                                           mood: .idle, size: 56, animate: false)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 2)
                                    .background(RoundedRectangle(cornerRadius: 14)
                                        .strokeBorder(Theme.text, lineWidth: face == i ? 2 : 0))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(Text(verbatim: FaceStyle.all[i].name))
                            .accessibilityAddTraits(face == i ? .isSelected : [])
                        }
                    }
                    .padding(.vertical, 4)
                }
                .id("face")
                Section("Colour") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 7), spacing: 12) {
                        ForEach(Companion.colors.indices, id: \.self) { i in
                            let c = Companion.colors[i]
                            Button { color = i } label: {
                                Circle()
                                    .fill(LinearGradient(colors: [Color(hex: c.a), Color(hex: c.b)],
                                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                                    .frame(width: 34, height: 34)
                                    .overlay(Circle().strokeBorder(Theme.text, lineWidth: color == i ? 2.5 : 0))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(Text("Colour \(i + 1)"))
                            .accessibilityAddTraits(color == i ? .isSelected : [])
                        }
                    }
                    .padding(.vertical, 4)
                }
                }
                .themedRows()
            }
            .scrollContentBackground(.hidden)
            .task {
                // Screenshot mode: show the face and colour pickers.
                guard DemoMode.screen == "companion-look" else { return }
                face = 7
                try? await Task.sleep(for: .milliseconds(500))
                proxy.scrollTo("face", anchor: .top)
            }
            }
            .navigationTitle(companion == nil ? "New companion" : "Edit companion")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save)
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear {
                if let companion {
                    name = companion.name
                    vibe = companion.vibe
                    color = companion.color
                    face = companion.face ?? 0
                }
            }
        }
        .tint(Theme.accent)
    }

    private var preview: Companion {
        Companion(id: companion?.id ?? "preview", name: name.isEmpty ? "?" : name, vibe: vibe, color: color, face: face)
    }

    private func save() {
        let v = vibe.trimmingCharacters(in: .whitespacesAndNewlines)
        let finalVibe = v.isEmpty ? "Friendly, down to earth and easy to talk to." : v
        if var c = companion {
            c.name = name
            c.vibe = finalVibe
            c.color = color
            c.face = face
            companions.update(c)
        } else {
            companions.create(name: name, vibe: finalVibe, color: color, face: face)
        }
        dismiss()
    }
}

/// Name a group chat and pick who's in it (two to four companions).
struct GroupEditor: View {
    @Environment(CompanionStore.self) private var companions
    @Environment(\.dismiss) private var dismiss
    let group: BotGroup?

    @State private var name = ""
    @State private var picked: [String] = []

    var body: some View {
        NavigationStack {
            Form {
                Group {
                Section("Name") {
                    TextField("The crew", text: $name, prompt: .hint("The crew"))
                }
                Section {
                    ForEach(companions.all) { c in
                        let on = picked.contains(c.id)
                        Button {
                            if on { picked.removeAll { $0 == c.id } }
                            else if picked.count < BotGroup.maxMembers { picked.append(c.id) }
                        } label: {
                            HStack(spacing: 12) {
                                AvatarView(companion: c, mood: on ? .happy : .idle, size: 38, animate: false)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(verbatim: c.name).font(.system(size: 16, weight: .medium))
                                    Text(verbatim: c.vibe).font(.system(size: 12)).foregroundStyle(Theme.textSecondary).lineLimit(1)
                                }
                                Spacer()
                                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                                    .font(.system(size: 22))
                                    .foregroundStyle(on ? Theme.accent : Theme.muted)
                            }
                        }
                        .buttonStyle(.plain)
                        .disabled(!on && picked.count >= BotGroup.maxMembers)
                    }
                } header: {
                    Text("Who's in it (\(picked.count) of \(BotGroup.maxMembers))")
                } footer: {
                    Text("Each message you send gets one reply from every companion in the group, in turn, then they wait for you. That's 2 to 4 replies per message, and each one counts toward your daily limit.")
                }
                }
                .themedRows()
            }
            .scrollContentBackground(.hidden)
            .navigationTitle(group == nil ? "New group chat" : "Edit group chat")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(group == nil ? "Create" : "Save", action: save)
                        .disabled(picked.count < 2)
                }
            }
            .onAppear {
                if let group {
                    name = group.name
                    picked = group.members
                } else if DemoMode.isOn {
                    name = "Study buddies"
                    picked = ["sage", "lumi"]
                }
            }
        }
        .tint(Theme.accent)
    }

    private func save() {
        let n = name.trimmingCharacters(in: .whitespaces)
        let finalName = n.isEmpty ? ListFormatter.localizedString(byJoining: picked.compactMap { id in companions.all.first { $0.id == id }?.name }) : n
        if var g = group {
            g.name = finalName
            g.members = picked
            companions.updateGroup(g)
        } else {
            companions.createGroup(name: finalName, members: picked)
        }
        dismiss()
    }
}
