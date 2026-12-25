import ContactsUI
import MessageUI
import SwiftUI

/// The parts of a ProposalCard that use Contacts and Messages
/// (Core/PhoneBook.swift).

/// Who a name found, under a contact card. Looked up each time it's shown and
/// kept nowhere, so it's never in the chat's history or out of date.
struct ContactMatches: View {
    let name: String
    @Environment(\.scenePhase) private var phase
    @State private var found: PhoneBook.Found?
    @State private var problem: String?
    @State private var limited = false
    @State private var open: PhoneBook.Person?
    @State private var picking = false
    private static let most = 5

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let problem {
                Text(verbatim: problem).font(.system(size: 14)).foregroundStyle(Theme.textSecondary).fixedSize(horizontal: false, vertical: true)
            } else if let found {
                if found.people.isEmpty {
                    Text("No one called “\(name)” in your contacts.")
                        .font(.system(size: 14)).foregroundStyle(Theme.textSecondary).fixedSize(horizontal: false, vertical: true)
                }
                ForEach(found.people.prefix(Self.most)) { p in
                    Button { open = p } label: { PersonRow(person: p) }.buttonStyle(PressableStyle())
                }
                if found.people.count > Self.most {
                    Text("And \(found.people.count - Self.most) more in the Contacts app")
                        .font(.system(size: 13)).foregroundStyle(Theme.muted)
                }
            } else {
                ProgressView().frame(height: 42)
            }
            if limited {
                Text("Lumina Bot only sees the contacts you picked.")
                    .font(.system(size: 13)).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                Button("Pick more") { picking = true }.buttonStyle(GhostButtonStyle())
            }
        }
        // Again when you come back: you may have changed a contact or the access.
        .task(id: phase) { if phase == .active { await look() } }
        .sheet(item: $open) { ContactCard(id: $0.id).ignoresSafeArea() }
        .modifier(MoreContacts(isPresented: $picking) { Task { await look() } })
    }

    private func look() async {
        let access = PhoneBook.access
        limited = access == .limited
        guard access == .allowed || limited else { problem = PhoneBook.deniedText; return }
        let now = await PhoneBook.find(name)
        problem = now == nil ? String(localized: "Couldn't read your contacts.") : nil
        found = now
        // Screenshot mode: the card opened, as a tap would.
        if DemoMode.screen == "phone-live-card", open == nil { open = now?.people.first }
    }
}

/// A name with its numbers, or its email addresses when it has none.
private struct PersonRow: View {
    let person: PhoneBook.Person

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: person.name + (person.nickname.isEmpty || person.nickname == person.name ? "" : " (\(person.nickname))"))
                    .font(.system(size: 15, weight: .semibold))
                let lines = person.phones.isEmpty ? person.emails : person.phones
                ForEach(Array(lines.prefix(3).enumerated()), id: \.offset) { _, l in
                    Text(verbatim: l.label.isEmpty ? l.value : l.label + " · " + l.value)
                        .font(.system(size: 14).monospacedDigit())
                        .foregroundStyle(Theme.textSecondary)
                }
                if lines.isEmpty {
                    Text("No number or email").font(.system(size: 14)).foregroundStyle(Theme.muted)
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.muted)
        }
        .foregroundStyle(Theme.text)
        .multilineTextAlignment(.leading)
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.accent.opacity(0.08)))
        .contentShape(RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }
}

/// iOS's own contact card, where you can call, text or copy.
private struct ContactCard: UIViewControllerRepresentable {
    let id: String
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UINavigationController {
        let store = CNContactStore()
        let contact = try? store.unifiedContact(withIdentifier: id, keysToFetch: [CNContactViewController.descriptorForRequiredKeys()])
        let card = CNContactViewController(for: contact ?? CNContact())
        card.contactStore = store
        card.allowsEditing = false
        card.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { _ in dismiss() })
        return UINavigationController(rootViewController: card)
    }

    func updateUIViewController(_ vc: UINavigationController, context: Context) {}
}

/// iOS's list for letting the app see more people, when you allowed only some.
private struct MoreContacts: ViewModifier {
    @Binding var isPresented: Bool
    let done: () -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.contactAccessPicker(isPresented: $isPresented) { _ in done() }
        } else {
            content
        }
    }
}

/// The buttons under a text the companion wrote. It works out who it's for,
/// then opens iOS's own Messages sheet: only you can press Send there.
struct TextStart: View {
    let proposal: DeviceProposal
    let onAnswer: (Bool) -> Void

    private struct Draft: Identifiable { let id = UUID(); var to: String? }
    @State private var draft: Draft?
    @State private var choices: [PhoneBook.Person] = []
    @State private var note: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !choices.isEmpty {
                Text("Who is it for?").font(.system(size: 14, weight: .medium))
                ForEach(choices.prefix(6)) { p in
                    Button { open(p.phones.first?.value) } label: { PersonRow(person: p) }.buttonStyle(PressableStyle())
                }
            }
            if let note { Text(verbatim: note).font(.system(size: 13)).foregroundStyle(Theme.textSecondary).fixedSize(horizontal: false, vertical: true) }
            HStack(spacing: 8) {
                if choices.isEmpty {
                    Button(proposal.action) { Task { await start() } }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(busy)
                } else {
                    Button(String(localized: "Someone else")) { open(nil) }
                        .buttonStyle(GhostButtonStyle())
                }
                Button(String(localized: "Not now")) { onAnswer(false) }
                    .buttonStyle(GhostButtonStyle())
            }
        }
        .sheet(item: $draft) { d in
            MessageSheet(to: d.to, words: proposal.input ?? "") { result in
                draft = nil
                if result == .sent { onAnswer(true) }
                if result == .failed { note = String(localized: "That text didn't send.") }
            }
            .ignoresSafeArea()
        }
        .task {
            // Screenshot mode: as a tap on the button would.
            guard DemoMode.screen.hasPrefix("phone-text-choose") || DemoMode.screen.hasPrefix("phone-live-text") else { return }
            try? await Task.sleep(for: .seconds(1))
            await start()
        }
    }

    private func start() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        note = nil
        switch await PhoneBook.recipient(proposal.title) {
        case let .ready(number): open(number)
        case let .choose(people):
            // One row for each number.
            let rows = people.flatMap { p in
                p.phones.map { PhoneBook.Person(id: p.id + $0.value, name: p.name, nickname: p.nickname, phones: [$0]) }
            }
            withAnimation(.easeOut(duration: 0.2)) { choices = rows }
        case let .blank(why):
            open(nil)
            // Under the sheet, for when you come back without sending.
            if draft != nil { note = why }
        }
    }

    private func open(_ number: String?) {
        guard MFMessageComposeViewController.canSendText() else {
            note = String(localized: "This iPhone can't send texts.")
            return
        }
        draft = Draft(to: number)
    }
}

private struct MessageSheet: UIViewControllerRepresentable {
    let to: String?
    let words: String
    let done: (MessageComposeResult) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(done) }

    func makeUIViewController(context: Context) -> MFMessageComposeViewController {
        let vc = MFMessageComposeViewController()
        vc.recipients = to.map { [$0] }
        vc.body = words
        vc.messageComposeDelegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: MFMessageComposeViewController, context: Context) {}

    final class Coordinator: NSObject, MFMessageComposeViewControllerDelegate {
        let done: (MessageComposeResult) -> Void
        init(_ done: @escaping (MessageComposeResult) -> Void) { self.done = done }
        func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) {
            done(result)
        }
    }
}
