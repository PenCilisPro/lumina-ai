import SwiftUI

// Both iPhone apps carry this file and the pictures in Assets.xcassets/Icons,
// and they must be the same in both (test/ios-shared.test.js).

/// Lumina's line icons: Lucide (ISC licence, see ios/THIRD_PARTY_NOTICES.md),
/// redrawn at a 1.75 stroke so they sit lighter than SF Symbols' regular weight.
///
/// Call sites name the SF Symbol they used to show. A mapped name draws the Lucide
/// asset; anything unmapped (filled glyphs, system menus) stays an SF Symbol, so a
/// missing mapping degrades to the old look instead of an empty square.
enum Icons {
    static let lucide: [String: String] = [
        "plus": "plus",
        "arrow.up": "arrow-up",
        "line.3.horizontal": "menu",
        "square.and.pencil": "square-pen",
        "chevron.down": "chevron-down",
        "chevron.right": "chevron-right",
        "chevron.left": "chevron-left",
        "chevron.up": "chevron-up",
        "globe": "globe",
        "lightbulb": "lightbulb",
        "square.stack.3d.up": "layers",
        "camera": "camera",
        "photo": "image",
        "photo.on.rectangle": "images",
        "doc": "file",
        "doc.text": "file-text",
        "cpu": "cpu",
        "checkmark": "check",
        "xmark": "x",
        "pencil": "pencil",
        "doc.on.doc": "copy",
        "square.and.arrow.up": "share",
        "arrow.clockwise": "rotate-cw",
        "sparkles": "sparkles",
        "book.closed": "book",
        "exclamationmark.triangle": "triangle-alert",
        "lock": "lock",
        "bubble.left": "message-circle",
        "apple.terminal": "square-terminal",
        "face.smiling": "bot",
        "clock": "clock",
        "magnifyingglass": "search",
        "paperclip": "paperclip",
        "square.grid.2x2": "blocks",
        "arrow.down.circle": "download",
        "link": "link",
        "doc.on.clipboard": "clipboard-paste",
        "square.on.circle": "shapes",
        "books.vertical": "library",
        "macwindow": "app-window",
        "chevron.left.forwardslash.chevron.right": "code-xml",
        "arrow.up.right.square": "external-link",
        "speaker.wave.2": "volume-2",
        "stop.circle": "circle-stop",
        "mic": "mic",
        "mic.slash": "mic-off",
        "phone": "phone",
        "phone.down": "phone-off",
        "laptopcomputer": "laptop",
        "gearshape": "settings",
        "checklist": "list-todo",
        "pause": "pause",
        "play": "play",
        "shuffle": "shuffle",
        "ellipsis": "ellipsis",
        "display": "monitor",
        "brain": "brain",
        "circle.slash": "circle-slash",
        "compact": "fold-vertical",
    ]

    /// A plain `Image` for places that only take one (tab items, labels).
    /// Lucide assets draw at their 24pt artboard size here.
    static func image(_ name: String) -> Image {
        if let asset = lucide[name] { return Image("li-\(asset)") }
        return Image(systemName: name)
    }
}

/// A sized line icon. Unlike an SF Symbol it does not follow `.font`, so give the
/// size here; colour still comes from `.foregroundStyle`.
struct Icon: View {
    let name: String
    var size: CGFloat

    init(_ name: String, size: CGFloat = 18) {
        self.name = name
        self.size = size
    }

    var body: some View {
        if let asset = Icons.lucide[name] {
            Image("li-\(asset)")
                .renderingMode(.template)
                .resizable()
                .interpolation(.high)
                .aspectRatio(contentMode: .fit)
                .frame(width: size, height: size)
                .accessibilityHidden(true)
        } else {
            Image(systemName: name)
                .font(.system(size: size * 0.86, weight: .regular))
                .frame(width: size, height: size)
        }
    }
}
