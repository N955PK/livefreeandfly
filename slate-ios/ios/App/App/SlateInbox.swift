import UIKit
import Capacitor

/// Files shared into Slate from Files, iCloud Drive, Mail, or any share sheet ("Open in Slate"). The file is copied
/// into the app's temporary folder and handed to the web app, which imports it the same way as the Import button.
@objc(SlateInboxPlugin)
public class SlateInboxPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SlateInboxPlugin"
    public let jsName = "SlateInbox"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "take", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tap", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "theme", returnType: CAPPluginReturnPromise)
    ]

    private static var pending: [[String: String]] = []
    private static weak var current: SlateInboxPlugin?

    override public func load() {
        SlateInboxPlugin.current = self
    }

    /// Hands the web app the files waiting for it, and forgets them.
    @objc func take(_ call: CAPPluginCall) {
        let files = SlateInboxPlugin.pending
        SlateInboxPlugin.pending = []
        call.resolve(["files": files])
    }

    /// A small tap under the finger, as the system controls give.
    @objc func tap(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            switch call.getString("kind") ?? "light" {
            case "select": UISelectionFeedbackGenerator().selectionChanged()
            case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
            case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            case "soft": UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.7)
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
        }
        call.resolve()
    }

    /// Hands a file to the share sheet, where the person picks Files, iCloud Drive, Google Drive, AirDrop, Mail, or any other app.
    @objc func share(_ call: CAPPluginCall) {
        // text for a logbook file, or base64 for a picture
        let picture = call.getString("base64").flatMap { Data(base64Encoded: $0) }
        guard let name = call.getString("name"), let data = picture ?? call.getString("text").map({ Data($0.utf8) }) else {
            call.reject("Nothing to save.")
            return
        }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("slate-export", isDirectory: true)
        let url = folder.appendingPathComponent(name.replacingOccurrences(of: "/", with: "-"))
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
        } catch {
            call.reject("Could not prepare the file.")
            return
        }
        DispatchQueue.main.async {
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.completionWithItemsHandler = { _, done, _, _ in call.resolve(["done": done]) }
            self.bridge?.viewController?.present(sheet, animated: true)
        }
    }

    /// Keeps the app's window in step with the theme chosen inside Slate, so the keyboard, the share sheet and the colour
    /// behind the page when it is pulled past its end all match it.
    @objc func theme(_ call: CAPPluginCall) {
        let mode = call.getString("mode") ?? "auto"
        let hex = call.getString("bg") ?? ""
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else { return }
            let style: UIUserInterfaceStyle = mode == "dark" ? .dark : mode == "light" ? .light : .unspecified
            vc.overrideUserInterfaceStyle = style
            vc.view.window?.overrideUserInterfaceStyle = style
            if let color = SlateInboxPlugin.color(hex) {
                vc.view.backgroundColor = color
                vc.view.window?.backgroundColor = color
                self.bridge?.webView?.backgroundColor = color
                self.bridge?.webView?.scrollView.backgroundColor = color
            }
        }
        call.resolve()
    }

    private static func color(_ hex: String) -> UIColor? {
        var text = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("#") { text.removeFirst() }
        if text.count == 3 { text = text.map { "\($0)\($0)" }.joined() }
        guard text.count == 6, let value = UInt32(text, radix: 16) else { return nil }
        return UIColor(red: CGFloat((value >> 16) & 255) / 255, green: CGFloat((value >> 8) & 255) / 255, blue: CGFloat(value & 255) / 255, alpha: 1)
    }

    /// Called when the system opens a file in Slate.
    static func receive(_ url: URL) {
        guard url.isFileURL else { return }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("slate-inbox", isDirectory: true)
        let dest = folder.appendingPathComponent(UUID().uuidString, isDirectory: true).appendingPathComponent(url.lastPathComponent)
        do {
            try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: url, to: dest)
        } catch {
            return
        }
        pending.append(["name": url.lastPathComponent, "path": dest.path])
        current?.notifyListeners("fileOpened", data: [:])
    }
}

/// The web view, with the sharing, Bluetooth, and iCloud plugins added.
class SlateViewController: CAPBridgeViewController {
    private func textSizeScript(for category: UIContentSizeCategory) -> String {
        let traits = UITraitCollection(preferredContentSizeCategory: category)
        let scale = min(2, UIFontMetrics(forTextStyle: .body).scaledValue(for: 17, compatibleWith: traits) / 17)
        return """
        document.documentElement.style.setProperty('--text-scale', '\(scale)');
        document.documentElement.toggleAttribute('data-large-text', \(scale >= 1.2));
        window.dispatchEvent(new Event('resize'));
        """
    }

    @objc private func textSizeDidChange(_ notification: Notification) {
        let category = notification.userInfo?[UIContentSizeCategory.newValueUserInfoKey] as? UIContentSizeCategory
            ?? UIApplication.shared.preferredContentSizeCategory
        webView?.evaluateJavaScript(textSizeScript(for: category))
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SlateInboxPlugin())
        bridge?.registerPluginInstance(SlateBLEPlugin())
        bridge?.registerPluginInstance(SlateCloudPlugin())
        // the page coasts after a flick the way lists in other iPhone apps do
        webView?.scrollView.decelerationRate = .normal
        // the cover comes off once the page has loaded, with a moment for it to be drawn
        loading = webView?.observe(\.isLoading, options: [.new]) { [weak self] web, _ in
            guard !web.isLoading, let self else { return }
            web.evaluateJavaScript(self.textSizeScript(for: self.traitCollection.preferredContentSizeCategory))
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in self?.uncover() }
        }
    }

    /* The launch screen stays up, as a cover over the page, until the page has drawn its own opening screen, which looks the same.
       Without it the empty web view shows for a moment in between, as a flash. */
    private var cover: UIView?
    private var loading: NSKeyValueObservation?

    override func viewDidLoad() {
        super.viewDidLoad()
        NotificationCenter.default.addObserver(
            self, selector: #selector(textSizeDidChange(_:)),
            name: UIContentSizeCategory.didChangeNotification, object: nil
        )
        guard let launch = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()?.view else { return }
        launch.frame = view.bounds
        launch.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        launch.isUserInteractionEnabled = false
        view.addSubview(launch)
        cover = launch
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.uncover() }   // whatever happens, it does not stay
    }

    private func uncover() {
        guard let launch = cover else { return }
        cover = nil
        loading = nil
        UIView.animate(withDuration: 0.2, animations: { launch.alpha = 0 }) { _ in launch.removeFromSuperview() }
    }
}
