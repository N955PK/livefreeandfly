import CoreLocation
import MapKit
import Capacitor

/// Where the phone is, for the emergency numbers where you are and for choosing a dive's site on the map near you.
/// Asked for only when the person taps for it, or once they have allowed it. The position stays on the phone.
/// While a map is showing, and only once allowed, `watch` follows the phone and sends each new position as `here`.
@objc(SlateWherePlugin)
public class SlateWherePlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "SlateWherePlugin"
    public let jsName = "SlateWhere"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "googleMaps", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "searchPlaces", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "satellite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "here", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "watch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unwatch", returnType: CAPPluginReturnPromise)
    ]

    /// Hand the coordinate directly to Google Maps, even when the web is unreachable.
    @objc func googleMaps(_ call: CAPPluginCall) {
        guard let point = call.getString("point"),
              point.range(of: #"^-?[0-9]{1,2}\.[0-9]{5},-?[0-9]{1,3}\.[0-9]{5}$"#, options: .regularExpression) != nil,
              let app = URL(string: "comgooglemaps://?center=\(point)&zoom=16&q=\(point)"),
              let web = URL(string: "https://www.google.com/maps/search/?api=1&query=\(point)") else {
            call.reject("Invalid map coordinates")
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(app, options: [:]) { opened in
                if opened { call.resolve(); return }
                UIApplication.shared.open(web, options: [:]) { ok in
                    if ok { call.resolve() } else { call.reject("Could not open Google Maps") }
                }
            }
        }
    }

    private var placeSearch: MKLocalSearch?

    @objc func searchPlaces(_ call: CAPPluginCall) {
        guard let query = call.getString("query"), !query.isEmpty else {
            call.reject("Enter a place")
            return
        }
        DispatchQueue.main.async {
            self.placeSearch?.cancel()
            let request = MKLocalSearch.Request()
            request.naturalLanguageQuery = query
            let search = MKLocalSearch(request: request)
            self.placeSearch = search
            search.start { [weak self, weak search] response, error in
                guard let self, let search, self.placeSearch === search else {
                    call.reject("Search changed")
                    return
                }
                self.placeSearch = nil
                if let error, (error as? MKError)?.code != .placemarkNotFound {
                    call.reject("Place search unavailable")
                    return
                }
                let places: [[String: Any]] = (response?.mapItems ?? []).prefix(6).compactMap { item in
                    let mark = item.placemark
                    guard let name = item.name, CLLocationCoordinate2DIsValid(mark.coordinate) else { return nil }
                    let detail = [mark.locality, mark.administrativeArea, mark.country]
                        .compactMap { $0 }.filter { $0 != name }.joined(separator: ", ")
                    return ["name": name, "detail": detail, "lat": mark.coordinate.latitude,
                            "lon": mark.coordinate.longitude]
                }
                call.resolve(["places": places])
            }
        }
    }

    private var imagery: MKMapSnapshotter?

    /// MapKit receives the viewport with a margin for panning. The web layer draws all pins locally.
    @objc func satellite(_ call: CAPPluginCall) {
        guard let lat = call.getDouble("lat"), let lon = call.getDouble("lon"),
              let span = call.getDouble("span"), let width = call.getDouble("width"),
              let height = call.getDouble("height"), (-79...79).contains(lat),
              (-180...180).contains(lon), span > 0, span < 90,
              (1...2048).contains(width), (1...2048).contains(height) else {
            call.reject("Invalid map area")
            return
        }
        DispatchQueue.main.async {
            self.imagery?.cancel()
            let center = MKMapPoint(CLLocationCoordinate2D(latitude: lat, longitude: lon))
            let units = MKMapRect.world.size.width * span / (360 * width)
            let options = MKMapSnapshotter.Options()
            options.mapType = .satellite
            options.size = CGSize(width: width, height: height)
            // Limit the padded image to about two megapixels on large screens.
            options.scale = min(UIScreen.main.scale, min(1.5, CGFloat(sqrt(2_000_000 / (width * height)))))
            // Explore's projection center sits 52 points above the middle of the map.
            options.mapRect = MKMapRect(x: center.x - width / 2 * units,
                                        y: center.y - (height / 2 - 52) * units,
                                        width: width * units, height: height * units)
            let job = MKMapSnapshotter(options: options)
            self.imagery = job
            job.start { [weak self, weak job] result, _ in
                guard let self, let job, self.imagery === job else {
                    call.reject("Map changed")
                    return
                }
                self.imagery = nil
                guard let image = result?.image else {
                    call.reject("Satellite unavailable")
                    return
                }
                DispatchQueue.global(qos: .userInitiated).async {
                    guard let data = image.jpegData(compressionQuality: 0.86) else {
                        call.reject("Satellite unavailable")
                        return
                    }
                    call.resolve(["jpeg": data.base64EncodedString()])
                }
            }
        }
    }

    private var manager: CLLocationManager?
    private var permission: [CAPPluginCall] = []
    private var waiting: [CAPPluginCall] = []
    private var watching = false

    private func locator() -> CLLocationManager {
        if let m = manager { return m }
        let m = CLLocationManager()
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager = m
        return m
    }

    private func state(_ s: CLAuthorizationStatus) -> String {
        switch s {
        case .authorizedAlways, .authorizedWhenInUse: return "allowed"
        case .denied, .restricted: return "denied"
        default: return "ask"
        }
    }

    /// Whether Slate may use the location, without asking.
    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["state": self.state(self.locator().authorizationStatus)]) }
    }

    /// Setup only asks for permission. Leave the first fix to the feature that needs it.
    @objc func authorize(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let m = self.locator()
            let current = self.state(m.authorizationStatus)
            guard current == "ask" else {
                call.resolve(["state": current])
                return
            }
            self.permission.append(call)
            if self.permission.count == 1 { m.requestWhenInUseAuthorization() }
        }
    }

    /// Where the phone is now, asking the person first if they have not been asked.
    @objc func here(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let m = self.locator()
            self.waiting.append(call)
            switch self.state(m.authorizationStatus) {
            case "allowed": m.requestLocation()
            case "denied": self.finish(nil)
            default: m.requestWhenInUseAuthorization()
            }
        }
    }

    /// Follows the phone while a map shows it; never asks for permission itself.
    @objc func watch(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let m = self.locator()
            self.watching = true
            if self.state(m.authorizationStatus) == "allowed" {
                m.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
                m.distanceFilter = 10
                m.startUpdatingLocation()
            }
            call.resolve()
        }
    }

    @objc func unwatch(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.watching = false
            if let m = self.manager {
                m.stopUpdatingLocation()
                m.desiredAccuracy = kCLLocationAccuracyHundredMeters
                m.distanceFilter = kCLDistanceFilterNone
            }
            call.resolve()
        }
    }

    public func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        let current = state(m.authorizationStatus)
        if current != "ask" {
            for call in permission { call.resolve(["state": current]) }
            permission.removeAll()
        }
        if watching && current == "allowed" { m.startUpdatingLocation() }
        guard !waiting.isEmpty else { return }
        switch state(m.authorizationStatus) {
        case "allowed": m.requestLocation()
        case "denied": finish(nil)
        default: return
        }
    }

    public func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let p = locations.last else { return }
        if watching { notifyListeners("here", data: ["lat": p.coordinate.latitude, "lon": p.coordinate.longitude]) }
        if !waiting.isEmpty { finish(p) }
    }

    public func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        if !waiting.isEmpty { finish(nil) }
    }

    private func finish(_ p: CLLocation?) {
        let calls = waiting
        waiting = []
        for c in calls {
            if let p = p {
                c.resolve(["lat": p.coordinate.latitude, "lon": p.coordinate.longitude])
            } else {
                c.reject("Location is not available.")
            }
        }
    }
}
