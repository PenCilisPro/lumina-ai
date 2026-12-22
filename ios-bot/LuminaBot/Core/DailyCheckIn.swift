import BackgroundTasks
import Foundation
import UserNotifications

/// The daily check-in: once a day, at the time you pick, your companion
/// texts you first.
///
/// The phone can't run code at the moment a notification fires, so the
/// message is written ahead of time and the notification carries the real
/// words. It's written when you open the app (up to 12 hours before the
/// check-in) and again in the background shortly before it, when iOS lets
/// the app refresh. The companion writes it from what Lumina remembers
/// about you (the server adds your saved memories, read only, unless you
/// turned memory off in Settings > Memory), your list, your calendar and the recent
/// chat. When the time comes it also appears in the chat as the
/// companion's own message, so it reads as them texting you first.
///
/// What keeps it from being noise:
/// - one a day at most, one pending notification at a time;
/// - the companion answers SKIP when it has nothing specific to say, and
///   then nothing is sent that day;
/// - a day you already chatted in the three hours before it is skipped;
/// - after three check-ins in a row that you didn't open the app for, it
///   stops until you open the app again.
@MainActor
enum DailyCheckIn {
    nonisolated static let notificationID = "checkin.daily"
    nonisolated static let taskID = "luminabot.checkin.refresh"
    nonisolated static let kind = "daily"

    /// Write the message at most this long before the check-in.
    static let writeAhead: TimeInterval = 12 * 3600
    /// A message older than this is written again once, if there's time.
    static let staleAfter: TimeInterval = 6 * 3600
    static let maxWritesPerSlot = 2
    /// You chatted this soon before the check-in: skip that day.
    static let recentChat: TimeInterval = 3 * 3600
    static let pauseAfterIgnored = 3
    static let maxChars = 240

    /// The planner's memory between launches.
    struct State: Codable, Equatable {
        /// The check-in this draft is for.
        var slot: Date? = nil
        var companionID: String? = nil
        /// The message, or nil when the companion chose to skip (or nothing
        /// has been written yet).
        var text: String? = nil
        var writtenAt: Date? = nil
        var writes = 0
        /// Why this slot sends nothing, for Settings: "nothing", "chatted", "paused", "offline".
        var skipReason: String? = nil
        /// The last slot whose message went into the chat.
        var postedSlot: Date? = nil
        /// Check-ins sent since you last opened the app.
        var unopened = 0
        var lastOpen: Date? = nil
        /// A check-in that went out while the chat wasn't open (in the
        /// background): it goes into the chat on the next open.
        var pendingPost: PendingPost? = nil
    }

    struct PendingPost: Codable, Equatable {
        var text: String
        var companionID: String
        var slot: Date
    }

    private static let stateKey = "bot.dailyCheckIn"

    static var state: State {
        get {
            if DemoMode.isOn { return demoState }
            guard let d = UserDefaults.standard.data(forKey: stateKey),
                  let s = try? JSONDecoder().decode(State.self, from: d) else { return State() }
            return s
        }
        set {
            guard !DemoMode.isOn, let d = try? JSONEncoder().encode(newValue) else { return }
            UserDefaults.standard.set(d, forKey: stateKey)
        }
    }

    /// Screenshot mode: a check-in written and waiting for tomorrow.
    private static var demoState: State {
        var s = State()
        s.slot = nextSlot(minutes: 9 * 60)
        s.companionID = "lumi"
        s.text = DemoMode.checkInText
        s.writtenAt = Date().addingTimeInterval(-600)
        s.writes = 1
        return s
    }

    /// The stores the app has open, set by RootView, so a refresh in the
    /// background uses the same ones when the app is already running.
    struct Live {
        weak var settings: BotSettings?
        weak var companions: CompanionStore?
        weak var todos: TodoStore?
        weak var chat: ChatStore?
        weak var device: DeviceStore?
        weak var auth: AuthService?
    }
    static var live = Live()
    private static var writing = false

    // MARK: - When

    /// The next time `minutes` after midnight comes round, today or tomorrow.
    static func nextSlot(minutes: Int, after now: Date = Date()) -> Date {
        var parts = DateComponents()
        parts.hour = minutes / 60
        parts.minute = minutes % 60
        return Calendar.current.nextDate(after: now, matching: parts, matchingPolicy: .nextTime) ?? now.addingTimeInterval(86400)
    }

    /// The slot that has just passed (within the last day), if any.
    static func lastSlot(minutes: Int, before now: Date = Date()) -> Date {
        nextSlot(minutes: minutes, after: now).addingTimeInterval(-86400)
    }

    // MARK: - App lifecycle

    /// The app came to the front: post a check-in whose time has come,
    /// count the open, then plan the next one.
    static func appOpened(settings: BotSettings, companions: CompanionStore, todos: TodoStore,
                          chat: ChatStore, device: DeviceStore, auth: AuthService) async {
        guard !DemoMode.isOn else { return }
        live = Live(settings: settings, companions: companions, todos: todos, chat: chat, device: device, auth: auth)
        postIfDue(chat: chat)
        var s = state
        s.unopened = 0
        s.lastOpen = Date()
        state = s
        await refresh(settings: settings, companion: companions.active, todos: todos, chat: chat,
                      device: device, auth: auth)
    }

    /// The check-in's notification was tapped: put its words in the chat.
    static func tapped(text: String?, slot: Date?, companionID: String?, chat: ChatStore) {
        guard !DemoMode.isOn else { return }
        var s = state
        if let text, let slot, let cid = companionID, s.postedSlot != slot {
            chat.postCheckIn(text, companionID: cid, at: slot)
            s.postedSlot = slot
            if s.pendingPost?.slot == slot { s.pendingPost = nil }
        }
        s.unopened = 0
        s.lastOpen = Date()
        state = s
    }

    /// A check-in whose time has passed goes into the chat as the
    /// companion's message, once, whether or not you tapped it.
    static func postIfDue(chat: ChatStore, now: Date = Date()) {
        var s = state
        rollOver(&s, now: now)
        if let p = s.pendingPost {
            if s.postedSlot != p.slot, now.timeIntervalSince(p.slot) < 36 * 3600 {
                chat.postCheckIn(p.text, companionID: p.companionID, at: p.slot)
                s.postedSlot = p.slot
            }
            s.pendingPost = nil
        }
        state = s
    }

    /// The planned check-in's time has passed: keep its message for the
    /// chat, count it if you hadn't opened the app since, and clear the plan.
    private static func rollOver(_ s: inout State, now: Date) {
        guard let slot = s.slot, slot <= now else { return }
        if let text = s.text, let cid = s.companionID, s.postedSlot != slot {
            s.pendingPost = PendingPost(text: text, companionID: cid, slot: slot)
            if (s.lastOpen ?? .distantPast) < slot { s.unopened += 1 }
        }
        s.slot = nil
        s.text = nil
        s.writtenAt = nil
        s.writes = 0
        s.skipReason = nil
    }

    /// You just chatted with your companion. If today's check-in is due
    /// within three hours, it has nothing to add: skip it.
    static func userChatted(now: Date = Date()) {
        guard !DemoMode.isOn else { return }
        var s = state
        guard let slot = s.slot, slot > now, slot.timeIntervalSince(now) < recentChat else { return }
        s.text = nil
        s.skipReason = "chatted"
        state = s
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [notificationID])
    }

    /// Turned off, or a new time: drop what's planned. The next refresh writes again.
    static func reset() {
        var s = state
        s.slot = nil
        s.text = nil
        s.writes = 0
        s.skipReason = nil
        state = s
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [notificationID])
    }

    // MARK: - Planning

    /// Plan the next check-in: write it if it's time to, and schedule its
    /// notification. Safe to call often; it writes at most twice per day.
    static func refresh(settings: BotSettings, companion: Companion, todos: TodoStore, chat: ChatStore?,
                        device: DeviceStore?, auth: AuthService, now: Date = Date()) async {
        guard !DemoMode.isOn else { return }
        let center = UNUserNotificationCenter.current()
        // The old morning and evening nudges are gone: this replaces them.
        center.removePendingNotificationRequests(withIdentifiers: ["checkin.morning", "checkin.evening"])
        guard settings.checkInOn, auth.isSignedIn else {
            center.removePendingNotificationRequests(withIdentifiers: [notificationID])
            return
        }
        let slot = nextSlot(minutes: settings.checkInMinutes, after: now)
        var s = state
        rollOver(&s, now: now)
        if let chat, let p = s.pendingPost {
            if s.postedSlot != p.slot { chat.postCheckIn(p.text, companionID: p.companionID, at: p.slot); s.postedSlot = p.slot }
            s.pendingPost = nil
        }
        if s.slot != slot || s.companionID != companion.id {
            // A new day, a new time or another companion: start over.
            s.slot = slot
            s.companionID = companion.id
            s.text = nil
            s.writtenAt = nil
            s.writes = 0
            s.skipReason = nil
        }
        defer { scheduleBackgroundRefresh(before: slot) }

        if s.unopened >= pauseAfterIgnored {
            s.text = nil
            s.skipReason = "paused"
            state = s
            center.removePendingNotificationRequests(withIdentifiers: [notificationID])
            return
        }
        if s.skipReason == "chatted" { state = s; return }
        if let last = chat?.lastUserMessage(companion.id), slot.timeIntervalSince(last) < recentChat {
            s.text = nil
            s.skipReason = "chatted"
            state = s
            center.removePendingNotificationRequests(withIdentifiers: [notificationID])
            return
        }

        let untilSlot = slot.timeIntervalSince(now)
        let stale = s.writtenAt.map { now.timeIntervalSince($0) > staleAfter } ?? true
        let shouldWrite = untilSlot <= writeAhead && !writing && s.writes < maxWritesPerSlot
            && (s.writtenAt == nil || stale)
        state = s
        if shouldWrite {
            writing = true
            await device?.refresh(now: now)
            let result = await write(companion: companion, todos: todos, device: device,
                                     history: chat?.messages(companion.id) ?? [], auth: auth, at: slot, now: now)
            writing = false
            s = state
            guard s.slot == slot else { return }   // planned over while writing
            s.writes += 1
            switch result {
            case .message(let text):
                s.text = text
                s.writtenAt = Date()
                s.skipReason = nil
            case .skip:
                s.text = nil
                s.writtenAt = Date()
                s.skipReason = "nothing"
            case .failed:
                // Keep an earlier message if there is one; try again next time.
                if s.text == nil { s.skipReason = "offline" }
            }
            state = s
        }
        schedule(s, companion: companion)
    }

    /// The Face ID lock went on or off: word the waiting notification to match.
    static func lockChanged(companion: Companion) {
        guard !DemoMode.isOn, state.companionID == companion.id else { return }
        schedule(state, companion: companion)
    }

    private static func schedule(_ s: State, companion: Companion) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [notificationID])
        guard let slot = s.slot, let text = s.text, slot > Date() else { return }
        let content = UNMutableNotificationContent()
        content.title = companion.name
        content.body = AppLock.shared.isOn ? String(localized: "Sent you a message") : text
        content.sound = .default
        content.threadIdentifier = "checkin"
        content.userInfo = [Notifier.checkInKey: kind, "text": text,
                            "slot": slot.timeIntervalSince1970, "companion": companion.id]
        let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: slot)
        let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
        center.add(UNNotificationRequest(identifier: notificationID, content: content, trigger: trigger))
    }

    /// For Settings: what tomorrow's (or today's) check-in looks like now.
    static func statusLine(settings: BotSettings, companion: Companion, now: Date = Date()) -> String {
        let slot = nextSlot(minutes: settings.checkInMinutes, after: now)
        let s = state
        let when = Calendar.current.isDateInToday(slot)
            ? String(localized: "today at \(slot.formatted(date: .omitted, time: .shortened))")
            : String(localized: "tomorrow at \(slot.formatted(date: .omitted, time: .shortened))")
        guard s.slot == slot else {
            return String(localized: "Next one \(when). \(companion.name) writes it in the hours before.")
        }
        switch s.skipReason {
        case "nothing": return String(localized: "\(companion.name) has nothing new to say, so it's skipping \(when). It looks again closer to the time.")
        case "chatted": return String(localized: "You've just talked, so \(companion.name) is skipping \(when).")
        case "paused": return String(localized: "Paused: you didn't open the last \(pauseAfterIgnored). Opening the app starts them again.")
        default: break
        }
        if s.text != nil { return String(localized: "\(companion.name) has written the one for \(when).") }
        return String(localized: "Next one \(when). \(companion.name) writes it in the hours before.")
    }

    // MARK: - Writing

    enum Result: Equatable { case message(String), skip, failed }

    private static func write(companion: Companion, todos: TodoStore, device: DeviceStore?, history: [BotMessage],
                              auth: AuthService, at slot: Date, now: Date) async -> Result {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "EEEE yyyy-MM-dd HH:mm"
        var system = ChatStore.systemPrompt(companion, todos: todos, device: device, canReact: false, now: slot)
        system += "\n\n" + instructions(sendAt: f.string(from: slot))

        var messages: [[String: Any]] = [["role": "system", "content": system]]
        let recent = history.filter { $0.error == nil && !$0.raw.isEmpty && $0.call == nil }.suffix(12)
        for m in recent {
            messages.append(["role": m.role == .user ? "user" : "assistant", "content": m.forModel])
        }
        messages.append(["role": "user", "content": "[daily check-in]"])

        let body: [String: Any] = [
            "model": "lumina-flash",
            "messages": messages,
            "stream": false,
            "temperature": 0.7,
            "max_tokens": 300,
            "reasoning_effort": "low",
            // What Lumina remembers (MemoryStore): read only, so nothing
            // from this request is saved. Off when the account turned memory off.
            "memory": ChatMemory.read.bodyValue ?? false
        ]
        do {
            let token = try await auth.validAccessToken()
            let data = try await LuminaAPI.request("POST", "api/chat", body: body, token: token, timeout: 90)
            let json = LuminaAPI.json(data)
            let choices = json["choices"] as? [[String: Any]]
            let raw = ((choices?.first?["message"] as? [String: Any])?["content"] as? String) ?? ""
            return clean(raw)
        } catch {
            return .failed
        }
    }

    /// The model's answer as a message, or skip.
    static func clean(_ raw: String) -> Result {
        var text = ActionParser.visible(raw)
        text = Natural.tidy(text).trimmingCharacters(in: .whitespacesAndNewlines)
        text = text.trimmingCharacters(in: CharacterSet(charactersIn: "\"“”"))
        let bare = text.uppercased().trimmingCharacters(in: .punctuationCharacters.union(.whitespaces))
        if bare.isEmpty || bare == "SKIP" || bare.hasPrefix("SKIP") || text.count < 8 { return .skip }
        // One message, not an essay: keep the first lines that fit.
        text = text.replacingOccurrences(of: "\n\n", with: "\n")
        if text.count > maxChars {
            var cut = String(text.prefix(maxChars))
            if let end = cut.lastIndex(where: { ".!?…".contains($0) }) { cut = String(cut[...end]) }
            text = cut
        }
        return .message(text)
    }

    static func instructions(sendAt: String) -> String {
        """
        Right now you're not answering a message. The app is about to send your daily check-in: one message you text them first, unprompted, at \(sendAt). It shows on their lock screen in your name, so it has to be worth their attention.

        Write it only when you have something specific to say, in this order of preference:
        1. A follow-up on something they told you before (what Lumina remembers about them above, or the recent chat): ask how it went, or nudge it along.
        2. Something on their list that's overdue or due that day, or a clash or a busy stretch on their calendar.
        3. A small, warm, specific thought tied to what you know about them.

        Rules: one or two short sentences, like a friend's text, in the language they usually text you in. End with something easy to answer. Use what you actually know; never invent plans, events or feelings. No "just checking in", no greeting on its own, no generic motivation, no questions you've asked in the last few days. Don't mention that this is a scheduled or automatic message. No markers of any kind, no emoji unless that's how you two text.

        If you have nothing specific and useful to say, reply with exactly SKIP and nothing else. Skipping a day is better than a message that feels like spam.
        """
    }

    // MARK: - Background refresh

    /// Called once at launch, before the app finishes launching.
    nonisolated static func registerBackgroundTask() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: taskID, using: nil) { task in
            guard let task = task as? BGAppRefreshTask else { task.setTaskCompleted(success: false); return }
            let work = Task { @MainActor in
                await runInBackground()
                task.setTaskCompleted(success: true)
            }
            task.expirationHandler = { work.cancel() }
        }
    }

    /// Ask iOS for a refresh in the hours before the check-in. iOS decides
    /// when (it learns when you use the app), so this is a best effort.
    static func scheduleBackgroundRefresh(before slot: Date) {
        guard !DemoMode.isOn else { return }
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: taskID)
        let req = BGAppRefreshTaskRequest(identifier: taskID)
        req.earliestBeginDate = max(Date().addingTimeInterval(15 * 60), slot.addingTimeInterval(-3 * 3600))
        try? BGTaskScheduler.shared.submit(req)
    }

    private static func runInBackground() async {
        // The app's own stores when it's running; otherwise read-only ones.
        // Chats are encrypted while the phone is locked, so they may read
        // as empty here: the companion then writes from memory and the list.
        let settings = live.settings ?? BotSettings()
        let companions = live.companions ?? CompanionStore()
        let todos = live.todos ?? TodoStore()
        let auth = live.auth ?? AuthService()
        let device = live.device ?? DeviceStore()
        await refresh(settings: settings, companion: companions.active, todos: todos, chat: live.chat,
                      device: device, auth: auth)
    }
}
