import XCTest

final class DownloadTests: XCTestCase {
    func testSaveFromMobileSafari() {
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.activate()
        let tip = safari.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "View Bookmarks")).firstMatch
        if tip.exists {
            let close = safari.buttons.matching(NSPredicate(format: "label IN %@", ["Close", "Dismiss", "Got It"])).firstMatch
            if close.exists && close.isHittable { close.tap() }
        }
        let sound = safari.webViews.buttons["播放回放音效"]
        guard sound.waitForExistence(timeout: 25), sound.isHittable else {
            return XCTFail("Replay audio control missing. " + safari.debugDescription)
        }
        sound.tap()
        let play = safari.webViews.buttons["播放已下载的 MP4"]
        guard play.waitForExistence(timeout: 40), play.isHittable else {
            return XCTFail("No audible replay waveform after native tap. " + safari.debugDescription)
        }
        play.tap()
        let played = safari.webViews.buttons["已验证下载视频播放"]
        guard played.waitForExistence(timeout: 55) else {
            return XCTFail("Saved movie did not advance with an enabled audio track. " + safari.debugDescription)
        }
        let link = safari.webViews.links.matching(NSPredicate(format: "label CONTAINS %@", "保存 MP4")).firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 20), safari.debugDescription)
        XCTAssertTrue(link.isHittable, safari.debugDescription)
        link.tap()
        // The first download may prompt for confirmation. Subsequent downloads can go straight to Files.
        let names = NSPredicate(format: "label IN %@", ["Download", "下载", "下載"])
        let button = safari.buttons.matching(names).firstMatch
        if button.waitForExistence(timeout: 5) && button.isHittable { button.tap() }
    }
}
