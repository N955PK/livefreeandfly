import CoreLocation
import Capacitor

/// Where the phone is, for the emergency numbers where you are and for choosing a dive's site on the map near you.
/// Asked for only when the person taps for it, or once they have allowed it. The position stays on the phone.
/// While a map is showing, and only once allowed, `watch` follows the phone and sends each new position as `here`.
@objc(SlateWherePlugin)
public class SlateWherePlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "SlateWherePlugin"
    public let jsName = "SlateWhere"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "here", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "watch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unwatch", returnType: CAPPluginReturnPromise)
    ]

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
