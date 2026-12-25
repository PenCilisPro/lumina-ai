import Contacts
import Foundation

/// Contacts, Messages and Maps, for the companion's `[[contact: …]]`,
/// `[[text: …]]` and `[[directions: …]]` (ActionParser, DeviceProposal).
///
/// Contacts are read on the phone, after a tap, and shown in the card
/// (Views/PhoneCards.swift). Nothing found here is saved in the chat or sent
/// to Lumina's server: the companion only learns that you tapped.
enum PhoneBook {
    struct Person: Identifiable, Equatable {
        struct Line: Equatable { var label: String; var value: String; var mobile = false }
        var id: String
        var name: String
        var nickname = ""
        var company = ""
        var phones: [Line] = []
        var emails: [Line] = []
    }

    /// `sure`: the name fits word for word, not just the start or a part of it.
    struct Found: Equatable { var people: [Person]; var sure: Bool }

    /// Who a text goes to: one number, someone you choose on the card, or
    /// nobody yet, so you pick them in Messages (and why).
    enum Recipient: Equatable { case ready(String), choose([Person]), blank(String) }

    /// Screenshot mode reads sample people instead, except on phone-live-…
    nonisolated(unsafe) static var real = !DemoMode.isOn || DemoMode.screen.hasPrefix("phone-live")

    static var deniedText: String {
        String(localized: "Lumina Bot can't look in your contacts. You can allow it in the iPhone's Settings app.")
    }

    // MARK: - Contacts

    static var access: DeviceStore.Access {
        guard real else { return .allowed }
        let now = CNContactStore.authorizationStatus(for: .contacts)
        if #available(iOS 18.0, *), now == .limited { return .limited }
        switch now {
        case .authorized: return .allowed
        case .notDetermined: return .unknown
        default: return .denied
        }
    }

    /// iOS asks once; after that the answer is changed in Settings.
    static func ask() async -> DeviceStore.Access {
        if access == .unknown {
            let store = CNContactStore()
            _ = try? await store.requestAccess(for: .contacts)
        }
        return access
    }

    /// Everyone the name could mean, best first. nil when Contacts can't be read.
    static func find(_ name: String) async -> Found? {
        guard real else { return search(name, in: DemoMode.people) }
        return await Task.detached(priority: .userInitiated) {
            guard let all = try? everyone() else { return nil }
            return search(name, in: all)
        }.value
    }

    private static func everyone() throws -> [Person] {
        let request = CNContactFetchRequest(keysToFetch: [
            CNContactFormatter.descriptorForRequiredKeys(for: .fullName),
            CNContactNicknameKey as CNKeyDescriptor, CNContactOrganizationNameKey as CNKeyDescriptor,
            CNContactPhoneNumbersKey as CNKeyDescriptor, CNContactEmailAddressesKey as CNKeyDescriptor
        ])
        var out: [Person] = []
        try CNContactStore().enumerateContacts(with: request) { c, _ in
            let name = CNContactFormatter.string(from: c, style: .fullName)
                ?? [c.nickname, c.organizationName].first { !$0.isEmpty } ?? ""
            out.append(Person(
                id: c.identifier, name: name, nickname: c.nickname, company: c.organizationName,
                phones: c.phoneNumbers.map { n in
                    .init(label: n.label.map { CNLabeledValue<NSString>.localizedString(forLabel: $0) } ?? "",
                          value: n.value.stringValue,
                          mobile: [CNLabelPhoneNumberMobile, CNLabelPhoneNumberiPhone].contains(n.label ?? ""))
                },
                emails: c.emailAddresses.map { e in
                    .init(label: e.label.map { CNLabeledValue<NSString>.localizedString(forLabel: $0) } ?? "", value: e.value as String)
                }))
        }
        return out
    }

    static func search(_ name: String, in all: [Person]) -> Found {
        let ranked = all.compactMap { p in rank(name, p).map { (rank: $0, person: p) } }
        let sure = ranked.contains { $0.rank <= 1 }
        let people = ranked.filter { !sure || $0.rank <= 1 }
            .sorted { ($0.rank, $0.person.name) < ($1.rank, $1.person.name) }
            .map(\.person)
        return Found(people: people, sure: sure)
    }

    /// 0: the whole name, 1: whole words of it, 2: the start of words,
    /// 3: a part of it (Thai names run together, and "ใหม่" may be saved as "พี่ใหม่").
    private static func rank(_ query: String, _ p: Person) -> Int? {
        let q = fold(query)
        guard !q.isEmpty else { return nil }
        let names = [p.name, p.nickname, p.company].map(fold).filter { !$0.isEmpty }
        if names.contains(q) { return 0 }
        let asked = q.split(separator: " ")
        let has = names.flatMap { $0.split(separator: " ") }
        if asked.allSatisfy({ has.contains($0) }) { return 1 }
        if asked.allSatisfy({ w in has.contains { $0.hasPrefix(w) } }) { return 2 }
        return q.count >= 2 && names.contains { $0.contains(q) } ? 3 : nil
    }

    /// Case and Latin accents don't matter. Thai vowels and tone marks do:
    /// they're marks too, and dropping them would mix up different names.
    private static func fold(_ s: String) -> String {
        let latin = s.unicodeScalars.allSatisfy { $0.value < 0x0E00 }
        return s.folding(options: latin ? [.caseInsensitive, .diacriticInsensitive, .widthInsensitive] : [.caseInsensitive, .widthInsensitive], locale: nil)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    // MARK: - Messages

    static func recipient(_ who: String) async -> Recipient {
        if let address = address(who) { return .ready(address) }
        guard [.allowed, .limited].contains(await ask()) else {
            return .blank(String(localized: "Lumina Bot can't look in your contacts, so you pick who it goes to in Messages."))
        }
        let found = await find(who)
        let people = (found?.people ?? []).filter { !$0.phones.isEmpty }
        if people.isEmpty {
            return .blank(String(localized: "No number for “\(who)” in your contacts, so you pick who it goes to in Messages."))
        }
        // One person whose name fits, with one number or one mobile. Anything
        // less certain is yours to choose.
        if found?.sure == true, people.count == 1 {
            let phones = people[0].phones, mobiles = phones.filter(\.mobile)
            if phones.count == 1 { return .ready(phones[0].value) }
            if mobiles.count == 1 { return .ready(mobiles[0].value) }
        }
        return .choose(people)
    }

    /// A number or an email you gave, rather than a name.
    static func address(_ who: String) -> String? {
        let s = who.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.contains("@"), !s.contains(where: \.isWhitespace) { return s }
        guard s.allSatisfy({ ("0"..."9").contains($0) || "+-(). ".contains($0) }) else { return nil }
        let digits = s.filter { ("0"..."9").contains($0) }
        return digits.count >= 3 ? (s.hasPrefix("+") ? "+" : "") + digits : nil
    }

    // MARK: - Maps

    /// Apple's map link, which opens the Maps app. Maps fills in where you
    /// are itself, so Lumina Bot never asks for your location.
    static func directions(to place: String, by mode: String?) -> URL? {
        guard var link = URLComponents(string: "https://maps.apple.com/") else { return nil }
        link.queryItems = [URLQueryItem(name: "daddr", value: place)]
            + (["drive": "d", "walk": "w", "transit": "r"][mode ?? ""].map { [URLQueryItem(name: "dirflg", value: $0)] } ?? [])
        // A plus would be read as a space.
        let query = link.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        link.percentEncodedQuery = query
        return link.url
    }
}
