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
