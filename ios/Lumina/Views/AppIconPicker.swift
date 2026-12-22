import SwiftUI
import UIKit

/// Settings › Appearance › App icon. Each choice is an app icon set in
/// Assets.xcassets (iOS only offers icons that ship inside the app), with a
/// small picture of it for this list.
struct AppIconPicker: View {
    struct Choice: Identifiable {
        /// The icon set's name, or nil for the app's own icon.
        let icon: String?
        let preview: String
        let name: LocalizedStringKey
        var id: String { preview }
    }

    static let choices: [Choice] = [
        // The app's own icon: the white moon, or the frosted one on a dark Home Screen.
        Choice(icon: nil, preview: "IconPreview-Default", name: "Automatic"),
        Choice(icon: "AppIcon-Frosted", preview: "IconPreview-Frosted", name: "Frosted moon"),
        Choice(icon: "AppIcon-White", preview: "IconPreview-White", name: "White moon"),
        Choice(icon: "AppIcon-Star", preview: "IconPreview-Star", name: "Night star"),
        Choice(icon: "AppIcon-Aurora", preview: "IconPreview-Aurora", name: "Aurora"),
        Choice(icon: "AppIcon-Lumi", preview: "IconPreview-Lumi", name: "Lumi"),
    ]

    @State private var current: String? = UIApplication.shared.alternateIconName
    @State private var failed = false

    private let columns = [GridItem(.adaptive(minimum: 88), spacing: 12)]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(Self.choices) { c in
                    Button { pick(c) } label: { tile(c) }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(current == c.icon ? .isSelected : [])
                }
            }
            if failed {
                Text("Your iPhone couldn't change the icon. Try again in a moment.")
                    .font(.footnote)
                    .foregroundStyle(Theme.danger)
            }
        }
        .padding(.vertical, 8)
    }

    private func tile(_ c: Choice) -> some View {
        let on = current == c.icon
        return VStack(spacing: 8) {
            Image(c.preview)
                .resizable()
                .frame(width: 64, height: 64)
                .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 15, style: .continuous).strokeBorder(Theme.edge, lineWidth: 1))
                .padding(4)
                .overlay {
                    if on { RoundedRectangle(cornerRadius: 19, style: .continuous).strokeBorder(Theme.accent, lineWidth: 2.5) }
                }
            Text(c.name)
                .font(.system(size: 13, weight: on ? .semibold : .regular))
                .foregroundStyle(on ? Theme.text : Theme.textSecondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
    }

    private func pick(_ c: Choice) {
        guard c.icon != current, UIApplication.shared.supportsAlternateIcons else { return }
        failed = false
        Task {
            do {
                // iOS shows its own "You have changed the icon" note.
                try await UIApplication.shared.setAlternateIconName(c.icon)
                current = c.icon
            } catch {
                failed = true
            }
        }
    }
}
