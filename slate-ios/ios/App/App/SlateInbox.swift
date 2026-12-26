import UIKit
import PhotosUI
import ImageIO
import UniformTypeIdentifiers
import Capacitor
import WebKit

/// Files shared into Slate from Files, iCloud Drive, Mail, or any share sheet ("Open in Slate"). The file is copied
/// into the app's temporary folder and handed to the web app, which imports it the same way as the Import button.
@objc(SlateInboxPlugin)
public class SlateInboxPlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate {
    public let identifier = "SlateInboxPlugin"
    public let jsName = "SlateInbox"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickDivePhotos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readDivePhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endDivePhotos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickProfilePhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "take", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tap", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pdf", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "theme", returnType: CAPPluginReturnPromise)
    ]

    private static var pending: [[String: String]] = []
    private static weak var current: SlateInboxPlugin?

    override public func load() {
        SlateInboxPlugin.current = self
    }

    private var photoCall: CAPPluginCall?
    private var selectingDive = false
    private var batchID = ""
    private var providers: [NSItemProvider] = []
    private var transfer: Progress?

    @objc func pickDivePhotos(_ call: CAPPluginCall) {
        presentPhotos(call, dive: true)
    }

    /// The single-selection Photos picker returns the selected image directly to the profile or certification editor.
    @objc func pickProfilePhoto(_ call: CAPPluginCall) {
        presentPhotos(call, dive: false)
    }

    private func presentPhotos(_ call: CAPPluginCall, dive: Bool) {
        DispatchQueue.main.async {
            guard self.photoCall == nil, let vc = self.bridge?.viewController,
                  vc.presentedViewController == nil else {
                call.reject("Could not open Photos")
                return
            }
            var config = PHPickerConfiguration()
            config.filter = .images
            config.selectionLimit = dive ? min(6, max(1, call.getInt("limit") ?? 6)) : 1
            if dive { config.selection = .ordered }
            self.selectingDive = dive
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            self.photoCall = call
            vc.view.endEditing(true)
            vc.present(picker, animated: true)
        }
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = photoCall else { return }
        photoCall = nil
        if selectingDive {
            selectingDive = false
            transfer?.cancel()
            providers = results.map { $0.itemProvider }
            batchID = UUID().uuidString
            call.resolve(["batch": batchID, "count": providers.count])
            return
        }
        guard let provider = results.first?.itemProvider else { call.resolve(); return }
        let maxSide: CGFloat = call.getBool("card") == true ? 2048 : 1600
        provider.loadObject(ofClass: UIImage.self) { object, _ in
            guard let image = object as? UIImage else { call.reject("Could not open photo"); return }
            // Bound the size sent across the bridge and discard metadata before cropping.
            let scale = min(1, maxSide / max(image.size.width, image.size.height))
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let frame = UIGraphicsImageRenderer(size: size, format: format).image { _ in
                image.draw(in: CGRect(origin: .zero, size: size))
            }
            guard let data = frame.jpegData(compressionQuality: 0.92) else {
                call.reject("Could not open photo")
                return
            }
            call.resolve(["photo": "data:image/jpeg;base64," + data.base64EncodedString()])
        }
    }

    // Photos can fetch an iCloud asset asynchronously. Keep each provider until
    // the user finishes or cancels, so a failed selection can be retried in place.
    @objc func readDivePhoto(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard call.getString("batch") == self.batchID, let index = call.getInt("index"),
                  self.providers.indices.contains(index) else {
                call.reject("Select the photos again")
                return
            }
            let provider = self.providers[index]
            // With `store`, the photo is kept full size as a file of its own and the dive gets its name. Without it (a web
            // app from before the photo store), a small copy comes back to be held inside the logbook.
            let store = call.getBool("store") ?? false
            self.transfer = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                // The provider's temporary URL expires when this callback returns.
                guard let url = url,
                      let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                      let data = store ? PhotoStore.jpeg(source, side: PhotoStore.longSide, quality: PhotoStore.quality)
                                       : PhotoStore.jpeg(source, side: 720, quality: 0.62) else {
                    call.reject("Could not load photo")
                    return
                }
                guard store else {
                    call.resolve(["photo": "data:image/jpeg;base64," + data.base64EncodedString()])
                    return
                }
                do {
                    let id = try PhotoStore.save(data)
                    call.resolve(["ref": "ph:" + id, "path": PhotoStore.file(id).path])
                } catch {
                    call.reject("Could not save photo")
                }
            }
        }
    }

    @objc func endDivePhotos(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if call.getString("batch") == self.batchID {
                self.transfer?.cancel()
                self.transfer = nil
                self.providers = []
                self.batchID = ""
            }
            call.resolve()
        }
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
        offer(data, name: name, call: call)
    }

    /// Writes the file to the temporary folder and opens the share sheet on it.
    private func offer(_ data: Data, name: String, call: CAPPluginCall) {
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
            guard let vc = self.bridge?.viewController else {
                call.reject("Could not open the share sheet")
                return
            }
            vc.view.endEditing(true)
            vc.present(sheet, animated: true)
        }
    }

    /// The logbook: a printable page made by the web app, one `.pg` section to a page, turned into a PDF and handed to the share sheet.
    @objc func pdf(_ call: CAPPluginCall) {
        guard let html = call.getString("html"), let name = call.getString("name") else {
            call.reject("Nothing to save.")
            return
        }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController?.view else {
                call.reject("Could not make the PDF.")
                return
            }
            SlatePDFMaker(html: html).make(in: host) { data in
                guard let data else {
                    call.reject("Could not make the PDF.")
                    return
                }
                self.offer(data, name: name, call: call)
            }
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

/// Lays the page out in a web view kept out of sight, captures each page, and draws the pages at print size: a page 96 CSS
/// pixels to the inch becomes 72 points to the inch, so Letter is 612 by 792 points and A4 595 by 842.
final class SlatePDFMaker: NSObject, WKNavigationDelegate {
    private static var making = Set<SlatePDFMaker>()   // kept alive until done
    private let html: String
    private var web: WKWebView?
    private var done: ((Data?) -> Void)?

    init(html: String) {
        self.html = html
    }

    func make(in host: UIView, done: @escaping (Data?) -> Void) {
        self.done = done
        SlatePDFMaker.making.insert(self)
        let web = WKWebView(frame: CGRect(x: -2000, y: 0, width: 816, height: 1056), configuration: WKWebViewConfiguration())
        web.navigationDelegate = self
        web.isUserInteractionEnabled = false
        host.insertSubview(web, at: 0)
        self.web = web
        web.loadHTMLString(html, baseURL: nil)
    }

    private func finish(_ data: Data?) {
        web?.removeFromSuperview()
        web = nil
        let done = self.done
        self.done = nil
        SlatePDFMaker.making.remove(self)
        done?(data)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(nil) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(nil) }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // every picture drawn and the fonts in, then where each page sits
        let js = """
        await document.fonts.ready;
        await Promise.all([...document.images].map(i => i.decode().catch(() => 0)));
        return JSON.stringify([...document.querySelectorAll('.pg')].map(e => { const r = e.getBoundingClientRect(); return [r.left + scrollX, r.top + scrollY, r.width, r.height]; }));
        """
        webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self else { return }
            guard case .success(let value) = result, let text = value as? String, let json = text.data(using: .utf8),
                  let list = try? JSONSerialization.jsonObject(with: json) as? [[Double]], !list.isEmpty else {
                self.finish(nil)
                return
            }
            self.capture(list.map { CGRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) }, into: [])
        }
    }

    private func capture(_ rects: [CGRect], into pages: [Data]) {
        guard let web else { return }
        guard let rect = rects.first else {
            finish(SlatePDFMaker.join(pages))
            return
        }
        let config = WKPDFConfiguration()
        config.rect = rect
        web.createPDF(configuration: config) { [weak self] result in
            guard let self else { return }
            guard case .success(let data) = result else {
                self.finish(nil)
                return
            }
            self.capture(Array(rects.dropFirst()), into: pages + [data])
        }
    }

    private static func join(_ pages: [Data]) -> Data? {
        let out = NSMutableData()
        var none = CGRect.zero
        guard let consumer = CGDataConsumer(data: out as CFMutableData), let ctx = CGContext(consumer: consumer, mediaBox: &none, nil) else { return nil }
        let k: CGFloat = 72.0 / 96.0
        for data in pages {
            guard let provider = CGDataProvider(data: data as CFData), let doc = CGPDFDocument(provider), let page = doc.page(at: 1) else { continue }
            let src = page.getBoxRect(.mediaBox)
            var box = CGRect(x: 0, y: 0, width: (src.width * k).rounded(), height: (src.height * k).rounded())
            ctx.beginPage(mediaBox: &box)
            ctx.scaleBy(x: box.width / src.width, y: box.height / src.height)
            ctx.translateBy(x: -src.minX, y: -src.minY)
            ctx.drawPDFPage(page)
            ctx.endPage()
        }
        ctx.closePDF()
        return out.length > 0 ? out as Data : nil
    }
}

/// The web view, with the sharing, Bluetooth, iCloud, location, buddy, and photo plugins added.
class SlateViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SlateInboxPlugin())
        bridge?.registerPluginInstance(SlateBLEPlugin())
        bridge?.registerPluginInstance(SlateCloudPlugin())
        bridge?.registerPluginInstance(SlateWherePlugin())
        bridge?.registerPluginInstance(SlatePublishPlugin())
        bridge?.registerPluginInstance(SlatePhotosPlugin())
        // the page coasts after a flick the way lists in other iPhone apps do
        webView?.scrollView.decelerationRate = .normal
        // the cover comes off once the page has loaded, with a moment for it to be drawn
        loading = webView?.observe(\.isLoading, options: [.new]) { [weak self] web, _ in
            guard !web.isLoading, let self else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in self?.uncover() }
        }
    }

    /* The launch screen stays up, as a cover over the page, until the page has drawn its own opening screen, which looks the same.
       Without it the empty web view shows for a moment in between, as a flash. */
    private var cover: UIView?
    private var loading: NSKeyValueObservation?

    override func viewDidLoad() {
        super.viewDidLoad()
        // Keep touches starting on the home indicator out of WKWebView. iOS still
        // owns its system gestures. Leave the bottom edge of the floating tabs usable.
        let homeEdge = UIView()
        homeEdge.translatesAutoresizingMaskIntoConstraints = false
        homeEdge.accessibilityElementsHidden = true
        view.addSubview(homeEdge)
        let edgeHeight = homeEdge.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: 10)
        edgeHeight.priority = .defaultHigh
        NSLayoutConstraint.activate([
            homeEdge.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            homeEdge.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            homeEdge.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            homeEdge.heightAnchor.constraint(greaterThanOrEqualToConstant: 0),
            edgeHeight
        ])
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
