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
        let play = safari.webViews.buttons["播放已下载的 MP4"]
        XCTAssertTrue(play.waitForExistence(timeout: 25), "Playback control missing. " + safari.debugDescription)
        XCTAssertTrue(play.isHittable, "Playback control covered. " + safari.debugDescription)
        play.tap()
        let played = safari.webViews.buttons["已验证下载视频播放"]
        XCTAssertTrue(played.waitForExistence(timeout: 50), "Movie did not advance. " + safari.debugDescription)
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
