import UIKit
import UserNotifications
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        if connectionOptions.notificationResponse != nil { SlatePublishPlugin.deliverAlert(open: true) }
        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = SlateViewController()
        window?.makeKeyAndVisible()

        for context in connectionOptions.urlContexts { SlateInboxPlugin.receive(context.url) }   // opened from a share sheet while the app was closed
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts { SlateInboxPlugin.receive(context.url) }
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
