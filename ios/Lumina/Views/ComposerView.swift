import SwiftUI
import UIKit

/// The website's glass message box: attachments, the text, then
/// + (photos and files), 🌐 web search, 💡 Deep Think, ☰ Skill, the model
/// picker and send / stop.
struct ComposerView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router

    @Binding var draft: String
    @Binding var attachments: [Attachment]
    @Binding var attachTrigger: AttachSource?
    @Binding var webSearch: Bool
    @Binding var deepThink: Bool
    /// The model of the open chat (name).
    let model: String
    let onModel: (String) -> Void
    let context: ContextEstimate?
    let isStreaming: Bool
    let editing: Bool
    let onCancelEdit: () -> Void
    let onSend: () -> Void
    let onStop: () -> Void

    @State private var busy = false
    @State private var showModels = false
    @FocusState private var focused: Bool

    private var canSend: Bool {
        !busy && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty)
    }

    var body: some View {
        VStack(spacing: 6) {
            if editing { editBanner }

            VStack(alignment: .leading, spacing: 8) {
                AttachTray(attachments: $attachments, busy: busy)
                toolChips

                HStack(alignment: .bottom, spacing: 4) {
                    AttachButton(attachments: $attachments, busy: $busy, trigger: $attachTrigger,
                                 disabled: isStreaming) {
                        Image(systemName: "plus")
                            .font(.system(size: 20, weight: .regular))
                            .foregroundStyle(Theme.text)
                            .frame(width: 40, height: 40)
                            .contentShape(Rectangle())
                    }

                    toolsMenu

                    TextField("Ask anything", text: $draft, axis: .vertical)
                        .font(.system(size: 17))
                        .foregroundStyle(Theme.text)
                        .tint(Theme.accent)
                        .lineLimit(1...7)
                        .focused($focused)
                        .padding(.vertical, 9)
                        .padding(.horizontal, 2)

                    SendButton(canSend: canSend, isStreaming: isStreaming, onSend: onSend, onStop: onStop)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 6)
            .glass(RoundedRectangle(cornerRadius: 26, style: .continuous), tint: 0.70)
            .overlay {
                if focused {
                    RoundedRectangle(cornerRadius: 26, style: .continuous)
                        .strokeBorder(Theme.accent.opacity(0.45), lineWidth: 1)
                }
            }

            Text("Lumina can make mistakes. Check important info.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .padding(.horizontal, 8)
        .padding(.bottom, 4)
        .frame(maxWidth: 780)
        .animation(.easeOut(duration: 0.15), value: focused)
        .animation(.easeOut(duration: 0.15), value: editing)
        .sensoryFeedback(.selection, trigger: webSearch)
        .sensoryFeedback(.selection, trigger: deepThink)
        .sheet(isPresented: $showModels) {
            ModelPickerView(current: model, onPick: onModel, context: context)
                .environment(settings)
                .environment(account)
                .environment(router)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .onChange(of: editing) { _, on in if on { focused = true } }
    }

    private var editBanner: some View {
        HStack(spacing: 10) {
            Image(systemName: "pencil")
                .foregroundStyle(Theme.accent)
            Text("Editing an earlier message — sending will replace the conversation from this point.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            Button("Cancel", action: onCancelEdit)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.text)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .card(radius: 16)
    }

    /// The tools menu next to +: Search, Deep Think, Skill and the model.
    /// Anything switched on shows as a chip above the text (toolChips).
    private var toolsMenu: some View {
        Menu {
            Toggle(isOn: $webSearch) { Label("Search the web", systemImage: "globe") }
            Toggle(isOn: $deepThink) { Label("Deep Think", systemImage: "lightbulb") }
            Picker("Skill", selection: Binding(get: { settings.skill }, set: { settings.skill = $0 })) {
                Text("No skill").tag("")
                ForEach(Skill.all) { s in
                    Text(verbatim: s.label).tag(s.key)
                }
            }
            .pickerStyle(.inline)
            .disabled(isStreaming)
            Divider()
            Button { showModels = true } label: {
                Label {
                    Text(verbatim: String(localized: "Model") + " · " + LuminaModel.named(model).shortName)
                } icon: {
                    Image(systemName: "sparkles")
                }
            }
            .disabled(isStreaming)
        } label: {
            Image(systemName: "slider.horizontal.3")
                .font(.system(size: 18, weight: .regular))
                .foregroundStyle(Theme.text)
                .frame(width: 40, height: 40)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Tools")
    }

    /// What is switched on, as removable chips.
    @ViewBuilder private var toolChips: some View {
        if webSearch || deepThink || !settings.skill.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    if webSearch { toolChip("Search the web", icon: "globe") { webSearch = false } }
                    if deepThink { toolChip("Deep Think", icon: "lightbulb") { deepThink = false } }
                    if let skill = Skill.key(settings.skill) {
                        Button { settings.skill = "" } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "square.stack.3d.up")
                                Text(verbatim: skill.label)
                                Image(systemName: "xmark").font(.system(size: 10, weight: .bold))
                            }
                            .pill(active: true)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Skill")
                        .accessibilityValue(skill.label)
                    }
                }
                .padding(.horizontal, 8)
            }
        }
    }

    private func toolChip(_ title: LocalizedStringKey, icon: String, remove: @escaping () -> Void) -> some View {
        Button(action: remove) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                Text(title)
                Image(systemName: "xmark").font(.system(size: 10, weight: .bold))
            }
            .pill(active: true)
        }
        .buttonStyle(.plain)
    }
}

/// ↑ send / ■ stop, the website's round button.
struct SendButton: View {
    let canSend: Bool
    let isStreaming: Bool
    let onSend: () -> Void
    let onStop: () -> Void

    var body: some View {
        Group {
            if isStreaming {
                Button(action: onStop) {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.onText)
                        .frame(width: 40, height: 40)
                        .background(Circle().fill(Theme.text))
                }
                .accessibilityLabel("Stop generating")
            } else {
                Button(action: onSend) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(canSend ? Theme.onText : Theme.muted)
                        .frame(width: 40, height: 40)
                        .background(Circle().fill(canSend ? Theme.text : Theme.elevated))
                        .overlay(Circle().strokeBorder(canSend ? Color.clear : Theme.edge, lineWidth: 1))
                }
                .disabled(!canSend)
                .accessibilityLabel("Send message")
            }
        }
        .buttonStyle(.plain)
        .animation(.easeOut(duration: 0.15), value: canSend)
    }
}

/// The model picker (js/picker.js): models with what they're for and how
/// much of the daily limit they use, "More models", locks with the plan
/// that unlocks them, thinking effort, and the context window.
struct ModelPickerView: View {
    @Environment(AppSettings.self) private var settings
    @Environment(AccountState.self) private var account
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss

    let current: String
    let onPick: (String) -> Void
    /// The open chat's context estimate.
    let context: ContextEstimate?

    @State private var showMore = false

    var body: some View {
        let models = settings.pickerModels(current: current)
        NavigationStack {
            List {
                Section {
                    ForEach(models.filter { !$0.more }) { row($0) }
                    DisclosureGroup("More models", isExpanded: $showMore) {
                        ForEach(models.filter { $0.more }) { row($0) }
                    }
                    .tint(Theme.text)
                } header: {
                    Text("Model")
                }

                Section {
                    EffortSlider(effort: Binding(get: { settings.effort }, set: { settings.effort = $0 }))
                } header: {
                    Text("Thinking")
                }

                if let context {
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("≈\(context.percentText) of \(ContextEstimate.fmt(context.window)) tokens")
                            ProgressView(value: min(1, context.percent / 100))
                                .tint(Theme.accent)
                        }
                    } header: {
                        Text("Context window")
                    }
                }
            }
            .navigationTitle("Model")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } }
            }
            .onAppear { showMore = LuminaModel.named(current).more }
        }
    }

    private func row(_ m: LuminaModel) -> some View {
        let locked = !account.canUse(model: m.id)
        return Button {
            if locked {
                dismiss()
                router.upgrade(String(localized: "\(m.name) is included with \(Plans.cheapest(forModel: m.id).label) and above."))
            } else {
                onPick(m.name)
                dismiss()
            }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(verbatim: m.name).font(.system(size: 16, weight: .medium))
                        if locked {
                            Text(verbatim: Plans.cheapest(forModel: m.id).label)
                                .font(.system(size: 11, weight: .bold))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(Capsule().fill(Theme.accent.opacity(0.18)))
                                .foregroundStyle(Theme.accent)
                        }
                    }
                    Text(LocalizedStringKey(m.summary))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    Text("\(m.cost)× usage")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                }
                Spacer()
                if m.name == LuminaModel.named(current).name {
                    Image(systemName: "checkmark").foregroundStyle(Theme.accent)
                } else if locked {
                    Image(systemName: "lock").foregroundStyle(.secondary)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

