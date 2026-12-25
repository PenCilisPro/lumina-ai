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

    func start(_ screen: String, theme: String, thai: Bool = false) {
        continueAfterFailure = true
        app = XCUIApplication(bundleIdentifier: env["BUNDLE"]!)
        app.launchArguments = ["-LuminaDemo", "YES", bot ? "-BotScreen" : "-LuminaScreen", screen, "-set.theme", theme]
        if thai { app.launchArguments += ["-AppleLanguages", "(th)", "-AppleLocale", "th_TH"] }
        app.launch()
        rest(4)
    }
    var plus: XCUIElement { app.buttons.matching(NSPredicate(format: "label IN %@", ["Add photos and files", "เพิ่มรูปภาพและไฟล์"])).firstMatch }
    var shut: XCUIElement { app.buttons.matching(NSPredicate(format: "label IN %@", ["Close", "ปิด"])).firstMatch }
    var library: XCUIElement { app.buttons["All photos"].firstMatch }
    var field: XCUIElement {
        let v = app.textViews.firstMatch
        return v.exists ? v : app.textFields.firstMatch
    }
    var chips: Int { app.buttons.matching(identifier: "Remove").count }
    func row(_ names: String...) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label IN %@", names)).firstMatch }
    var photos: [XCUIElement] {
        app.images.matching(NSPredicate(format: "label CONTAINS[c] 'Photo' OR label CONTAINS '20'")).allElementsBoundByIndex.filter { $0.frame.minY > 400 && $0.frame.height > 60 }
    }

    func done(_ name: String) { try? log.joined(separator: "\n").write(toFile: "\(out)/\(name).txt", atomically: true, encoding: .utf8) }

    func testPhotos() {
        start("chat", theme: "midnight")
        shot("1-chat")
        let bar = field.frame
        plus.tap(); rest(1.5); shot("2-menu")
        row("Photos", "รูปภาพ").tap()
        check("the panel opens", library.waitForExistence(timeout: 15))
        rest(4); shot("3-photos")
        try? app.debugDescription.write(toFile: "\(out)/tree.txt", atomically: true, encoding: .utf8)
        let up = field.frame
        say("message box \(bar) -> \(up), screen \(app.frame), all photos \(library.frame)")
        check("the chat stays and the message box moves up", up.minY < bar.minY - 100, up)
        let all = photos
        say("photos found: \(all.count) \(all.map { "\($0.label) \($0.frame)" })")
        guard all.count > 2 else { check("photos show", false, all.count); done("photos"); return }
        all[0].tap(); rest(2.5); all[1].tap(); rest(2.5)
        check("two photos join the message", chips == 2, chips)
        shot("4-two-ticked")
        app.buttons["Remove"].firstMatch.tap(); rest(2)
        check("✕ takes one out", chips == 1, chips)
        shot("5-one-removed")
        // Untick the other one in the panel.
        photos[1].tap(); rest(2)
        check("unticking takes it out", chips == 0, chips)
        photos[0].tap(); rest(2.5)
        check("ticking again puts it back", chips == 1, chips)
        library.tap(); rest(5); shot("6-library")
        let cancel = app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "Close", "close"])).allElementsBoundByIndex.first { $0.frame.minY < 300 && $0.isHittable }
        cancel?.tap(); rest(3); shot("7-back")
        check("the panel is still there after the library", library.exists)
        check("and so is the photo", chips == 1, chips)
        // The keyboard and back.
        field.tap(); rest(3); shot("8-keyboard")
        check("the keyboard is up", app.keyboards.count > 0)
        check("the panel gave way", !library.exists)
        let typing = field.frame
        say("message box: panel \(up.maxY) keyboard \(typing.maxY)")
        plus.tap(); rest(2); shot("9-menu-again")
        row("Photos").tap(); rest(4); shot("10-photos-again")
        check("the panel is back", library.exists)
        check("the photo is still ticked", chips == 1, chips)
        say("message box: panel again \(field.frame.maxY)")
        check("the keyboard went", app.keyboards.count == 0 || !app.keyboards.firstMatch.isHittable)
        // Put it away by tapping the chat.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap(); rest(2); shot("11-closed")
        check("a tap on the chat closes it", !library.exists)
        check("the message box is back down", abs(field.frame.maxY - bar.maxY) < 90, field.frame)
        done("photos")
    }

    func testCamera() {
        start("chat", theme: "midnight")
        plus.tap(); rest(1.5)
        row("Camera", "กล้อง").tap(); rest(3); shot("camera-midnight")
        let shutter = app.buttons["Take photo"].firstMatch
        check("the camera opens in the panel", shutter.exists)
        shutter.tap(); rest(2)
        check("a photo joins the message", chips == 1, chips)
        for _ in 0..<3 { shutter.tap(); rest(2) }
        check("up to four", chips == 4, chips)
        check("then the button rests", !shutter.isEnabled)
        shot("camera-four")
        app.buttons["Remove"].firstMatch.tap(); rest(1.5)
        check("removing one frees it", shutter.isEnabled && chips == 3, chips)
        shut.tap(); rest(2); shot("camera-closed")
        check("+ closes the panel", !shutter.exists)
        done("camera")
    }

    func testLooks() {
        start("chat", theme: "light")
        plus.tap(); rest(1.5); row("Photos").tap(); rest(6); shot("photos-light")
        shut.tap(); rest(1.5); plus.tap(); rest(1.5); row("Camera").tap(); rest(3); shot("camera-light")
        start("chat", theme: "midnight", thai: true)
        plus.tap(); rest(1.5); shot("menu-thai")
        row("รูปภาพ").tap(); rest(6); shot("photos-thai")
        start("attach-camera-off", theme: "midnight")
        plus.tap(); rest(1.5); row("Camera").tap(); rest(3); shot("camera-off")
        start("attach-camera-off", theme: "light", thai: true)
        plus.tap(); rest(1.5); row("กล้อง").tap(); rest(3); shot("camera-off-thai")
        done("looks")
    }

    /// Slow enough to watch: recorded, to see that nothing jumps.
    func testMoves() {
        start("chat", theme: "midnight")
        plus.tap(); rest(1.5); row("Photos").tap(); rest(4)
        field.tap(); rest(2.5)
        plus.tap(); rest(1.5); row("Photos").tap(); rest(3)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap(); rest(2)
    }

    /// Lumina Code, main app only.
    func testCode() throws {
        try XCTSkipIf(bot)
        start("code", theme: "midnight")
        let add = app.buttons.matching(NSPredicate(format: "label == 'Add photos and files'")).allElementsBoundByIndex.first { $0.isHittable }
        add?.tap(); rest(2); shot("code-menu")
        app.buttons.matching(NSPredicate(format: "label == 'Photos'")).allElementsBoundByIndex.first { $0.isHittable }?.tap()
        rest(5); shot("code-photos")
        check("the panel opens in Code", library.exists)
        done("code")
    }
}
