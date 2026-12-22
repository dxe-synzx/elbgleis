import SwiftUI
import Capacitor

class AppViewController: CAPBridgeViewController {
    private static weak var current: AppViewController?

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AppleMapPlugin())
        webView?.allowsBackForwardNavigationGestures = true
        Self.current = self
    }

    /// Schnellaktion vom Home-Bildschirm. Beim Kaltstart gibt es die Seite noch nicht, daher bis zu 12 Sekunden warten.
    static func open(_ key: String, tries: Int = 40) {
        guard key == "home" || key == "work", tries > 0 else { return }
        let retry = { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { open(key, tries: tries - 1) } }
        guard let web = current?.webView else { return retry() }
        web.evaluateJavaScript("!!document.querySelector('nav') && (location.hash = '#\(key)', true)") { done, _ in
            if done as? Bool != true { retry() }
        }
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        AppViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
