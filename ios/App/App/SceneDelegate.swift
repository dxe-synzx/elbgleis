import UIKit

// SwiftUI owns the window, and a scene delegate that implements scene(_:openURLContexts:)
// would take URL delivery away from App.swift's .onOpenURL. Only the Home Screen quick actions live here.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        if let item = options.shortcutItem { AppViewController.open(item.type) }
    }

    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        AppViewController.open(shortcutItem.type)
        completionHandler(true)
    }
}
