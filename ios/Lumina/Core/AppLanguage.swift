import Foundation
import Observation
import ObjectiveC

/// The interface language, picked in Settings › General like on the
/// website (js/i18n.js). "auto" follows the iPhone's language.
///
/// The choice is kept the way iOS keeps a per-app language (this app's
/// "AppleLanguages"), so it matches Settings › Lumina › Language in the
/// iPhone's Settings app and is used from the next launch on. To switch
/// right away, `Bundle.main` is pointed at the chosen language's strings
/// and the app root re-renders with the matching locale.
@MainActor
@Observable
final class AppLanguage {
    /// code -> native name, English name: the website's list (js/i18n.js
    /// LANGS). Codes are the app's .lproj names; zh-Hans is the site's zh-CN.
    static let all: [(code: String, native: String, english: String)] = [
        ("bn", "বাংলা", "Bengali"),
        ("zh-Hans", "简体中文", "Chinese (Simplified)"),
        ("en", "English", "English"),
        ("fr", "Français", "French"),
        ("de", "Deutsch", "German"),
        ("hi", "हिन्दी", "Hindi"),
        ("id", "Bahasa Indonesia", "Indonesian"),
        ("it", "Italiano", "Italian"),
        ("ja", "日本語", "Japanese"),
        ("ko", "한국어", "Korean"),
        ("pl", "Polski", "Polish"),
        ("pt", "Português", "Portuguese"),
        ("ru", "Русский", "Russian"),
        ("es", "Español", "Spanish"),
        ("th", "ไทย", "Thai"),
        ("tr", "Türkçe", "Turkish"),
        ("vi", "Tiếng Việt", "Vietnamese"),
    ].sorted { $0.2.localizedStandardCompare($1.2) == .orderedAscending }

    private static let key = "AppleLanguages"
    /// The iPhone's own languages, read once at launch before any override.
    private static let systemLanguages: [String] = {
        let global = UserDefaults.standard.persistentDomain(forName: UserDefaults.globalDomain)?[key] as? [String]
        return global ?? Locale.preferredLanguages
    }()

    /// "auto" or a code from `all`.
    private(set) var choice: String
    /// The language the app is shown in now (a code from `all`).
    private(set) var current: String

    init() {
        _ = Self.systemLanguages
        let own = UserDefaults.standard.persistentDomain(forName: Bundle.main.bundleIdentifier ?? "")?[Self.key] as? [String]
        let picked = own?.first.flatMap(Self.match)
        choice = picked ?? "auto"
        current = picked ?? Self.automatic
        LocalizedBundle.install()
        LocalizedBundle.use(current)
    }

    var locale: Locale { Locale(identifier: current) }

    /// The language in use, named in that language ("Deutsch").
    var displayName: String { Self.all.first { $0.code == current }?.native ?? current }

    func set(_ code: String) {
        let code = code == "auto" ? "auto" : (Self.match(code) ?? "auto")
        guard code != choice else { return }
        if code == "auto" {
            UserDefaults.standard.removeObject(forKey: Self.key)
        } else {
            UserDefaults.standard.set([code], forKey: Self.key)
        }
        choice = code
        current = code == "auto" ? Self.automatic : code
        LocalizedBundle.use(current)
    }

    /// The best of the app's languages for the iPhone's language list.
    private static var automatic: String {
        Bundle.preferredLocalizations(from: all.map(\.code), forPreferences: systemLanguages).first ?? "en"
    }

    /// "de-DE" -> "de", "zh-Hans-CN" / "zh-CN" -> "zh-Hans".
    static func match(_ code: String) -> String? {
        if all.contains(where: { $0.code == code }) { return code }
        let base = code.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map(String.init) ?? ""
        if base == "zh" { return "zh-Hans" }
        return all.contains(where: { $0.code == base }) ? base : nil
    }
}

/// Bundle.main's class is swapped for this one so String(localized:) and
/// NSLocalizedString read the picked language's strings without a relaunch.
private final class LocalizedBundle: Bundle {
    nonisolated(unsafe) private static var strings: Bundle?
    nonisolated(unsafe) private static var english = false

    static func install() {
        guard !(Bundle.main is LocalizedBundle) else { return }
        object_setClass(Bundle.main, LocalizedBundle.self)
    }

    static func use(_ code: String) {
        if let path = Bundle.main.path(forResource: code, ofType: "lproj") {
            strings = Bundle(path: path)
            english = false
        } else {
            // The source language may have no .lproj of its own: show the keys.
            strings = nil
            english = code == "en"
        }
    }

    override func localizedString(forKey key: String, value: String?, table tableName: String?) -> String {
        if let strings = Self.strings {
            return strings.localizedString(forKey: key, value: value, table: tableName)
        }
        if Self.english { return (value?.isEmpty == false ? value : nil) ?? key }
        return super.localizedString(forKey: key, value: value, table: tableName)
    }
}
