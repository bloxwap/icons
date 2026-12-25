import XCTest

@MainActor
final class DecodeTests: XCTestCase {
    func testAllIconsDecodeAndThemeChanges() throws {
        let app = XCUIApplication(bundleIdentifier: "host.exp.Exponent")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        if springboard.buttons["Open"].waitForExistence(timeout: 3) {
            springboard.buttons["Open"].tap()
        }
        app.activate()
        if app.buttons["Continue"].waitForExistence(timeout: 3) {
            app.buttons["Continue"].tap()
        }
        let result = app.staticTexts["decode-result"]
        XCTAssertTrue(result.waitForExistence(timeout: 40), app.debugDescription)
        let total = app.staticTexts["decode-total"].label
        XCTAssertGreaterThan(Int(total) ?? 0, 0)
        let expected = "\(total)/\(total) decoded · 0 errors"
        let complete = NSPredicate(format: "label == %@", expected)
        expectation(for: complete, evaluatedWith: result)
        waitForExpectations(timeout: 30)

        let switchTheme = app.buttons["Switch theme"]
        XCTAssertTrue(switchTheme.waitForExistence(timeout: 10), app.debugDescription)
        if !switchTheme.isHittable {
            // Expo Go can leave its developer sheet over the running gallery.
            // Dismiss it via the heading above the sheet when visible, falling back to the top bar.
            let heading = app.staticTexts["Bloxwap icons"]
            if heading.exists && heading.isHittable {
                heading.tap()
            } else {
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
            }
        }
        expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: switchTheme)
        waitForExpectations(timeout: 10)

        let theme = app.staticTexts["theme-result"]
        XCTAssertTrue(theme.waitForExistence(timeout: 5), app.debugDescription)
        if theme.label == "Light theme" {
            switchTheme.tap()
            expectation(for: NSPredicate(format: "label == %@", "Dark theme"), evaluatedWith: theme)
            waitForExpectations(timeout: 5)
        }
        addTeardownBlock {
            await MainActor.run {
                let teardownApp = XCUIApplication(bundleIdentifier: "host.exp.Exponent")
                let teardownTheme = teardownApp.staticTexts["theme-result"]
                let teardownSwitch = teardownApp.buttons["Switch theme"]
                if teardownTheme.exists && teardownTheme.label != "Dark theme" && teardownSwitch.exists && teardownSwitch.isHittable {
                    teardownSwitch.tap()
                    let restored = XCTNSPredicateExpectation(
                        predicate: NSPredicate(format: "label == %@", "Dark theme"),
                        object: teardownTheme
                    )
                    _ = XCTWaiter.wait(for: [restored], timeout: 5)
                }
            }
        }

        XCTAssertEqual(theme.label, "Dark theme")
        let dark = XCTAttachment(screenshot: app.screenshot())
        dark.name = "icons-dark"
        dark.lifetime = .keepAlways
        add(dark)
        switchTheme.tap()
        expectation(for: NSPredicate(format: "label == %@", "Light theme"), evaluatedWith: theme)
        waitForExpectations(timeout: 5)
        XCTAssertEqual(result.label, expected)
        let light = XCTAttachment(screenshot: app.screenshot())
        light.name = "icons-light"
        light.lifetime = .keepAlways
        add(light)
    }
}
