import Foundation
import Capacitor

/// Keeps the logbook in the app's own iCloud space, so every device signed in to the same Apple account sees the same
/// dives. The space belongs to Slate and to the person's iCloud; nothing goes anywhere else. This side only moves text:
/// the web app decides how two copies of the logbook are joined.
@objc(SlateCloudPlugin)
public class SlateCloudPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SlateCloudPlugin"
    public let jsName = "SlateCloud"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise)
    ]

    private static let fileName = "Slate logbook.json"
    /// Finding the iCloud folder and waiting for a download can take seconds, so none of it runs on the main thread.
    private let queue = DispatchQueue(label: "org.livefreeandfly.slate.cloud")
    private var query: NSMetadataQuery?
    /// What the last read handed to the web app besides the logbook file itself. A write clears away only these, so a
    /// copy that arrived in between is still there for the next read.
    private var readVersions: [NSFileVersion] = []
    private var readExtras: [(url: URL, modified: Date?)] = []

    /// The folder in iCloud, or nil when the person is not signed in to iCloud or has iCloud Drive off for Slate.
    private func folder() -> URL? {
        let fm = FileManager.default
        guard fm.ubiquityIdentityToken != nil, let base = fm.url(forUbiquityContainerIdentifier: nil) else { return nil }
        let docs = base.appendingPathComponent("Documents", isDirectory: true)
        try? fm.createDirectory(at: docs, withIntermediateDirectories: true)
        return docs
    }

    @objc func info(_ call: CAPPluginCall) {
        queue.async {
            let ok = self.folder() != nil
            if ok { self.watch() }
            call.resolve(["available": ok])
        }
    }

    /// "current" when this device holds the newest copy, "stale" when it holds an older one, "none" when it holds nothing yet.
    private func state(_ url: URL) -> String {
        var u = url
        u.removeAllCachedResourceValues()
        guard let v = try? u.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]), let s = v.ubiquitousItemDownloadingStatus else {
            // not handed to iCloud yet: a file this device has only just made
            return FileManager.default.fileExists(atPath: url.path) ? "current" : "none"
        }
        if s == .current { return "current" }
        return s == .downloaded ? "stale" : "none"
    }

    private func modified(_ url: URL) -> Date? {
        var u = url
        u.removeAllCachedResourceValues()
        return (try? u.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
    }

    /// Every copy of the logbook iCloud holds: the file, the versions iCloud kept when two devices saved at once, and
    /// any second file iCloud made for the same reason. Fails, and so changes nothing, when a copy cannot be fetched.
    @objc func read(_ call: CAPPluginCall) {
        queue.async {
            guard let dir = self.folder() else {
                call.reject("iCloud is not available.")
                return
            }
            self.watch()
            let fm = FileManager.default
            do {
                var files: [URL] = []
                for name in try fm.contentsOfDirectory(atPath: dir.path) {
                    // a file that has not been downloaded can show as a hidden ".name.icloud" stand-in
                    var real = name
                    if name.hasPrefix(".") && name.hasSuffix(".icloud") { real = String(name.dropFirst().dropLast(7)) }
                    guard real.hasSuffix(".json"), !real.hasPrefix(".") else { continue }
                    let url = dir.appendingPathComponent(real)
                    if !files.contains(url) { files.append(url) }
                }
                for url in files where self.state(url) != "current" {
                    try? fm.startDownloadingUbiquitousItem(at: url)
                }
                // wait for the newest copies; with no connection an older copy this device already holds will do
                let patience = Date().addingTimeInterval(6), limit = Date().addingTimeInterval(20)
                while true {
                    let states = files.map { self.state($0) }
                    if !states.contains(where: { $0 != "current" }) { break }
                    if Date() > patience && !states.contains("none") { break }
                    if Date() > limit {
                        call.reject("iCloud has not delivered the logbook yet.")
                        return
                    }
                    Thread.sleep(forTimeInterval: 0.3)
                }
                var texts: [String] = []
                var versions: [NSFileVersion] = []
                var extras: [(url: URL, modified: Date?)] = []
                for url in files {
                    var problem: NSError?
                    var text: String?
                    NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: url, options: [], error: &problem) { at in
                        text = (try? Data(contentsOf: at)).flatMap { String(data: $0, encoding: .utf8) }
                    }
                    if let problem = problem { throw problem }
                    guard let got = text else { throw CocoaError(.fileReadCorruptFile) }
                    texts.append(got)
                    if url.lastPathComponent != SlateCloudPlugin.fileName { extras.append((url, self.modified(url))) }
                    for version in NSFileVersion.unresolvedConflictVersionsOfItem(at: url) ?? [] {
                        guard let other = (try? Data(contentsOf: version.url)).flatMap({ String(data: $0, encoding: .utf8) }) else {
                            throw CocoaError(.fileReadCorruptFile)
                        }
                        texts.append(other)
                        versions.append(version)
                    }
                }
                self.readVersions = versions
                self.readExtras = extras
                call.resolve(["texts": texts])
            } catch {
                call.reject("Could not read the logbook in iCloud.", nil, error)
            }
        }
    }

    /// Saves the joined logbook, then clears away the other copies the last read handed over, since they are now part of it.
    @objc func write(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else {
            call.reject("Nothing to save.")
            return
        }
        queue.async {
            guard let dir = self.folder() else {
                call.reject("iCloud is not available.")
                return
            }
            let url = dir.appendingPathComponent(SlateCloudPlugin.fileName)
            var problem: NSError?
            var failure: Error?
            NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url, options: .forReplacing, error: &problem) { at in
                do { try Data(text.utf8).write(to: at, options: .atomic) } catch { failure = error }
            }
            if let error = problem ?? failure {
                call.reject("Could not save the logbook to iCloud.", nil, error)
                return
            }
            for version in self.readVersions {
                version.isResolved = true
                try? version.remove()
            }
            for extra in self.readExtras where self.modified(extra.url) == extra.modified {
                var ignored: NSError?
                NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: extra.url, options: .forDeleting, error: &ignored) { at in
                    try? FileManager.default.removeItem(at: at)
                }
            }
            self.readVersions = []
            self.readExtras = []
            call.resolve()
        }
    }

    /// Tells the web app when the logbook in iCloud changes, which is how a dive logged on another device arrives.
    private func watch() {
        DispatchQueue.main.async {
            guard self.query == nil else { return }
            let q = NSMetadataQuery()
            q.searchScopes = [NSMetadataQueryUbiquitousDocumentsScope]
            q.predicate = NSPredicate(format: "%K LIKE '*.json'", NSMetadataItemFSNameKey)
            let center = NotificationCenter.default
            for name in [Notification.Name.NSMetadataQueryDidFinishGathering, Notification.Name.NSMetadataQueryDidUpdate] {
                center.addObserver(self, selector: #selector(self.changed), name: name, object: q)
            }
            self.query = q
            q.start()
        }
    }

    @objc private func changed() {
        notifyListeners("changed", data: [:])
    }
}
