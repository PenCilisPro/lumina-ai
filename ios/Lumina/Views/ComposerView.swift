import SwiftUI
import UIKit

/// The message box: attachments, the text, then + (photos, files and the
/// tools), chips for the tools that are on, the model picker and send / stop.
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
    @State private var showModels = DemoMode.screen == "models"
    @FocusState private var focused: Bool

    private var canSend: Bool {
        !busy && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty)
    }

    var body: some View {
        VStack(spacing: 6) {
            if editing { editBanner }

            VStack(alignment: .leading, spacing: 10) {
                AttachTray(attachments: $attachments, busy: busy)

                TextField("Ask anything", text: $draft, axis: .vertical)
                    .font(.system(size: 17))
                    .foregroundStyle(Theme.text)
                    .tint(Theme.accent)
                    .lineLimit(1...7)
                    .focused($focused)
                    .padding(.horizontal, 8)
                    .padding(.top, 6)

                HStack(spacing: 6) {
                    AttachButton(attachments: $attachments, busy: $busy, trigger: $attachTrigger,
                                 disabled: isStreaming, tools: AnyView(toolsCard), demoOpen: true) {
                        Image(systemName: "plus").circleButton()
                    }

                    // Tools that are on show as chips; tap one to turn it off.
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            if webSearch { chip("Search", icon: "globe") { webSearch = false } }
                            if deepThink { chip("Deep Think", icon: "lightbulb") { deepThink = false } }
                            if let s = Skill.key(settings.skill) {
                                chip(LocalizedStringKey(s.label), icon: "square.stack.3d.up") { settings.skill = "" }
                            }
                        }
                    }
                    .scrollBounceBehavior(.basedOnSize)

                    Button { showModels = true } label: {
                        HStack(spacing: 4) {
                            Text(verbatim: LuminaModel.named(model).shortName)
                                .font(.system(size: 15, weight: .medium))
                                .lineLimit(1)
                            Image(systemName: "chevron.down")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(Theme.muted)
                        }
                        .foregroundStyle(Theme.text)
                        .padding(.horizontal, 6)
                        .frame(height: 40)
                        .contentShape(Rectangle())
                    }
                    .disabled(isStreaming)
                    .accessibilityLabel("Model")

                    SendButton(canSend: canSend, isStreaming: isStreaming, onSend: onSend, onStop: onStop)
                }
                .buttonStyle(.plain)
            }
            .padding(10)
            .glass(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .overlay {
                if focused {
                    RoundedRectangle(cornerRadius: 26, style: .continuous)
                        .strokeBorder(Theme.borderStrong, lineWidth: 1)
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

    /// The + sheet's tools: web search, Deep Think and the skill.
    private var toolsCard: some View {
        VStack(spacing: 0) {
            AttachToolToggle(title: "Search the web", detail: "Up-to-date answers with sources",
                             icon: "globe", isOn: $webSearch)
            Divider().overlay(Theme.edge).padding(.leading, 50)
            AttachToolToggle(title: "Deep Think", detail: "Slower, more thorough reasoning",
                             icon: "lightbulb", isOn: $deepThink)
            Divider().overlay(Theme.edge).padding(.leading, 50)
            Menu {
                Picker("Skill", selection: Binding(get: { settings.skill }, set: { settings.skill = $0 })) {
                    Text("No skill").tag("")
                    ForEach(Skill.all) { s in
                        Text(verbatim: s.label).tag(s.key)
                    }
                }
                .pickerStyle(.inline)
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "square.stack.3d.up")
                        .font(.system(size: 17))
                        .foregroundStyle(settings.skill.isEmpty ? Theme.textSecondary : Theme.accent)
                        .frame(width: 24)
                    Text("Skill").font(.system(size: 16)).foregroundStyle(Theme.text)
                    Spacer()
                    Text(verbatim: Skill.key(settings.skill)?.label ?? String(localized: "No skill"))
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.muted)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 52)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("Skill")
            .accessibilityValue(Skill.key(settings.skill)?.label ?? String(localized: "No skill"))
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    /// An active tool in the message box, with ✕ to turn it off.
    private func chip(_ title: LocalizedStringKey, icon: String, off: @escaping () -> Void) -> some View {
        Button(action: off) {
            HStack(spacing: 5) {
                Image(systemName: icon).font(.system(size: 13))
                Text(title).font(.system(size: 14, weight: .medium)).lineLimit(1)
                Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).opacity(0.7)
            }
            .foregroundStyle(Theme.accent)
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(Capsule().fill(Theme.accent.opacity(0.12)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityHint("Turns it off")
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

