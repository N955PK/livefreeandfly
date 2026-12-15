import CoreLocation
import Capacitor

/// Where the phone is, for the emergency numbers where you are and for choosing a dive's site on the map near you.
/// Asked for only when the person taps for it, or once they have allowed it. The position stays on the phone.
@objc(SlateWherePlugin)
public class SlateWherePlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "SlateWherePlugin"
    public let jsName = "SlateWhere"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "here", returnType: CAPPluginReturnPromise)
    ]

    private var manager: CLLocationManager?
    private var waiting: [CAPPluginCall] = []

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

    public func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        guard !waiting.isEmpty else { return }
        switch state(m.authorizationStatus) {
        case "allowed": m.requestLocation()
        case "denied": finish(nil)
        default: return
        }
    }

    public func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if let p = locations.last { finish(p) }
    }

    public func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        finish(nil)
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
