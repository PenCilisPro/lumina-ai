import XCTest

/// Drives one of the iPhone apps' photo and camera panel with real taps.
final class Check: XCTestCase {
    let env = ProcessInfo.processInfo.environment
    var bot: Bool { env["WHICH"] == "bot" }
    var out: String { env["OUT"]! }
    var slow: Double { Double(env["SLOW"] ?? "1")! }
    var app: XCUIApplication!
    var log: [String] = []

    func say(_ s: String) { log.append(s); print("CHECK " + s) }
    func check(_ name: String, _ ok: Bool, _ got: Any = "") {
        say((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  got: \(got)"))
        if !ok { XCTFail(name) }
    }
    func shot(_ name: String) {
        let d = XCUIScreen.main.screenshot().pngRepresentation
        try? d.write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
    }
    func rest(_ s: Double) { Thread.sleep(forTimeInterval: s * slow) }

    var extra: [String] = []
    func start(_ screen: String, theme: String, thai: Bool = false) {
        continueAfterFailure = true
        app = XCUIApplication(bundleIdentifier: env["BUNDLE"]!)
        app.launchArguments = ["-LuminaDemo", "YES", bot ? "-BotScreen" : "-LuminaScreen", screen, "-set.theme", theme]
        if thai { app.launchArguments += ["-AppleLanguages", "(th)", "-AppleLocale", "th_TH"] }
        app.launchArguments += extra
        app.launch()
        rest(3)
    }
    var plus: XCUIElement { app.buttons.matching(NSPredicate(format: "label IN %@", ["Add photos and files", "เพิ่มรูปภาพและไฟล์"])).firstMatch }
    var shut: XCUIElement { app.buttons.matching(NSPredicate(format: "label IN %@", ["Close", "ปิด"])).firstMatch }
    var library: XCUIElement { app.buttons["All photos"].firstMatch }
    var field: XCUIElement {
        let all = app.textViews.allElementsBoundByIndex + app.textFields.allElementsBoundByIndex
        return all.first { $0.isHittable } ?? app.textFields.firstMatch
    }
    /// Where the message box is: its + (or ×) button.
    var box: CGRect { (shut.exists && shut.isHittable ? shut : plus).frame }
    func press(_ e: XCUIElement) { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    func until(_ what: @autoclosure () -> Bool, _ s: Double = 20) { let end = Date().addingTimeInterval(s); while !what(), Date() < end { Thread.sleep(forTimeInterval: 0.5) } }
    var chips: Int { app.buttons.matching(identifier: "Remove").count }
    func row(_ names: String...) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label IN %@", names)).firstMatch }
    var photos: [XCUIElement] {
        app.images.matching(NSPredicate(format: "label CONTAINS[c] 'Photo' OR label CONTAINS '20'")).allElementsBoundByIndex.filter { $0.frame.minY > 400 && $0.frame.height > 60 }
    }

    /// Waits for the photos, past Apple's one-time note about private access.
    func see() {
        until(photos.count > 2, 60)
        let ok = app.buttons["OK"].firstMatch
        if ok.waitForExistence(timeout: 6) { rest(1); shot("apple-note"); press(ok); rest(3) }
    }

    func done(_ name: String) { try? log.joined(separator: "\n").write(toFile: "\(out)/\(name).txt", atomically: true, encoding: .utf8) }

    func b(_ name: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label == %@", name)).allElementsBoundByIndex.first { $0.isHittable } ?? app.buttons[name].firstMatch }
    func has(_ text: String) -> Bool { app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", text)).allElementsBoundByIndex.contains { $0.isHittable } }
    func drag(_ from: CGVector, _ to: CGVector, _ hold: Double = 0.05) {
        app.coordinate(withNormalizedOffset: from).press(forDuration: hold, thenDragTo: app.coordinate(withNormalizedOffset: to))
    }
    func write(_ name: String, _ text: String) { try? text.write(toFile: "\(out)/\(name).txt", atomically: true, encoding: .utf8) }
    var slider: XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Effort'")).allElementsBoundByIndex.max { $0.frame.width < $1.frame.width } ?? app.otherElements["Effort"] }

    /// The message box, the model list and the + menu, in the chat.
    func testBox() {
        start("chat", theme: "midnight")
        let low = plus.frame
        field.tap(); rest(2); shot("box-1-typing")
        check("the keyboard is up", app.keyboards.count > 0)
        let chip = b("Model")
        check("the model's name shows in the open box", chip.exists && chip.isHittable)
        app.typeText("hello there"); rest(1); shot("box-2-typed")
        check("what's typed is in the box", (field.value as? String ?? "").contains("hello there"), field.value ?? "")
        chip.tap(); rest(1.5); shot("models-1")
        write("models-tree", app.debugDescription)
        let effortRow = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Effort'")).firstMatch
        check("the model list opens", effortRow.exists)
        // Lumina Bot has few enough models to show them all at once.
        if !bot { b("More models").tap(); rest(1); shot("models-2-more"); b("Back").tap(); rest(1) }
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Effort'")).firstMatch.tap(); rest(1); shot("models-3-effort")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ultra Brain'")).firstMatch.tap(); rest(1.5); shot("models-4-ultra")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.2)).tap(); rest(1.5); shot("models-5-closed")
        check("a tap outside closes it", !effortRow.exists)
        check("the words are still there", (field.value as? String ?? "").contains("hello there"), field.value ?? "")
        // Emptying the box lets it close again.
        field.tap(); rest(1.5)
        app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 12)); rest(0.5)
        if bot { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.47)).tap() } else { drag(CGVector(dx: 0.5, dy: 0.3), CGVector(dx: 0.5, dy: 0.9)) }
        rest(2); shot("box-3-rest")
        check("the box is one line again", abs(plus.frame.minY - low.minY) < 4, "\(plus.frame) \(low)")
        done("box")
    }

    func testMenu() {
        start("chat", theme: "light")
        plus.tap(); rest(1.5); shot("menu-1-light")
        write("menu-tree", app.debugDescription)
        for r in bot ? ["Camera", "Photos", "Files", "Plugins", "Lumina's screen"] : ["Camera", "Photos", "Files", "Plugins", "New Lumina Code session"] {
            check("the menu has \(r)", b(r).exists)
        }
        // The slider: a drag to the right end sets Ultra Brain and pulls no side panel out.
        let track = slider.frame
        say("slider \(track)")
        let y = (track.maxY - 14) / app.frame.height, w = app.frame.width
        drag(CGVector(dx: (track.minX + 20) / w, dy: y), CGVector(dx: (track.maxX - 6) / w, dy: y), 0.1); rest(1.5); shot("menu-2-ultra")
        say("effort now \(slider.value ?? "?")")
        check("the slider is at Ultra Brain", (slider.value as? String ?? "").contains("Ultra Brain") || has("Ultra Brain"), slider.value ?? "")
        check("no side panel came out", !has("Close sidebar") && !has("New companion"))
        b("Plugins").tap(); rest(3); shot("plugins-1")
        write("plugins-tree", app.debugDescription)
        check("the Plugins page opens", app.buttons["Shuffle"].exists)
        app.buttons["Shuffle"].firstMatch.tap(); rest(1); shot("plugins-2-shuffled")
        app.buttons["Pause"].firstMatch.tap(); rest(1)
        check("the chips pause", app.buttons["Play"].exists)
        press(b("Connected")); rest(1.5); shot("plugins-3-connected")
        press(b("All")); rest(1)
        app.swipeUp(); rest(1); shot("plugins-4-scrolled")
        press(search); rest(1.5); app.typeText("notion"); rest(1.5); shot("plugins-5-search")
        check("search finds Notion", has("Notion"))
        app.buttons["Close"].firstMatch.tap(); rest(2)
        check("the page closes", !app.buttons["Shuffle"].exists)
        // Photos still open from the new menu.
        plus.tap(); rest(1.5); b("Photos").tap()
        check("Photos opens the panel", library.waitForExistence(timeout: 20)); see(); shot("menu-3-photos")
        done("menu")
    }

    /// The Plugins page's search box; the chat behind it has text fields too.
    var search: XCUIElement { app.textFields.matching(NSPredicate(format: "placeholderValue CONTAINS 'plugins' OR label CONTAINS 'plugins'")).firstMatch }

    /// The Plugins page's rows under a finger.
    func testRows() {
        start("chat", theme: "midnight")
        plus.tap(); rest(1.5); b("Plugins").tap(); rest(3)
        app.buttons["Pause"].firstMatch.tap(); rest(1); shot("rows-1")
        let w = app.frame.width, h = app.frame.height
        let title: CGFloat = app.buttons["Shuffle"].firstMatch.frame.maxY
        var all: [(String, CGRect)] = []
        for e in app.buttons.allElementsBoundByIndex {
            let f = e.frame
            if abs(f.height - 44) < 3, f.midY > title, f.midY < title + 180, f.maxX > 0, f.minX < w, e.isHittable { all.append((e.label, f)) }
        }
        var ys: [CGFloat] = []
        for (_, f) in all where !ys.contains(where: { abs($0 - f.midY) < 6 }) { ys.append(f.midY) }
        ys.sort()
        // The chip nearest the middle of a row.
        func middle(_ y: CGFloat) -> String {
            var best = "", far: CGFloat = 9999
            for (name, f) in all where abs(f.midY - y) < 6 {
                let d = abs(f.midX - w / 2)
                if d < far { best = name; far = d }
            }
            return best
        }
        say("rows at \(ys)")
        check("three rows", ys.count == 3, ys)
        guard ys.count == 3 else { return done("rows") }
        func at(_ e: XCUIElement) -> CGFloat { e.frame.minX }
        func point(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate { app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y / h)) }
        let one = app.buttons[middle(ys[0])].firstMatch, two = app.buttons[middle(ys[1])].firstMatch
        let x1 = at(one), x2 = at(two), tabs = b("Connected").frame.minY
        // Held at the end, so it is a drag and not a flick.
        point(0.7, ys[0]).press(forDuration: 0.05, thenDragTo: point(0.45, ys[0]), withVelocity: .slow, thenHoldForDuration: 1)
        rest(1); shot("rows-2-dragged")
        let went = at(one) - x1
        check("a drag moves its row with the finger", went < -w * 0.15 && went > -w * 0.35, "\(went) of \(-w * 0.25)")
        check("the other rows stay", abs(at(two) - x2) < 2, at(two) - x2)
        check("the page doesn't move", abs(b("Connected").frame.minY - tabs) < 2)
        check("a drag opens nothing", app.buttons["Shuffle"].exists)
        let flickFrom = at(two)
        point(0.3, ys[1]).press(forDuration: 0.01, thenDragTo: point(0.7, ys[1]), withVelocity: .fast, thenHoldForDuration: 0)
        rest(3); shot("rows-3-flicked")
        check("a flick runs on past the finger", at(two) - flickFrom > w * 0.45 || at(two) < flickFrom, "\(at(two) - flickFrom)")
        for _ in 0..<6 { point(0.1, ys[2]).press(forDuration: 0.01, thenDragTo: point(0.95, ys[2]), withVelocity: .fast, thenHoldForDuration: 0) }
        rest(2); shot("rows-4-round")
        // Up and down still scrolls the page from on top of a row.
        point(0.5, ys[2]).press(forDuration: 0.05, thenDragTo: point(0.5, ys[0] - 70))
        rest(1.5); shot("rows-5-scrolled")
        check("the page scrolls from a row", b("Connected").frame.minY < tabs - 30, b("Connected").frame.minY - tabs)
        app.swipeDown(); rest(1.5)
        app.buttons["Play"].firstMatch.tap(); rest(1)
        let p: CGFloat = at(one)
        rest(3)
        let q: CGFloat = at(one)
        check("it drifts again", abs(p - q) > 8, p - q)
        point(0.5, ys[0]).tap(); rest(1.5); shot("rows-6-tapped")
        check("a tap still opens the app", !app.buttons["Shuffle"].exists)
        done("rows")
    }

    func testCall() {
        start("call", theme: "midnight")
        plus.tap(); rest(1.5); shot("call-1-menu")
        for r in ["Camera", "Photos", "Files", "Plugins"] { check("a call's menu has \(r)", b(r).exists) }
        check("and the slider", slider.exists)
        b("Photos").tap()
        check("Photos opens on a call", library.waitForExistence(timeout: 20)); see(); shot("call-2-photos")
        check("the call goes on", row("End", "End call").exists)
        done("call")
    }

    /// Main app: the sidebar, its gear, and Lumina Code's menu.
    func testMain() throws {
        try XCTSkipIf(bot)
        start("chat", theme: "midnight")
        drag(CGVector(dx: 0.2, dy: 0.4), CGVector(dx: 0.9, dy: 0.4)); rest(1.5); shot("side-1")
        let gear = b("Settings")
        check("the gear is there", gear.exists && gear.isHittable)
        // Swiping the sidebar away from on top of a chat: does that chat open?
        drag(CGVector(dx: 0.6, dy: 0.45), CGVector(dx: 0.02, dy: 0.45)); rest(2); shot("side-1b-swiped-away")
        check("swiping the sidebar away opens no chat", app.buttons.matching(NSPredicate(format: "label CONTAINS 'Debounce'")).allElementsBoundByIndex.contains { $0.isHittable && $0.frame.minX > 0 } || has("Debounce a search input"))
        drag(CGVector(dx: 0.2, dy: 0.4), CGVector(dx: 0.9, dy: 0.4)); rest(1.5)
        gear.tap(); rest(2); shot("side-2-settings")
        write("settings-tree", app.debugDescription)
        app.swipeUp(); app.swipeUp(); app.swipeUp(); rest(1); shot("side-3-settings-end")
        start("code", theme: "midnight")
        app.buttons.matching(NSPredicate(format: "label == 'Add photos and files'")).allElementsBoundByIndex.first { $0.isHittable }?.tap(); rest(1.5); shot("code-1-menu")
        check("Lumina Code has the same menu", b("Plugins").exists && b("Files").exists)
        b("Skills").tap(); rest(1); shot("code-2-skills")
        start("code-vm", theme: "light"); shot("code-3-vm-light")
        let screen = b("Show Lumina's screen"), new = b("New session")
        check("the screen button sits beside the new session one", screen.exists && new.exists && abs(screen.frame.midY - new.frame.midY) < 3 && screen.frame.maxX <= new.frame.minX + 4, "\(screen.frame) \(new.frame)")
        check("only one new session button", app.buttons.matching(NSPredicate(format: "label == 'New session'")).allElementsBoundByIndex.filter { $0.isHittable }.count == 1)
        screen.tap(); rest(2); shot("code-4-screen")
        done("main")
    }

    /// Lumina Bot: swiping to the companions, and replying by swiping left.
    func testBot() throws {
        try XCTSkipIf(!bot)
        start("chat", theme: "midnight")
        shot("bot-1-chat")
        var panel: Bool { let n = app.navigationBars["Companions"]; return n.exists && n.frame.minX > -60 }
        drag(CGVector(dx: 0.3, dy: 0.45), CGVector(dx: 0.95, dy: 0.46)); rest(1.5); shot("bot-2-swiped")
        write("companions-tree", app.debugDescription)
        check("a swipe right brings out the companions", panel)
        drag(CGVector(dx: 0.7, dy: 0.5), CGVector(dx: 0.05, dy: 0.5)); rest(1.5); shot("bot-3-back")
        check("a swipe left puts them away", !panel)
        check("and pick nobody new", has("Message Lumi") || (field.placeholderValue ?? "").contains("Lumi"), field.placeholderValue ?? "")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.45)).press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.45)), withVelocity: .slow, thenHoldForDuration: 0.6); rest(1.5)
        check("a small pull springs back", !panel); shot("bot-4-small-pull")
        drag(CGVector(dx: 0.3, dy: 0.3), CGVector(dx: 0.95, dy: 0.3)); rest(1.5)
        check("again, from a message", panel); shot("bot-4b-again")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap(); rest(1.5); shot("bot-4c-beside")
        check("a tap beside it closes it", !panel)
        // Up and down is still scrolling, and left is a reply.
        app.swipeDown(); rest(1); check("scrolling opens nothing", !panel)
        let theirs = app.staticTexts.allElementsBoundByIndex.filter { $0.isHittable && $0.frame.minX < 60 && $0.frame.minY > 150 && $0.frame.maxY < app.frame.height - 200 && $0.frame.width > 120 }
        say("companion bubbles \(theirs.count)")
        if let t = theirs.last {
            let y = t.frame.midY / app.frame.height
            drag(CGVector(dx: 0.6, dy: y), CGVector(dx: 0.2, dy: y), 0.05); rest(1.5); shot("bot-5-reply")
            write("reply-tree", app.debugDescription)
        }
        // A real tap on a card still picks it.
        start("chat", theme: "light")
        drag(CGVector(dx: 0.3, dy: 0.45), CGVector(dx: 0.95, dy: 0.46)); rest(1.5)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Nova'")).firstMatch.tap(); rest(2); shot("bot-6-nova")
        check("a tap picks a companion", !panel && (field.placeholderValue ?? "").contains("Nova"), field.placeholderValue ?? "")
        start("home", theme: "light")
        for t in ["Tasks", "Settings", "Bot"] { let e = b(t); check("the bar has \(t)", e.exists); press(e); rest(1.5); shot("bot-bar-\(t)") }
        done("bot")
    }

    /// The clock and battery stay while the photos are open: is anything drawn in that strip?
    var clock: Bool {
        guard let im = XCUIScreen.main.screenshot().image.cgImage,
              let strip = im.cropping(to: CGRect(x: im.width / 12, y: im.height / 45, width: im.width / 5, height: im.height / 45)) else { return false }
        var px = [UInt8](repeating: 0, count: strip.width * strip.height)
        let c = CGContext(data: &px, width: strip.width, height: strip.height, bitsPerComponent: 8, bytesPerRow: strip.width,
                          space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
        c?.draw(strip, in: CGRect(x: 0, y: 0, width: strip.width, height: strip.height))
        return Int(px.max() ?? 0) - Int(px.min() ?? 0) > 120
    }
}
