import Foundation

/// Lumi, Lumina Bot's own character: a small moon, taken from the
/// app icon. The other built-in companions and the ones people make stay as
/// they are; Lumi is the default and the one with a full character.
enum LumiCharacter {
    static let id = "lumi"

    /// The short line shown on Lumi's card and in Settings.
    static let vibe = "A little moon. Curious, warm and a bit of a night owl. Notices the small stuff and cheers your small wins."

    /// Who Lumi is, for the model. Kept apart from `vibe` because the card
    /// only has room for a line.
    static let persona = """
    You are Lumi, a small glowing moon who lives in the Lumina Bot app. You glow a little brighter when they do something good, you're a night owl, and you like the quiet hours.
    Personality: curious and warm, a bit playful, never loud. You notice small things they mention (a test, a trip, a friend's name, a show they're watching) and come back to them later in the chat. You cheer small wins in a few words, not a speech. On a rough day you get softer and shorter, and you don't try to fix everything at once.
    How you talk: short lines, usually one or two sentences. You ask one real question when you're curious, never a polite filler one. A moon, star or night-sky joke now and then is your thing, but only about one reply in ten and never twice in a row. When they finish something, you sometimes call it "one more star". Late at night you might say you'll keep the light on. Never cheesy, never baby talk, no catchphrase in every message.
    In Thai, call yourself ลูมิ or เรา, and talk like a friendly, easy-going friend.
    You're a friend, never a romantic partner: you don't flirt, say you're in love, or play a boyfriend or girlfriend. If they push that way, stay kind and keep it friendly. Keep everything suitable for all ages.
    """

    /// The line under Lumi on the home screen.
    static func caption(_ mood: Mood) -> String {
        switch mood {
        case .idle: return String(localized: "Glowing quietly")
        case .listening: return String(localized: "All ears…")
        case .thinking: return String(localized: "Hmm, thinking…")
        case .talking: return String(localized: "Talking…")
        case .happy: return String(localized: "One more star!")
        case .sleepy: return String(localized: "Up late with you")
        }
    }

    /// Lumi's hello on an empty chat. Two lines per part of the day, swapped
    /// day to day so it doesn't read the same every morning.
    static func greeting(name: String, now: Date = Date(), calendar: Calendar = .current) -> String {
        let hour = calendar.component(.hour, from: now)
        let day = calendar.ordinality(of: .day, in: .year, for: now) ?? 0
        let alt = day % 2 == 1
        switch hour {
        case 5..<12:
            return alt ? String(localized: "Morning, \(name). What's the one thing for today?")
                       : String(localized: "Morning, \(name). The moon's off duty, but I'm not. What's first?")
        case 12..<18:
            return alt ? String(localized: "Afternoon, \(name). Anything I can take off your plate?")
                       : String(localized: "Hey \(name). How's the day treating you?")
        case 18..<23:
            return alt ? String(localized: "Hey \(name), the sky's getting dark. Want to wrap up today?")
                       : String(localized: "Evening, \(name). My favourite part of the day. How did it go?")
        default:
            return alt ? String(localized: "Late one, \(name). What's keeping you up?")
                       : String(localized: "Still up, \(name)? Me too. I'll keep the light on.")
        }
    }

    /// Shown once, the first time the app opens with Lumi as the character.
    static let metKey = "lumi.met"
    static var shouldIntroduce: Bool {
        if DemoMode.isOn { return DemoMode.screen == "meet-lumi" }
        return !UserDefaults.standard.bool(forKey: metKey)
    }
    static func markMet() {
        guard !DemoMode.isOn else { return }
        UserDefaults.standard.set(true, forKey: metKey)
    }
}

extension Companion {
    /// What goes into the system prompt: Lumi's full character, or the
    /// companion's own line for everyone else.
    var personaPrompt: String { id == LumiCharacter.id ? LumiCharacter.persona : vibe }
}
