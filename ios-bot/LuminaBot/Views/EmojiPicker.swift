import SwiftUI
import UIKit

/// Every emoji you can react with, in the usual keyboard groups.
enum EmojiCatalog {
    struct Group: Identifiable {
        let id: String
        let name: LocalizedStringKey
        let icon: String
        let emojis: [String]
    }

    static let groups: [Group] = [
        Group(id: "smileys", name: "Smileys", icon: "face.smiling", emojis: split("""
        😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 🫠 😉 😊 😇 🥰 😍 🤩 😘 😗 ☺️ 😚 😙 🥲 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🫢 🫣 🤫 🤔 🫡 🤐 🤨 😐 😑 😶 🫥 😏 😒 🙄 😬 😮‍💨 🤥 🫨 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 😵‍💫 🤯 🤠 🥳 🥸 😎 🤓 🧐 😕 🫤 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 🥹 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 ☠️ 💩 🤡 👹 👺 👻 👽 👾 🤖 😺 😸 😹 😻 😼 😽 🙀 😿 😾 🙈 🙉 🙊
        """)),
        Group(id: "hearts", name: "Hearts", icon: "heart", emojis: split("""
        ❤️ 🩷 🧡 💛 💚 💙 🩵 💜 🤎 🖤 🩶 🤍 💔 ❤️‍🔥 ❤️‍🩹 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 💌 💋 💯 💢 💥 💫 💦 💨 🕳️ 💬 💭 💤
        """)),
        Group(id: "people", name: "People", icon: "hand.raised", emojis: split("""
        👋 🤚 🖐️ ✋ 🖖 🫱 🫲 🫳 🫴 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 🖕 👇 ☝️ 🫵 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 🫶 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦾 🦵 🦶 👂 👃 🧠 🫀 👀 👁️ 👅 👄 🫦 👶 🧒 👦 👧 🧑 👱 👨 🧔 👩 🧓 👴 👵 🙍 🙎 🙅 🙆 💁 🙋 🧏 🙇 🤦 🤷 👮 🕵️ 💂 🥷 👷 🫅 🤴 👸 👳 👲 🧕 🤵 👰 🤰 🫄 🤱 👼 🎅 🤶 🦸 🦹 🧙 🧚 🧛 🧜 🧝 🧞 🧟 💆 💇 🚶 🧍 🧎 🏃 💃 🕺 👯 🧖 🧗 🤺 🏇 ⛷️ 🏂 🏌️ 🏄 🚣 🏊 ⛹️ 🏋️ 🚴 🚵 🤸 🤼 🤽 🤾 🤹 🧘 🛀 🛌 👭 👫 👬 💏 💑 👪 🗣️ 👤 👥 🫂
        """)),
        Group(id: "animals", name: "Animals", icon: "pawprint", emojis: split("""
        🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐻‍❄️ 🐨 🐯 🦁 🐮 🐷 🐽 🐸 🐵 🐔 🐧 🐦 🐤 🐣 🐥 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🫎 🐝 🪱 🐛 🦋 🐌 🐞 🐜 🪰 🪲 🪳 🦟 🦗 🕷️ 🦂 🐢 🐍 🦎 🦖 🦕 🐙 🦑 🦐 🦞 🦀 🪼 🐡 🐠 🐟 🐬 🐳 🐋 🦈 🦭 🐊 🐅 🐆 🦓 🦍 🦧 🦣 🐘 🦛 🦏 🐪 🐫 🦒 🦘 🦬 🐃 🐂 🐄 🐎 🐖 🐏 🐑 🦙 🐐 🦌 🐕 🐩 🦮 🐈 🐈‍⬛ 🪶 🐓 🦃 🦤 🦚 🦜 🦢 🪿 🦩 🕊️ 🐇 🦝 🦨 🦡 🦫 🦦 🦥 🐁 🐀 🐿️ 🦔 🌵 🎄 🌲 🌳 🌴 🪵 🌱 🌿 ☘️ 🍀 🎍 🪴 🎋 🍃 🍂 🍁 🍄 🐚 🪸 🪨 🌾 💐 🌷 🌹 🥀 🪷 🌺 🌸 🌼 🌻 🌞 🌝 🌛 🌜 🌚 🌕 🌙 🌎 🪐 💫 ⭐️ 🌟 ✨ ⚡️ ☄️ 🔥 🌪️ 🌈 ☀️ 🌤️ ⛅️ 🌧️ ⛈️ 🌩️ 🌨️ ❄️ ☃️ ⛄️ 🌬️ 💧 🌊 🌫️
        """)),
        Group(id: "food", name: "Food", icon: "fork.knife", emojis: split("""
        🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🫛 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🫒 🧄 🧅 🥔 🍠 🫚 🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🧈 🥞 🧇 🥓 🥩 🍗 🍖 🌭 🍔 🍟 🍕 🫓 🥪 🥙 🧆 🌮 🌯 🫔 🥗 🥘 🫕 🥫 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🦪 🍤 🍙 🍚 🍘 🍥 🥠 🥮 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯 🥛 🍼 🫖 ☕️ 🍵 🧃 🥤 🧋 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🧉 🍾 🧊 🥄 🍴 🍽️ 🥢 🧂
        """)),
        Group(id: "activities", name: "Activities", icon: "soccerball", emojis: split("""
        ⚽️ 🏀 🏈 ⚾️ 🥎 🎾 🏐 🏉 🥏 🎱 🪀 🏓 🏸 🏒 🏑 🥍 🏏 🪃 🥅 ⛳️ 🪁 🏹 🎣 🤿 🥊 🥋 🎽 🛹 🛼 🛷 ⛸️ 🥌 🎿 🏆 🥇 🥈 🥉 🏅 🎖️ 🏵️ 🎗️ 🎫 🎟️ 🎪 🎭 🩰 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🪘 🎷 🎺 🪗 🎸 🪕 🎻 🪈 🎲 ♟️ 🎯 🎳 🎮 🎰 🧩 🎉 🎊 🎈 🎁 🎀 🪅 🪩
        """)),
        Group(id: "travel", name: "Travel", icon: "car", emojis: split("""
        🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🛵 🏍️ 🛺 🚲 🛴 🚨 🚔 🚍 🚘 🚖 🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉 ✈️ 🛫 🛬 🛩️ 💺 🛰️ 🚀 🛸 🚁 🛶 ⛵️ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓️ 🪝 ⛽️ 🚧 🚦 🚥 🗺️ 🗿 🗽 🗼 🏰 🏯 🏟️ 🎡 🎢 🎠 ⛲️ ⛱️ 🏖️ 🏝️ 🏜️ 🌋 ⛰️ 🏔️ 🗻 🏕️ ⛺️ 🛖 🏠 🏡 🏘️ 🏗️ 🏭 🏢 🏬 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏩 💒 🏛️ ⛪️ 🕌 🕍 🛕 🕋 ⛩️ 🌅 🌄 🌠 🎇 🎆 🌇 🌆 🏙️ 🌃 🌌 🌉 🌁
        """)),
        Group(id: "objects", name: "Objects", icon: "lightbulb", emojis: split("""
        ⌚️ 📱 💻 ⌨️ 🖥️ 🖨️ 🖱️ 🕹️ 💽 💾 💿 📀 📷 📸 📹 🎥 📞 ☎️ 📺 📻 🎙️ ⏱️ ⏰ ⌛️ ⏳ 📡 🔋 🪫 🔌 💡 🔦 🕯️ 🧯 💸 💵 💴 💶 💷 🪙 💰 💳 💎 ⚖️ 🪜 🧰 🪛 🔧 🔨 ⚒️ 🛠️ ⛏️ 🪚 🔩 ⚙️ 🧱 ⛓️ 🧲 💣 🧨 🪓 🔪 🛡️ 🚬 🔮 📿 🧿 🪬 💈 ⚗️ 🔭 🔬 🩹 🩺 💊 💉 🩸 🧬 🦠 🧫 🧪 🌡️ 🧹 🪠 🧺 🧻 🚽 🚰 🚿 🛁 🧼 🪥 🪒 🧽 🪣 🧴 🛎️ 🔑 🗝️ 🚪 🪑 🛋️ 🛏️ 🧸 🪆 🖼️ 🪞 🪟 🛍️ 🛒 🎁 🎈 🎏 🎀 🪄 🪅 🎊 🎉 🎎 🏮 🎐 🧧 ✉️ 📩 📨 📧 💌 📥 📤 📦 🏷️ 🪧 📪 📫 📬 📭 📮 📯 📜 📃 📄 📑 🧾 📊 📈 📉 🗒️ 🗓️ 📆 📅 🗑️ 📇 🗃️ 🗳️ 🗄️ 📋 📁 📂 🗂️ 🗞️ 📰 📓 📔 📒 📕 📗 📘 📙 📚 📖 🔖 🧷 🔗 📎 🖇️ 📐 📏 🧮 📌 📍 ✂️ 🖊️ 🖋️ ✒️ 🖌️ 🖍️ 📝 ✏️ 🔍 🔎 🔏 🔐 🔒 🔓
        """)),
        Group(id: "symbols", name: "Symbols", icon: "number", emojis: split("""
        ✅ ☑️ ✔️ ❌ ❎ ➕ ➖ ➗ ✖️ 🟰 ♾️ ‼️ ⁉️ ❓ ❔ ❕ ❗️ 〰️ 💱 💲 ⚕️ ♻️ ⚜️ 🔱 📛 🔰 ⭕️ 🛑 ⛔️ 📵 🚫 🔞 💮 🉐 ㊙️ ㊗️ 🆗 🆒 🆕 🆓 🆙 🆘 🆚 🅰️ 🅱️ 🆎 🅾️ ⚠️ 🚸 🔅 🔆 🔱 🔝 🔜 🔛 🔙 🔚 ▶️ ⏸️ ⏯️ ⏹️ ⏺️ ⏭️ ⏮️ ⏩ ⏪ 🔀 🔁 🔂 ◀️ 🔼 🔽 ⬆️ ⬇️ ➡️ ⬅️ ↗️ ↘️ ↙️ ↖️ ↕️ ↔️ 🔄 🎵 🎶 💲 ℹ️ 🔤 🔢 #️⃣ *️⃣ 0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟 🔴 🟠 🟡 🟢 🔵 🟣 🟤 ⚫️ ⚪️ 🟥 🟧 🟨 🟩 🟦 🟪 🟫 ⬛️ ⬜️ 🔶 🔷 🔸 🔹 🔺 🔻 💠 🔘 🔳 🔲 🏁 🚩 🎌 🏴 🏳️ 🏳️‍🌈 🏳️‍⚧️ 🏴‍☠️ 🇹🇭 🇺🇸 🇬🇧 🇯🇵 🇰🇷 🇨🇳 🇫🇷 🇩🇪 🇪🇸 🇮🇹 🇧🇷 🇦🇷 🇮🇳 🇻🇳 🇸🇬 🇲🇾 🇮🇩 🇵🇭 🇦🇺 🇨🇦
        """))
    ]

    static var all: [String] {
        var seen = Set<String>()
        return groups.flatMap(\.emojis).filter { seen.insert($0).inserted }
    }

    /// The emoji's Unicode name ("face with tears of joy"), for search.
    static func name(_ emoji: String) -> String {
        emoji.unicodeScalars.compactMap { $0.properties.name?.lowercased() }
            .filter { !$0.hasPrefix("variation selector") && $0 != "zero width joiner" }
            .joined(separator: " ")
    }

    static func search(_ query: String) -> [String] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return [] }
        let words = q.split(separator: " ").map(String.init)
        return all.filter { e in
            let n = name(e)
            return words.allSatisfy { n.contains($0) }
        }
    }

    private static func split(_ s: String) -> [String] {
        var seen = Set<String>()
        return s.split(whereSeparator: { $0 == " " || $0 == "\n" }).map(String.init)
            .filter { seen.insert($0).inserted }
    }
}

/// The emoji you react with most recently, newest first, so the quick row
/// learns your favourites.
enum EmojiRecents {
    private static let key = "bot.recentEmoji"
    static let defaults = ["❤️", "👍", "😂", "😮", "😢", "🙏"]

    static var list: [String] {
        DemoMode.isOn ? ["🔥", "❤️", "😭", "👍"] : (UserDefaults.standard.stringArray(forKey: key) ?? [])
    }

    static func note(_ emoji: String) {
        guard !DemoMode.isOn else { return }
        var l = list.filter { $0 != emoji }
        l.insert(emoji, at: 0)
        UserDefaults.standard.set(Array(l.prefix(24)), forKey: key)
    }

    /// Six for the row over a held message: your recent ones first, then
    /// the defaults.
    static var quick: [String] {
        var seen = Set<String>()
        return (list + defaults).filter { seen.insert($0).inserted }.prefix(6).map { $0 }
    }
}

/// The full picker behind the "+" in the reaction row: search, recently
/// used, then every group, with tabs to jump between them.
struct EmojiPickerSheet: View {
    var current: String?
    var onPick: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 2), count: 8)

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                VStack(spacing: 0) {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 14, pinnedViews: []) {
                            if !query.isEmpty {
                                let found = EmojiCatalog.search(query)
                                if found.isEmpty {
                                    Text("No emoji found")
                                        .font(.system(size: 15))
                                        .foregroundStyle(Theme.muted)
                                        .frame(maxWidth: .infinity)
                                        .padding(.top, 40)
                                } else {
                                    grid(found)
                                }
                            } else {
                                if !EmojiRecents.list.isEmpty {
                                    section("Recently used", EmojiRecents.list).id("recent")
                                }
                                ForEach(EmojiCatalog.groups) { g in
                                    section(g.name, g.emojis).id(g.id)
                                }
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 16)
                    }
                    .scrollDismissesKeyboard(.immediately)
                    if query.isEmpty { tabs(proxy) }
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text("Search emoji"))
            .navigationTitle("React")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
            .background(Theme.background)
        }
        .tint(Theme.accent)
        .foregroundStyle(Theme.text)
    }

    private func section(_ title: LocalizedStringKey, _ emojis: [String]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.muted)
                .textCase(.uppercase)
                .padding(.leading, 4)
            grid(emojis)
        }
    }

    private func grid(_ emojis: [String]) -> some View {
        LazyVGrid(columns: columns, spacing: 2) {
            ForEach(emojis, id: \.self) { e in
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    onPick(e)
                    dismiss()
                } label: {
                    Text(verbatim: e)
                        .font(.system(size: 30))
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(RoundedRectangle(cornerRadius: 10).fill(current == e ? Theme.accent.opacity(0.28) : .clear))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: EmojiCatalog.name(e)))
            }
        }
    }

    private func tabs(_ proxy: ScrollViewProxy) -> some View {
        HStack(spacing: 0) {
            if !EmojiRecents.list.isEmpty {
                tab("clock", "Recently used") { proxy.scrollTo("recent", anchor: .top) }
            }
            ForEach(EmojiCatalog.groups) { g in
                tab(g.icon, g.name) { withAnimation { proxy.scrollTo(g.id, anchor: .top) } }
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 8)
        .background(Theme.raised)
        .overlay(alignment: .top) { Rectangle().fill(Theme.edge).frame(height: 0.5) }
    }

    private func tab(_ icon: String, _ label: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 17))
                .foregroundStyle(Theme.textSecondary)
                .frame(maxWidth: .infinity, minHeight: 32)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(label))
    }
}
