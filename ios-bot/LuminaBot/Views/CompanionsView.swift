import SwiftUI

/// Pick who you talk to, or make your own.
struct CompanionsView: View {
    @Environment(CompanionStore.self) private var companions
    @Environment(BotSettings.self) private var settings
    @Environment(\.dismiss) private var dismiss
    @State private var editing: Companion? = nil
    @State private var creating = false

    private let columns = [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)]

    var body: some View {
        NavigationStack {
            ScrollView {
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
                .padding(16)
            }
            .background(AmbientBackground())
            .navigationTitle("Companions")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .sheet(isPresented: $creating) { CompanionEditor(companion: nil).sheetBackground() }
            .sheet(item: $editing) { c in CompanionEditor(companion: c).sheetBackground() }
            .task {
                // Screenshot mode: open the editor for a new companion.
                guard DemoMode.screen == "companion-edit" else { return }
                try? await Task.sleep(for: .milliseconds(700))
                creating = true
            }
        }
        .tint(Theme.accent)
        .foregroundStyle(Theme.text)
    }

    private func card(_ c: Companion) -> some View {
        let active = c.id == companions.activeID
        return Button {
            companions.activeID = c.id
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

/// Name, vibe and colour for a companion you make.
struct CompanionEditor: View {
    @Environment(CompanionStore.self) private var companions
    @Environment(\.dismiss) private var dismiss
    let companion: Companion?

    @State private var name = ""
    @State private var vibe = ""
    @State private var color = 0

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        Spacer()
                        AvatarView(companion: preview, mood: .happy, size: 120)
                        Spacer()
                    }
                    .listRowBackground(Color.clear)
                }
                Section("Name") {
                    TextField("Name", text: $name)
                }
                Section {
                    TextField("Who are they? How do they talk?", text: $vibe, axis: .vertical)
                        .lineLimit(3...8)
                } header: {
                    Text("Vibe")
                } footer: {
                    Text("For example: \"A chill older sister who roasts me a little but always has my back.\"")
                }
                Section("Colour") {
                    HStack(spacing: 12) {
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
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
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
                }
            }
        }
        .tint(Theme.accent)
    }

    private var preview: Companion {
        Companion(id: companion?.id ?? "preview", name: name.isEmpty ? "?" : name, vibe: vibe, color: color)
    }

    private func save() {
        let v = vibe.trimmingCharacters(in: .whitespacesAndNewlines)
        let finalVibe = v.isEmpty ? "Friendly, down to earth and easy to talk to." : v
        if var c = companion {
            c.name = name
            c.vibe = finalVibe
            c.color = color
            companions.update(c)
        } else {
            companions.create(name: name, vibe: finalVibe, color: color)
        }
        dismiss()
    }
}
