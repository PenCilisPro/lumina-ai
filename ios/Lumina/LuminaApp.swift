import SwiftUI

@main
struct LuminaApp: App {
    @State private var auth = AuthService()
    @State private var store = ConversationStore()

    var body: some Scene {
        WindowGroup {
            Group {
                if auth.isSignedIn {
                    RootView()
                } else {
                    AuthView()
                }
            }
            .environment(auth)
            .environment(store)
            .preferredColorScheme(.dark)
            .animation(.default, value: auth.isSignedIn)
        }
    }
}

enum Theme {
    static let background = Color(red: 0x21 / 255, green: 0x21 / 255, blue: 0x21 / 255)
    static let surface = Color(red: 0x2f / 255, green: 0x2f / 255, blue: 0x2f / 255)
    static let gradient = LinearGradient(
        colors: [Color(red: 0x5b / 255, green: 0x8c / 255, blue: 1), Color(red: 0x8b / 255, green: 0x5c / 255, blue: 0xf6 / 255)],
        startPoint: .topLeading, endPoint: .bottomTrailing)
}
