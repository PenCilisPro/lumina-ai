import SwiftUI

/// "What's new": the same changelog as the website (changelog.html),
/// loaded fresh from the website, or the copy inside the app offline.
struct ChangelogView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var releases: [Release] = Changelog.bundled()
    @State private var loading = true

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("What's new").font(.system(size: 28, weight: .bold))
                    Text("Every Lumina update, newest first.").foregroundStyle(Theme.muted)
                }
                .padding(.bottom, 4)

                if releases.isEmpty && loading {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                } else if releases.isEmpty {
                    Text("Couldn't load the changelog. Check your connection and try again.")
                        .foregroundStyle(Theme.muted)
                }

                ForEach(releases) { r in
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(verbatim: r.title).font(.system(size: 20, weight: .bold))
                            Spacer()
                            Text(verbatim: r.date).font(.system(size: 13)).foregroundStyle(Theme.muted)
                        }
                        ForEach(r.sections) { s in
                            VStack(alignment: .leading, spacing: 8) {
                                if !s.title.isEmpty {
                                    Text(verbatim: s.title).font(.system(size: 16, weight: .semibold))
                                }
                                ForEach(Array(s.items.enumerated()), id: \.offset) { _, item in
                                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                                        Circle().fill(Theme.accent).frame(width: 5, height: 5).offset(y: -3)
                                        Text(MarkdownText.attributed(item))
                                            .font(.system(size: 15))
                                            .foregroundStyle(Theme.textSecondary)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                            }
                        }
                    }
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .card()
                }
            }
            .foregroundStyle(Theme.text)
            .padding(18)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.background)
        .navigationTitle("Changelog")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await reload() }
        .task { await reload() }
    }

    private func reload() async {
        let fresh = await Changelog.load()
        if !fresh.isEmpty { releases = fresh }
        loading = false
    }
}
