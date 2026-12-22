import SwiftUI

/// The languages Automatic listens for, picked from every language the
/// phone can both recognise and speak. At most three: each one is its own
/// recognizer running at the same time, and more than that isn't reliable.
/// Opened from the language menu on a call.
struct CallLanguagesView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var picked: [String]
    @State private var query = ""
    let onDone: ([String]) -> Void

    init(selected: [String], onDone: @escaping ([String]) -> Void) {
        _picked = State(initialValue: Array(selected.prefix(SpeechLanguages.maxAtOnce)))
        self.onDone = onDone
    }

    private var all: [SpeechLanguages.Language] {
        let list = SpeechLanguages.available()
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return list }
        return list.filter { $0.name.localizedCaseInsensitiveContains(q) || $0.id.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        NavigationStack {
            List {
                Group {
                    Section {
                        ForEach(picked, id: \.self) { id in
                            row(id: id, name: SpeechLanguages.name(id), on: true)
                        }
                    } header: {
                        Text("Listening for")
                    } footer: {
                        Text("Calls and the mic listen for up to \(SpeechLanguages.maxAtOnce) languages at once and follow whichever you speak, even mixed with English words. Two is the most accurate.")
                    }
                    Section("All languages") {
                        ForEach(all.filter { !picked.contains($0.id) }) { l in
                            row(id: l.id, name: l.name, on: false)
                        }
                    }
                }
                .themedRows()
            }
            .themedList()
            .searchable(text: $query, prompt: Text("Search languages"))
            .navigationTitle(Text("Languages"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") {
                        onDone(picked)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .disabled(picked.isEmpty)
                }
            }
            .animation(.smooth(duration: 0.25), value: picked)
        }
    }

    private func row(id: String, name: String, on: Bool) -> some View {
        let full = !on && picked.count >= SpeechLanguages.maxAtOnce
        return Button {
            if on { picked.removeAll { $0 == id } } else if !full { picked.append(id) }
            Feedback.tap()
        } label: {
            HStack {
                Text(verbatim: name).foregroundStyle(full ? Theme.muted : Theme.text)
                Spacer()
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(on ? Theme.accent : Theme.muted)
            }
        }
        .disabled(full)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
