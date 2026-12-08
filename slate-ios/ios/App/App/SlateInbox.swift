import UIKit
import Capacitor
import UniformTypeIdentifiers

/// Files shared into Slate from Files, iCloud Drive, Mail, or any share sheet ("Open in Slate"). The file is copied
/// into the app's temporary folder and handed to the web app, which imports it the same way as the Import button.
@objc(SlateInboxPlugin)
public class SlateInboxPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "SlateInboxPlugin"
    public let jsName = "SlateInbox"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "take", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tap", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "theme", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "backupPick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "backupInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "backupWrite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "backupForget", returnType: CAPPluginReturnPromise)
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

    // MARK: Automatic backup

    /// The person picks a folder once, in iCloud Drive or anywhere else Files can reach. The app keeps a bookmark to it, which
    /// carries the right to write there later without asking again, and saves a backup into it whenever the logbook changes.
    private static let backupKey = "slateBackupFolder"
    private static let backupPrefix = "Slate backup "
    private var picking: CAPPluginCall?

    private func backupFolder() -> URL? {
        guard let mark = UserDefaults.standard.data(forKey: SlateInboxPlugin.backupKey) else { return nil }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: mark, bookmarkDataIsStale: &stale) else { return nil }
        if stale, url.startAccessingSecurityScopedResource() {
            if let fresh = try? url.bookmarkData() { UserDefaults.standard.set(fresh, forKey: SlateInboxPlugin.backupKey) }
            url.stopAccessingSecurityScopedResource()
        }
        return url
    }

    private static func folderName(_ url: URL) -> String {
        return FileManager.default.displayName(atPath: url.path)
    }

    @objc func backupPick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController else {
                call.reject("Could not open the folder list.")
                return
            }
            self.picking?.resolve(["name": ""])
            self.picking = call
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [UTType.folder])
            picker.delegate = self
            picker.allowsMultipleSelection = false
            host.present(picker, animated: true)
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = picking else { return }
        picking = nil
        guard let url = urls.first, url.startAccessingSecurityScopedResource() else {
            call.reject("Could not open that folder.")
            return
        }
        defer { url.stopAccessingSecurityScopedResource() }
        guard let mark = try? url.bookmarkData() else {
            call.reject("Could not remember that folder.")
            return
        }
        UserDefaults.standard.set(mark, forKey: SlateInboxPlugin.backupKey)
        call.resolve(["name": SlateInboxPlugin.folderName(url)])
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        picking?.resolve(["name": ""])
        picking = nil
    }

    @objc func backupInfo(_ call: CAPPluginCall) {
        call.resolve(["name": backupFolder().map { SlateInboxPlugin.folderName($0) } ?? ""])
    }

    @objc func backupForget(_ call: CAPPluginCall) {
        UserDefaults.standard.removeObject(forKey: SlateInboxPlugin.backupKey)
        call.resolve()
    }

    /// Writes one backup file into the chosen folder, then removes the oldest of Slate's own backups beyond the number to keep.
    @objc func backupWrite(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), let text = call.getString("text") else {
            call.reject("Nothing to save.")
            return
        }
        let keep = max(1, call.getInt("keep") ?? 10)
        DispatchQueue.global(qos: .utility).async {
            guard let folder = self.backupFolder() else {
                call.reject("No backup folder is chosen.")
                return
            }
            guard folder.startAccessingSecurityScopedResource() else {
                call.reject("Slate can no longer open the backup folder.")
                return
            }
            defer { folder.stopAccessingSecurityScopedResource() }
            let file = folder.appendingPathComponent(name.replacingOccurrences(of: "/", with: "-"))
            let data = Data(text.utf8)
            var written = false
            var coordination: NSError?
            NSFileCoordinator().coordinate(writingItemAt: file, options: .forReplacing, error: &coordination) { target in
                if (try? data.write(to: target, options: .atomic)) != nil {
                    written = true
                } else if (try? data.write(to: target)) != nil {
                    written = true
                }
            }
            guard written, coordination == nil else {
                call.reject("Could not save to the backup folder.")
                return
            }
            if let all = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) {
                let mine = all.filter { $0.lastPathComponent.hasPrefix(SlateInboxPlugin.backupPrefix) && $0.pathExtension == "json" }
                    .sorted { $0.lastPathComponent < $1.lastPathComponent }
                for old in mine.dropLast(keep) { try? FileManager.default.removeItem(at: old) }
            }
            call.resolve(["name": SlateInboxPlugin.folderName(folder)])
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
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SlateInboxPlugin())
        bridge?.registerPluginInstance(SlateBLEPlugin())
        bridge?.registerPluginInstance(SlateCloudPlugin())
        // the page coasts after a flick the way lists in other iPhone apps do
        webView?.scrollView.decelerationRate = .normal
    }
}
