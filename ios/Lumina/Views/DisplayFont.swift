import SwiftUI
import UIKit

/// The typeface of the home screen's greeting, the same as the website's
/// (--font-display in css/themes.css): Figtree, with Anuphan for Thai. The
/// files in Resources/Fonts are cut from the website's at one weight and
/// listed in Lumina-Info.plist. Other scripts fall through to the system's.
enum DisplayFont {
    static func font(_ size: CGFloat, locale: Locale) -> Font {
        // Figtree lacks half of Vietnamese; one font is better than two in a word
        guard locale.language.languageCode?.identifier != "vi",
              let base = UIFont(name: "LuminaDisplay-Regular", size: size) else {
            return .system(size: size, weight: .medium)
        }
        let rest = ["LuminaDisplayExt-Regular", "LuminaDisplayThai-Regular"].map { UIFontDescriptor(name: $0, size: size) }
        return Font(UIFont(descriptor: base.fontDescriptor.addingAttributes([.cascadeList: rest]), size: size))
    }

    /// Big Latin type sits closer together; Thai, Hindi and the rest don't.
    static func tracking(_ size: CGFloat, locale: Locale) -> CGFloat {
        let spaced: Set<String> = ["th", "hi", "bn", "ja", "ko", "zh"]
        return spaced.contains(locale.language.languageCode?.identifier ?? "en") ? 0 : -0.028 * size
    }
}
