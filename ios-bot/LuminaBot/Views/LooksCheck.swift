import SwiftUI

/// Screenshot mode only: every body, face and colour side by side, to look
/// over after a change to the drawing (AvatarPainter, BodyShape).
///   looks-shapes  every body, in flat and gradient colours
///   looks-faces   every face, and the moods the new ones change in
///   looks-small   the sizes chats and calls use, the Dynamic Island's
///                 drawing on black, and companions from older saves
struct LooksCheck: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                switch DemoMode.screen {
                case "looks-faces": faces
                case "looks-small": small
                default: shapes
                }
            }
            .padding(8)
        }
        .background(Theme.background)
        .foregroundStyle(Theme.text)
    }

    private func one(_ color: Int, _ face: Int, _ shape: String?, _ size: CGFloat, _ mood: Mood = .idle) -> some View {
        AvatarView(companion: Companion(id: "c", name: "c", vibe: "", color: color, face: face, body: shape),
                   mood: mood, size: size, animate: false)
    }

    private func grid<C: View>(_ n: Int, @ViewBuilder _ content: () -> C) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: n), spacing: 2, content: content)
    }

    @ViewBuilder private var shapes: some View {
        ForEach([0, 30, 44, 47], id: \.self) { color in
            grid(6) { ForEach(BodyShape.all) { b in one(color, 0, b.id, 62) } }
        }
    }

    @ViewBuilder private var faces: some View {
        let list: [Int] = FaceStyle.groups.flatMap { $0.faces }
        let ids: [String] = BodyShape.all.map { $0.id }
        grid(8) { ForEach(list, id: \.self) { f in one([2, 33, 40, 47][f % 4], f, ids[f % ids.count], 46) } }
        ForEach([Mood.happy, .talking, .thinking, .listening, .sleepy], id: \.self) { mood in
            grid(12) { ForEach(21..<45, id: \.self) { f in one([33, 40][f % 2], f, "circle", 31, mood) } }
        }
    }

    @ViewBuilder private var small: some View {
        ForEach([22, 30, 34, 38] as [CGFloat], id: \.self) { size in
            grid(9) { ForEach(Array(BodyShape.all.enumerated()), id: \.offset) { i, b in one(28 + i, 21 + i, b.id, size) } }
        }
        grid(6) {
            ForEach(Array(BodyShape.all.enumerated()), id: \.offset) { i, b in
                let c = Companion.colors[28 + i]
                MascotView(colorA: c.a, colorB: c.b, face: 21 + i, shape: b.id, mood: .talking).frame(width: 44, height: 44)
            }
            LumiSoundWave(attributes: LumiCallAttributes(name: "c", colorA: 0x1f2126, colorB: 0x1f2126, face: 0), state: .sample())
        }
        .background(Color.black)
        grid(7) { ForEach(Self.old) { c in AvatarView(companion: c, mood: .idle, size: 48, animate: false) } }
    }

    /// Saved before bodies existed: a colour, a face, nothing else.
    private static let old: [Companion] = {
        let rows: [String] = (0..<21).map { i in
            "{\"id\":\"o\(i)\",\"name\":\"o\",\"vibe\":\"\",\"color\":\(i),\"builtIn\":false,\"face\":\(i)}"
        }
        let json = "[" + rows.joined(separator: ",") + "]"
        return (try? JSONDecoder().decode([Companion].self, from: Data(json.utf8))) ?? []
    }()
}
