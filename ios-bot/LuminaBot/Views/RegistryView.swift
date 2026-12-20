import SwiftUI

/// Connectors beyond the built-in list: search the official MCP Registry
/// (through the Lumina server, which keeps only servers that run online and
/// need no key up front), or add any MCP server by its address. Connecting
/// opens the server's own sign-in page when it has one, like the built-in
/// connectors. In chat, a custom server's tools are read-only until you
/// allow actions for it on the website; background jobs only ever read.
struct RegistryView: View {
    @Environment(AuthService.self) private var auth
    let store: ConnectorStore

    @State private var query = ""
    @State private var results: [RegistryServer] = []
    @State private var next: String? = nil
    @State private var loading = false
    @State private var error: String? = nil
    @State private var address = ""
    @State private var searchTask: Task<Void, Never>? = nil

    var body: some View {
        List {
            Section {
                HStack(spacing: 8) {
                    TextField("https://example.com/mcp", text: $address)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .onSubmit(addAddress)
                    Button("Add", action: addAddress)
                        .font(.system(size: 14, weight: .semibold))
                        .buttonStyle(.bordered)
                        .buttonBorderShape(.capsule)
                        .tint(Theme.accent)
                        .disabled(!validAddress || store.busy != nil)
                }
                .listRowBackground(Theme.surface)
            } header: {
                Text("Add by address")
            } footer: {
                Text("Any remote MCP server (Streamable HTTP). It has to be on the public internet.")
            }

            Section {
                if results.isEmpty && !loading {
                    Text(verbatim: error ?? (query.isEmpty ? String(localized: "Type to search the registry.") : String(localized: "Nothing found that Lumina can connect to.")))
                        .font(.system(size: 14))
                        .foregroundStyle(error == nil ? Theme.muted : Theme.danger)
                        .listRowBackground(Theme.surface)
                }
                ForEach(results) { row($0) }
                if loading {
                    HStack { Spacer(); ProgressView(); Spacer() }.listRowBackground(Color.clear)
                } else if let next {
                    Button("Show more") { Task { await search(cursor: next) } }
                        .listRowBackground(Theme.surface)
                }
            } header: {
                Text("MCP Registry")
            } footer: {
                if let e = store.error { Text(verbatim: e) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.background)
        .navigationTitle("Find connectors")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text("Search servers"))
        .onChange(of: query) { _, _ in
            // Wait for a pause in typing before asking the server.
            searchTask?.cancel()
            searchTask = Task {
                try? await Task.sleep(for: .milliseconds(400))
                guard !Task.isCancelled else { return }
                await search(cursor: nil)
            }
        }
        .task { if results.isEmpty { await search(cursor: nil) } }
    }

    private var validAddress: Bool {
        guard let u = URL(string: address.trimmingCharacters(in: .whitespaces)), u.scheme == "https", u.host != nil else { return false }
        return true
    }

    private func addAddress() {
        guard validAddress else { return }
        let url = address.trimmingCharacters(in: .whitespaces)
        Task {
            await store.connect(url: url, label: "", auth: auth)
            if store.error == nil { address = "" }
        }
    }

    private func search(cursor: String?) async {
        loading = true
        defer { loading = false }
        do {
            let (found, more) = try await store.searchRegistry(query, cursor: cursor, auth: auth)
            if cursor == nil { results = found } else { results += found.filter { f in !results.contains { $0.url == f.url } } }
            next = more
            error = nil
        } catch {
            if cursor == nil { results = [] }
            self.error = APIError.describe(error)
        }
    }

    private func row(_ s: RegistryServer) -> some View {
        HStack(spacing: 12) {
            RegistryIcon(server: s, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: s.label).font(.system(size: 16)).foregroundStyle(Theme.text).lineLimit(1)
                Text(verbatim: s.desc.isEmpty ? s.url : s.desc)
                    .font(.system(size: 13)).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 8)
            if store.busy == s.url {
                ProgressView()
            } else if store.isConnected(url: s.url) {
                Image(systemName: "checkmark.circle.fill").font(.system(size: 21)).foregroundStyle(Theme.accent)
                    .accessibilityLabel("Connected")
            } else {
                Button("Connect") { Task { await store.connect(url: s.url, label: s.label, auth: auth) } }
                    .font(.system(size: 14, weight: .semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(Theme.accent)
                    .disabled(store.busy != nil)
            }
        }
        .padding(.vertical, 2)
        .listRowBackground(Theme.surface)
        .contextMenu {
            if let site = URL(string: s.website), !s.website.isEmpty {
                Link(destination: site) { Label("Website", systemImage: "safari") }
            }
            Button { UIPasteboard.general.string = s.url } label: { Label("Copy address", systemImage: "doc.on.doc") }
        }
    }
}

/// The server's own icon when the registry has one, else its first letter.
private struct RegistryIcon: View {
    let server: RegistryServer
    var size: CGFloat = 32

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
        shape.fill(Color.white)
            .overlay {
                if let u = URL(string: server.icon), !server.icon.isEmpty {
                    AsyncImage(url: u) { image in
                        image.resizable().scaledToFit().padding(size * 0.15)
                    } placeholder: {
                        letter
                    }
                } else {
                    letter
                }
            }
            .overlay(shape.stroke(Color.black.opacity(0.08), lineWidth: 0.5))
            .clipShape(shape)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }

    private var letter: some View {
        Text(verbatim: String(server.label.prefix(1)).uppercased())
            .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
            .foregroundStyle(Color(hex: 0x6366F1))
    }
}
