import SwiftUI

/// "Usage" (js/account.js): today's usage on the plan, what each model
/// costs, and the open chat's or Code session's context window.
struct UsageSheet: View {
    @Environment(AuthService.self) private var auth
    @Environment(AccountState.self) private var account
    @Environment(ConversationStore.self) private var store
    @Environment(CodeStore.self) private var code
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if account.local {
                        Text("This is a private Lumina install without accounts, so messages are not metered.")
                            .foregroundStyle(Theme.muted)
                    } else {
                        block {
                            HStack {
                                Text("Daily usage").font(.headline)
                                Spacer()
                                Text(verbatim: account.planInfo.label)
                                    .font(.system(size: 12, weight: .bold))
                                    .padding(.horizontal, 8).padding(.vertical, 3)
                                    .background(Capsule().fill(Theme.accent.opacity(0.18)))
                                    .foregroundStyle(Theme.accent)
                            }
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(verbatim: account.usedPercent.map { "\($0)%" } ?? "–")
                                    .font(.system(size: 32, weight: .bold))
                                Text("used today").foregroundStyle(Theme.muted)
                            }
                            Meter(value: Double(account.usedPercent ?? 0) / 100)
                            Text((account.usedPercent == nil ? String(localized: "Usage isn't being tracked yet.") + " " : "")
                                 + String(localized: "Resets in \(account.resetText) (00:00 UTC). Chat, Lumina Code and Lumina Bot share this limit."))
                                .font(.footnote).foregroundStyle(Theme.muted)
                        }

                        block {
                            Text("Usage per message").font(.headline)
                            ForEach(costRows, id: \.0) { row in
                                HStack {
                                    Text(verbatim: row.0)
                                    Spacer()
                                    Text("\(row.1)× usage").fontWeight(.semibold)
                                }
                                .font(.system(size: 15))
                            }
                            Text("Bigger models use your daily limit faster.").font(.footnote).foregroundStyle(Theme.muted)
                        }
                    }

                    if let ctx = context {
                        block {
                            HStack {
                                Text("Context window").font(.headline)
                                Spacer()
                                Text(LocalizedStringKey(router.tab == .code ? "This Lumina Code session" : "This chat"))
                                    .font(.footnote).foregroundStyle(Theme.muted)
                            }
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text(verbatim: ctx.tokens > 0 ? "≈" + ctx.percentText : "0%").font(.system(size: 26, weight: .bold))
                                Text("used of \(ContextWindow.short(ctx.window)) tokens").foregroundStyle(Theme.muted)
                            }
                            Meter(value: ctx.tokens > 0 ? max(0.015, ctx.fraction) : 0)
                            Text(ctx.dropped > 0
                                 ? String(localized: "The \(ctx.dropped) oldest messages are no longer sent. Lumina reads the last \(ctx.sent.count).")
                                 : String(localized: "Lumina reads this whole chat with every message. Type /compact to shorten it."))
                                .font(.footnote).foregroundStyle(Theme.muted)
                        }
                    }

                    if !account.local && account.plan != "ultra" {
                        Button { router.sheet = .plans(nil) } label: {
                            Text("Get a higher limit").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(PrimaryButtonStyle())
                    }
                }
                .foregroundStyle(Theme.text)
                .padding(18)
            }
            .sheetBackground()
            .navigationTitle("Usage")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
            .task { await account.refresh(auth: auth) }
        }
    }

    private var context: ContextEstimate? {
        switch router.tab {
        case .code: return code.estimate(CodeModel.key(AppSettings.shared.codeModel).id)
        case .chat: 
            let c = store.conversation(router.chatID)
            return ContextEstimate(c?.messages ?? [], model: LuminaModel.named(c?.model ?? AppSettings.shared.defaultModel).id)
        default: return nil
        }
    }

    private var costRows: [(String, Int)] {
        let chat = LuminaModel.all.map { ($0.name, $0.cost) }
        let codeModels = CodeModel.all.map { ($0.name, $0.cost) }
        let image = [(String(localized: "One image (Images)"), Plans.cost(of: "lumina-image"))]
        return (chat + codeModels + image).sorted { $0.1 == $1.1 ? $0.0 < $1.0 : $0.1 < $1.1 }
    }

    private func block<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 10, content: content)
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card()
    }
}

/// A usage bar, orange from 90 %.
struct Meter: View {
    let value: Double
    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.elevated)
                Capsule()
                    .fill(value >= 0.9 ? AnyShapeStyle(Color.orange) : AnyShapeStyle(Theme.gradient))
                    .frame(width: geo.size.width * min(1, max(0, value)))
            }
        }
        .frame(height: 8)
        .accessibilityElement()
        .accessibilityValue("\(Int(value * 100))%")
    }
}

/// "Plans" (js/plans.js): Free, Pro, Max, Ultra with what they include.
struct PlansSheet: View {
    @Environment(AccountState.self) private var account
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let reason: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let reason {
                        Label {
                            Text(verbatim: reason)
                        } icon: {
                            Image(systemName: "lock.fill")
                        }
                        .font(.system(size: 15, weight: .medium))
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
                    }
                    ForEach(Plans.order, id: \.self) { key in card(Plans.plan(key)) }
                    Text("Prices in USD, billed monthly. Daily limits reset at 00:00 UTC.")
                        .font(.footnote).foregroundStyle(Theme.muted)
                }
                .foregroundStyle(Theme.text)
                .padding(18)
            }
            .sheetBackground()
            .navigationTitle("Plans")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
    }

    private func card(_ p: Plan) -> some View {
        let current = Plans.normalize(account.plan) == p.key && account.loaded
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(verbatim: p.label).font(.system(size: 20, weight: .bold))
                if p.key == "pro" {
                    Text("Popular").font(.system(size: 11, weight: .bold))
                        .padding(.horizontal, 7).padding(.vertical, 2)
                        .background(Capsule().fill(Theme.gradient)).foregroundStyle(.white)
                }
                Spacer()
                HStack(alignment: .firstTextBaseline, spacing: 3) {
                    Text(verbatim: "$\(p.price)").font(.system(size: 22, weight: .bold))
                    Text(LocalizedStringKey(p.price > 0 ? "/ month" : "forever")).foregroundStyle(Theme.muted)
                }
            }
            Text(LocalizedStringKey(p.tagline)).foregroundStyle(Theme.muted)
            ForEach(p.perks, id: \.self) { perk in
                Label {
                    Text(LocalizedStringKey(perk))
                } icon: {
                    Image(systemName: "checkmark").foregroundStyle(Theme.accent)
                }
                .font(.system(size: 14))
            }
            cta(p, current: current)
        }
        .padding(16)
        .card()
        .overlay {
            if current {
                RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.accent, lineWidth: 1.5)
            }
        }
    }

    @ViewBuilder private func cta(_ p: Plan, current: Bool) -> some View {
        let cur = Plans.order.firstIndex(of: Plans.normalize(account.plan)) ?? 0
        let idx = Plans.order.firstIndex(of: p.key) ?? 0
        if current {
            Text("Your plan").font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.accent)
        } else if idx > cur && p.key != "free" {
            if let link = LuminaConfig.checkout[p.key], !link.isEmpty, let url = URL(string: link) {
                Button("Upgrade to \(p.label)") { openURL(url) }.buttonStyle(PrimaryButtonStyle())
            } else {
                Text("Checkout opens soon").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.muted)
            }
        }
    }
}
