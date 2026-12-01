import XCTest

final class DownloadTests: XCTestCase {
    func testSaveFromMobileSafari() {
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.activate()
        let link = safari.webViews.links.matching(NSPredicate(format: "label CONTAINS %@", "保存 MP4")).firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 20), safari.debugDescription)
        link.tap()
        // The first download may prompt for confirmation. Subsequent downloads can go straight to Files.
        let names = NSPredicate(format: "label IN %@", ["Download", "下载", "下載"])
        let button = safari.buttons.matching(names).firstMatch
        if button.waitForExistence(timeout: 5) && button.isHittable { button.tap() }
    }
}
