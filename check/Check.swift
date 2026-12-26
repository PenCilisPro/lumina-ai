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
        rest(4)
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

    func testPhotos() {
        start("chat", theme: "midnight")
        shot("1-chat")
        let bar = box
        plus.tap(); rest(1.5); shot("2-menu")
        row("Photos", "รูปภาพ").tap()
        check("the panel opens", library.waitForExistence(timeout: 15))
        see(); rest(3); shot("3-photos")
        try? app.debugDescription.write(toFile: "\(out)/tree.txt", atomically: true, encoding: .utf8)
        let up = box
        say("message box \(bar) -> \(up), screen \(app.frame), all photos \(library.frame)")
        check("the chat stays and the message box moves up", up.minY < bar.minY - 100, up)
        let all = photos
        say("photos found: \(all.count) \(all.map { "\($0.label) \($0.frame)" })")
        guard all.count > 2 else { check("photos show", false, all.count); done("photos"); return }
        press(all[0]); until(chips == 1); press(all[1]); until(chips == 2)
        check("two photos join the message", chips == 2, chips)
        check("the clock stays", clock); shot("4-two-ticked")
        app.buttons["Remove"].firstMatch.tap(); rest(2)
        check("✕ takes one out", chips == 1, chips)
        shot("5-one-removed")
        // Untick the other one in the panel.
        press(all[1]); until(chips == 0)
        check("unticking takes it out", chips == 0, chips)
        press(all[0]); until(chips == 1)
        check("ticking again puts it back", chips == 1, chips)
        library.tap(); rest(5); shot("6-library")
app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 36, dy: 142)).tap(); rest(3); shot("7-back")
        check("the panel is still there after the library", library.exists)
        check("and so is the photo", chips == 1, chips)
        // The keyboard and back.
        field.tap(); rest(3); shot("8-keyboard")
        check("the keyboard is up", app.keyboards.count > 0)
        check("the panel gave way", !library.exists)
        let typing = box
        say("message box: panel \(up.maxY) keyboard \(typing.maxY)")
        plus.tap(); rest(2); shot("9-menu-again")
        row("Photos").tap(); see(); rest(2); shot("10-photos-again")
        check("the panel is back", library.exists)
        check("the photo is still ticked", chips == 1, chips)
        say("message box: panel again \(box.maxY)")
        check("the keyboard went", app.keyboards.count == 0 || !app.keyboards.firstMatch.isHittable)
        // Put it away by tapping the chat.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap(); rest(2); shot("11-closed")
        check("a tap on the chat closes it", !library.exists)
        check("the message box is back down", abs(box.maxY - bar.maxY) < 4, box)
        done("photos")
    }

    func testCamera() {
        start("chat", theme: "midnight")
        plus.tap(); rest(1.5)
        row("Camera", "กล้อง").tap(); rest(3); shot("camera-midnight")
        let shutter = app.buttons["Take photo"].firstMatch
        check("the camera opens in the panel", shutter.exists)
        shutter.tap(); until(chips == 1)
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
        plus.tap(); rest(1.5); row("Photos").tap(); see(); rest(2); shot("photos-light")
        shut.tap(); rest(1.5); plus.tap(); rest(1.5); row("Camera").tap(); rest(3); shot("camera-light")
        start("chat", theme: "midnight", thai: true)
        plus.tap(); rest(1.5); shot("menu-thai")
        row("รูปภาพ").tap(); see(); rest(2); shot("photos-thai")
        start("attach-camera-off", theme: "midnight")
        plus.tap(); rest(1.5); row("Camera").tap(); rest(3); shot("camera-off")
        start("attach-camera-off", theme: "light", thai: true)
        plus.tap(); rest(1.5); row("กล้อง").tap(); rest(3); shot("camera-off-thai")
        done("looks")
    }

    /// Slow enough to watch: recorded, to see that nothing jumps.
    func testMoves() {
        start("chat", theme: "midnight")
        plus.tap(); rest(1.5); row("Photos").tap(); see()
        field.tap(); rest(2.5)
        plus.tap(); rest(1.5); row("Photos").tap(); rest(3)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap(); rest(2)
    }

    func testCall() {
        start("call", theme: "midnight")
        shot("call-1")
        let end = row("End", "End call")
        check("the call is on", end.exists)
        field.tap(); rest(2.5); shot("call-2-keyboard")
        app.typeText("what about dessert"); rest(1.5); shot("call-3-typed")
        app.buttons.matching(NSPredicate(format: "label == 'Send'")).allElementsBoundByIndex.first { $0.isHittable }?.tap(); rest(1.5); shot("call-4-sent")
        check("it's in the chat", app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'what about dessert'")).count + app.textViews.matching(NSPredicate(format: "value CONTAINS 'what about dessert'")).count > 0)
        check("the call goes on", end.exists)
        start("call", theme: "light")
        plus.tap(); rest(1.5); shot("call-5-menu")
        _ = row("Camera").waitForExistence(timeout: 30)
        row("Camera").tap(); rest(3)
        let shutter = app.buttons["Take photo"].firstMatch
        check("the camera opens on a call", shutter.exists)
        shutter.tap(); until(chips == 1); rest(1)
        check("a photo joins it", chips == 1, chips)
        shot("call-6-camera")
        shut.tap(); rest(2); shot("call-7-photo-waiting")
        check("closing the panel keeps the photo and the call", chips == 1 && end.exists)
        plus.tap(); rest(1.5); row("Photos").tap(); see(); rest(2); shot("call-8-photos")
        check("photos open on a call", library.exists)
        app.buttons.matching(NSPredicate(format: "label == 'Send'")).allElementsBoundByIndex.first { $0.isHittable }?.tap(); rest(2); shot("call-9-photo-sent")
        check("the photo went", chips == 0, chips)
        check("and the panel closed", !library.exists)
        check("the call is still on", end.exists)
        end.tap(); rest(2); shot("call-10-ended")
        start("call", theme: "midnight", thai: true); shot("call-thai")
        done("call")
    }

    /// The + menu on a call, again and again: does it always open?
    func testCallMenu() {
        for (n, theme) in ["light", "midnight", "light"].enumerated() {
            start("call", theme: theme)
            shot("menu-\(n)-a-before")
            let open = Date()
            plus.tap(); rest(1); shot("menu-\(n)-b-after")
            let there = row("Camera").waitForExistence(timeout: 30)
            say("run \(n) \(theme): menu \(there) after \(Date().timeIntervalSince(open)) s")
            rest(1); shot("menu-\(n)-c-later")
            check("the menu opens (\(n))", there)
            guard there else { continue }
            row("Photos").tap(); see(); shot("menu-\(n)-d-photos")
            check("photos open on a call (\(n))", library.exists)
        }
        done("menu")
    }

    /// Killed while typing on a call, opened again, + tapped: what is on the screen?
    func again(_ tag: String, keyboard: Bool, sends: Bool, second: String) {
        start("call", theme: "midnight")
        if keyboard {
            field.tap(); rest(2); app.typeText("what about dessert"); rest(1)
            if sends { app.buttons.matching(NSPredicate(format: "label == 'Send'")).allElementsBoundByIndex.first { $0.isHittable }?.tap(); rest(1.5) }
        }
        shot("\(tag)-0-first")
        start("call", theme: second)
        for i in 1...3 { shot("\(tag)-1-before-\(i)"); rest(1) }
        write("\(tag)-before", app.debugDescription)
        say("\(tag): app state \(app.state.rawValue), + there \(plus.exists)")
        plus.tap(); shot("\(tag)-2-tapped-0")
        for i in 1...4 { rest(1); shot("\(tag)-2-tapped-\(i)") }
        write("\(tag)-after", app.debugDescription)
        let there = row("Camera").waitForExistence(timeout: 15)
        say("\(tag): menu \(there), app state \(app.state.rawValue)")
        shot("\(tag)-3-later")
        if !there {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap(); rest(2); shot("\(tag)-4-tap-away")
            XCUIDevice.shared.press(.home); rest(2); app.activate(); rest(3); shot("\(tag)-5-back")
            say("\(tag): after leaving and coming back, + there \(plus.exists)")
        }
    }
    func write(_ name: String, _ text: String) { try? text.write(toFile: "\(out)/\(name).txt", atomically: true, encoding: .utf8) }
    func testAgain() {
        again("a-sent", keyboard: true, sends: true, second: "light")
        again("b-dark", keyboard: true, sends: true, second: "midnight")
        again("c-typed", keyboard: true, sends: false, second: "light")
        again("d-quiet", keyboard: false, sends: false, second: "light")
        done("again")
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
    func testBar() {
        for v in ["b", "a", "none"] {
            for theme in ["midnight", "light"] {
                extra = ["-try.bar", v]
                start("chat", theme: theme)
                let before = clock
                plus.tap(); rest(1.5); row("Photos").tap(); see(); rest(1)
                let open = clock
                shot("bar-\(v)-\(theme)")
                say("\(v) \(theme): clock before \(before), with photos \(open), chips \(chips)")
                photos.first?.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap(); until(chips == 1)
                say("\(v) \(theme): a photo joins \(chips)"); shot("bar-\(v)-\(theme)-ticked")
            }
        }
        extra = []
        done("bar")
    }

    /// + tapped the instant a call is on the screen, right after the app opens.
    func testFast() {
        for n in 0..<4 {
            app = XCUIApplication(bundleIdentifier: env["BUNDLE"]!)
            app.launchArguments = ["-LuminaDemo", "YES", bot ? "-BotScreen" : "-LuminaScreen", "call", "-set.theme", "light"]
            app.launch()
            plus.tap()
            shot("fast-\(n)-0")
            var there = row("Camera").waitForExistence(timeout: 15)
            shot("fast-\(n)-1")
            say("fast \(n): menu \(there), clock \(clock)")
            if !there {
                rest(10); shot("fast-\(n)-2-waited")
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap(); rest(2); shot("fast-\(n)-3-tap-away")
                say("fast \(n): after a tap, + there \(plus.exists), clock \(clock)")
                XCUIDevice.shared.press(.home); rest(2); app.activate(); rest(3); shot("fast-\(n)-4-back")
                plus.tap(); there = row("Camera").waitForExistence(timeout: 15); shot("fast-\(n)-5-again")
                say("fast \(n): after leaving and coming back, menu \(there)")
            }
        }
        done("fast")
    }

    /// The exact steps that once ended on a black screen, with what comes after.
    func testBlack() {
        for n in 0..<3 {
            start("call", theme: "midnight")
            field.tap(); rest(2.5); app.typeText("what about dessert"); rest(1.5)
            app.buttons.matching(NSPredicate(format: "label == 'Send'")).allElementsBoundByIndex.first { $0.isHittable }?.tap(); rest(1.5)
            start("call", theme: "light")
            plus.tap()
            for i in 0..<5 { shot("black-\(n)-\(i)"); say("black \(n).\(i): clock \(clock)"); rest(1.5) }
            let there = row("Camera").waitForExistence(timeout: 10)
            say("black \(n): menu \(there), + there \(plus.exists), clock \(clock)")
            if !there {
                write("black-\(n)", app.debugDescription)
                plus.tap(); let now = row("Camera").waitForExistence(timeout: 20); shot("black-\(n)-second-tap")
                say("black \(n): a second tap, menu \(now), clock \(clock)")
            }
        }
        done("black")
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
        shut.tap(); rest(1.5)
        start("code-talk", theme: "midnight"); shot("code-talk")
        done("code")
    }
}
