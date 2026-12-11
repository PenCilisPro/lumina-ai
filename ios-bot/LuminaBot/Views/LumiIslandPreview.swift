import SwiftUI

/// Screenshot mode only (`-BotScreen live-activity`): the call's Live
/// Activity drawn by the app, from the same views the widget extension uses.
/// A script can't hold the Dynamic Island down or lock the Simulator, so this
/// is how the expanded island and the Lock Screen banner get photographed.
struct LumiIslandPreview: View {
    private let attributes = LumiCallAttributes.sample
    private let talking = LumiCallAttributes.ContentState.sample(.talking)
    private let listening = LumiCallAttributes.ContentState.sample(.listening)

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Calls on the Dynamic Island")
                    .font(.system(size: 24, weight: .bold))
                Text("Drawn by the app from the same views as the real Live Activity.")
                    .font(.system(size: 14))
                    .foregroundStyle(.white.opacity(0.6))

                caption("Compact, while Lumi talks")
                compact(talking)
                caption("Compact, while it listens")
                compact(listening)

                caption("Held down")
                expanded

                caption("Lock Screen")
                LumiLockScreenView(attributes: attributes, state: talking)
                    .background(Color.black.opacity(0.82), in: RoundedRectangle(cornerRadius: 24))
                    .padding(14)
                    .background(LinearGradient(colors: [Color(hex: 0x1e3a8a), Color(hex: 0x7c3aed)],
                                               startPoint: .topLeading, endPoint: .bottomTrailing),
                                in: RoundedRectangle(cornerRadius: 30))
            }
            .padding(20)
            .foregroundStyle(.white)
        }
        .background(Color(white: 0.09).ignoresSafeArea())
        .preferredColorScheme(.dark)
    }

    private func caption(_ text: LocalizedStringKey) -> some View {
        Text(text)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(.white.opacity(0.55))
            .textCase(.uppercase)
            .padding(.top, 10)
    }

    private func compact(_ state: LumiCallState) -> some View {
        HStack {
            LumiIslandMascot(attributes: attributes, state: state, size: 30)
            Spacer(minLength: 120)
            LumiSoundWave(attributes: attributes, state: state)
        }
        .padding(.horizontal, 12)
        .frame(width: 250, height: 37)
        .background(Color.black, in: Capsule())
        .frame(maxWidth: .infinity)
    }

    private var expanded: some View {
        VStack(spacing: 12) {
            HStack(spacing: 12) {
                LumiIslandMascot(attributes: attributes, state: talking, size: 52)
                LumiExpandedCenter(attributes: attributes, state: talking)
                LumiSoundWave(attributes: attributes, state: talking, height: 22, barWidth: 4)
            }
            LumiExpandedBottom(state: talking)
        }
        .padding(18)
        .background(Color.black, in: RoundedRectangle(cornerRadius: 44))
    }
}
