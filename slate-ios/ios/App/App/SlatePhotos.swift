import Foundation
import UIKit
import ImageIO
import CryptoKit
import Capacitor

/// Dive photos, one JPEG file each, named by a hash of its bytes. The same photo is the same file on every device, and a
/// dive holds only that name, so the logbook stays small however many photos it has. Files live in the app's own
/// storage. With iCloud sync on, a copy also goes to the app's iCloud space, outside Documents so it stays out of sight
/// in Files, and other devices fetch it from there.
enum PhotoStore {
    static let queue = DispatchQueue(label: "org.livefreeandfly.slate.photos")
    /// The size a photo is kept at: sharp on any iPhone screen, about half a megabyte.
    static let longSide = 2048
    static let quality: CGFloat = 0.85

    static var local: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("Photos", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    /// The photos folder in iCloud, or nil when iCloud is off for Slate.
    static var cloud: URL? {
        let fm = FileManager.default
        guard fm.ubiquityIdentityToken != nil, let base = fm.url(forUbiquityContainerIdentifier: nil) else { return nil }
        let dir = base.appendingPathComponent("Photos", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    static func valid(_ id: String) -> Bool {
        id.count == 64 && id.allSatisfy { "0123456789abcdef".contains($0) }
    }

    static func file(_ id: String) -> URL { local.appendingPathComponent(id + ".jpg") }

    static func name(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    /// Keeps JPEG bytes and returns their name. The same photo saved twice is one file.
    static func save(_ data: Data) throws -> String {
        let id = name(data)
        let url = file(id)
        if !FileManager.default.fileExists(atPath: url.path) { try data.write(to: url, options: .atomic) }
        return id
    }

    /// The image as a JPEG, upright, its long side at most `side` pixels, without its metadata (location included).
    static func jpeg(_ source: CGImageSource, side: Int, quality: CGFloat) -> Data? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: side,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete,
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image).jpegData(compressionQuality: quality)
    }

    /// iCloud's copy of a photo: "here" once this device holds it, "away" while it is only in iCloud, "none" if iCloud has no copy.
    static func cloudState(_ url: URL) -> String {
        var u = url
        u.removeAllCachedResourceValues()
        if let v = try? u.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]), let s = v.ubiquitousItemDownloadingStatus {
            // a photo's bytes never change, so an older copy is the same photo
            return s == .notDownloaded ? "away" : "here"
        }
        if FileManager.default.fileExists(atPath: url.path) { return "here" }
        let stub = url.deletingLastPathComponent().appendingPathComponent("." + url.lastPathComponent + ".icloud")
        return FileManager.default.fileExists(atPath: stub.path) ? "away" : "none"
    }
}

@objc(SlatePhotosPlugin)
public class SlatePhotosPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SlatePhotosPlugin"
    public let jsName = "SlatePhotos"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "paths", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "upload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prune", returnType: CAPPluginReturnPromise)
    ]

    private func ids(_ call: CAPPluginCall, _ key: String = "ids") -> [String] {
        (call.getArray(key, String.self) ?? []).filter(PhotoStore.valid)
    }

    /// Where each photo is on this device. One that is only in iCloud is fetched, and listed as waiting until it arrives.
    @objc func paths(_ call: CAPPluginCall) {
        let wanted = ids(call)
        PhotoStore.queue.async {
            let fm = FileManager.default
            var found: [String: String] = [:]
            var waiting: [String] = []
            let cloud = PhotoStore.cloud
            for id in wanted {
                let mine = PhotoStore.file(id)
                if fm.fileExists(atPath: mine.path) { found[id] = mine.path; continue }
                guard let cloud = cloud else { continue }
                let theirs = cloud.appendingPathComponent(id + ".jpg")
                switch PhotoStore.cloudState(theirs) {
                case "here":
                    var data: Data?
                    var problem: NSError?
                    NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: theirs, options: [], error: &problem) { at in
                        data = try? Data(contentsOf: at)
                    }
                    // kept only if it is the photo its name says it is
                    if let data = data, PhotoStore.name(data) == id, (try? data.write(to: mine, options: .atomic)) != nil {
                        found[id] = mine.path
                    } else {
                        waiting.append(id)
                    }
                case "away":
                    try? fm.startDownloadingUbiquitousItem(at: theirs)
                    waiting.append(id)
                default:
                    break   // on no device that has synced yet: a device that holds it uploads it when it next syncs
                }
            }
            call.resolve(["found": found, "waiting": waiting])
        }
    }

    /// Keeps a photo given as a data URL (one held inside the logbook until now, or one from a backup).
    @objc func save(_ call: CAPPluginCall) {
        guard let text = call.getString("data"), let comma = text.firstIndex(of: ","), text.hasPrefix("data:image/"),
              let data = Data(base64Encoded: String(text[text.index(after: comma)...])) else {
            call.reject("Not a photo")
            return
        }
        PhotoStore.queue.async {
            guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { call.reject("Not a photo"); return }
            // a JPEG is kept as it is, so the same photo saved on two devices gets the same name
            let isJpeg = text.hasPrefix("data:image/jpeg;") || text.hasPrefix("data:image/jpg;")
            guard let bytes = isJpeg ? data : PhotoStore.jpeg(source, side: PhotoStore.longSide, quality: PhotoStore.quality) else {
                call.reject("Not a photo")
                return
            }
            do {
                let id = try PhotoStore.save(bytes)
                call.resolve(["ref": "ph:" + id, "path": PhotoStore.file(id).path])
            } catch {
                call.reject("Could not save the photo")
            }
        }
    }

    /// A photo as a data URL, for sharing and for backups: as kept with no `max`, otherwise made smaller.
    @objc func read(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), PhotoStore.valid(id) else { call.reject("Not a photo"); return }
        let side = call.getInt("max") ?? 0
        let quality = CGFloat(call.getDouble("quality") ?? 0.82)
        PhotoStore.queue.async {
            guard let data = try? Data(contentsOf: PhotoStore.file(id)) else { call.reject("missing"); return }
            var out = data
            if side > 0 {
                guard let source = CGImageSourceCreateWithData(data as CFData, nil),
                      let smaller = PhotoStore.jpeg(source, side: side, quality: quality) else {
                    call.reject("Could not read the photo")
                    return
                }
                out = smaller
            }
            call.resolve(["data": "data:image/jpeg;base64," + out.base64EncodedString()])
        }
    }

    /// Copies photos this device holds into iCloud, skipping any iCloud already has.
    @objc func upload(_ call: CAPPluginCall) {
        let wanted = ids(call)
        PhotoStore.queue.async {
            guard let cloud = PhotoStore.cloud else { call.reject("iCloud is not available."); return }
            let fm = FileManager.default
            var sent = 0
            for id in wanted {
                let mine = PhotoStore.file(id), theirs = cloud.appendingPathComponent(id + ".jpg")
                guard fm.fileExists(atPath: mine.path), PhotoStore.cloudState(theirs) == "none" else { continue }
                // iCloud takes a file by moving it in, so a copy goes, dated now so a cleanup elsewhere waits for it
                let temp = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".jpg")
                do {
                    try fm.copyItem(at: mine, to: temp)
                    try fm.setAttributes([.modificationDate: Date()], ofItemAtPath: temp.path)
                    try fm.setUbiquitous(true, itemAt: temp, destinationURL: theirs)
                    sent += 1
                } catch {
                    try? fm.removeItem(at: temp)
                }
            }
            call.resolve(["sent": sent])
        }
    }

    /// Clears away photos no dive uses any more, once they have gone unused for `days` days. iCloud's copies too, with
    /// `cloud`, which the web app sends only when this logbook has just been joined with iCloud's, so `keep` covers every device.
    @objc func prune(_ call: CAPPluginCall) {
        let keep = Set(ids(call, "keep"))
        let days = max(7, call.getInt("days") ?? 30)
        let inCloud = call.getBool("cloud") ?? false
        // an empty list would mean every photo, which is never what a logbook with photos asks for
        guard !keep.isEmpty else { call.resolve(["removed": 0]); return }
        PhotoStore.queue.async {
            let fm = FileManager.default
            let before = Date().addingTimeInterval(-Double(days) * 86400)
            var removed = 0
            func old(_ url: URL) -> Bool {
                let date = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
                return (date ?? Date()) < before
            }
            func unused(_ name: String) -> Bool {
                guard name.hasSuffix(".jpg") else { return false }
                let id = String(name.dropLast(4))
                return PhotoStore.valid(id) && !keep.contains(id)
            }
            for name in (try? fm.contentsOfDirectory(atPath: PhotoStore.local.path)) ?? [] where unused(name) {
                let url = PhotoStore.local.appendingPathComponent(name)
                if old(url), (try? fm.removeItem(at: url)) != nil { removed += 1 }
            }
            if inCloud, let cloud = PhotoStore.cloud {
                for name in (try? fm.contentsOfDirectory(atPath: cloud.path)) ?? [] where unused(name) {
                    let url = cloud.appendingPathComponent(name)
                    guard old(url) else { continue }
                    var problem: NSError?
                    NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url, options: .forDeleting, error: &problem) { at in
                        if (try? fm.removeItem(at: at)) != nil { removed += 1 }
                    }
                }
            }
            call.resolve(["removed": removed])
        }
    }
}
