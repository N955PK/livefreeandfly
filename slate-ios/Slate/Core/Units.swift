import Foundation

/// Metric or imperial, and the words and numbers for each. Everything is stored in metres, °C, bar, and kilograms.
struct Units {
    var metric: Bool

    static let feetPerMetre = 3.28084
    static let psiPerBar = 14.5038
    static let cubicFeetPerLitre = 1 / 28.3168
    static let poundsPerKilo = 2.20462

    var depthUnit: String { metric ? "m" : "ft" }
    var tempUnit: String { metric ? "°C" : "°F" }
    var pressureUnit: String { metric ? "bar" : "psi" }

    func depthValue(_ m: Double) -> Double { metric ? m : m * Units.feetPerMetre }
    func depthMetres(_ x: Double) -> Double { metric ? x : x / Units.feetPerMetre }
    func tempValue(_ c: Double) -> Double { metric ? c : c * 9 / 5 + 32 }
    func tempCelsius(_ x: Double) -> Double { metric ? x : (x - 32) * 5 / 9 }
    func pressureValue(_ b: Double) -> Double { metric ? b : b * Units.psiPerBar }

    func depth(_ m: Double?, decimals: Int = 1) -> String {
        guard let m = m else { return "–" }
        return metric ? "\(Units.fixed(m, decimals)) m" : "\(Int(depthValue(m).rounded())) ft"
    }

    func temperature(_ c: Double?) -> String {
        guard let c = c else { return "–" }
        return metric ? "\(Units.fixed(c, 1)) °C" : "\(Int(tempValue(c).rounded())) °F"
    }

    func pressure(_ b: Double?) -> String {
        guard let b = b else { return "–" }
        return "\(Int(pressureValue(b).rounded())) \(pressureUnit)"
    }

    /// Litres per minute, or cubic feet per minute.
    func breathing(_ litres: Double?) -> String {
        guard let l = litres else { return "–" }
        return metric ? "\(Units.fixed(l, 1)) L/min" : "\(Units.fixed(l * Units.cubicFeetPerLitre, 2)) cu ft/min"
    }

    /// A rounded number with a fixed count of decimals, for a stable display.
    static func fixed(_ x: Double, _ decimals: Int) -> String {
        String(format: "%.\(decimals)f", x)
    }

    /// 49 min, or 1h 05m.
    static func minutes(_ m: Double?) -> String {
        guard let m = m else { return "–" }
        let t = Int(m.rounded()), h = t / 60, mm = t % 60
        return h > 0 ? "\(h)h \(String(format: "%02d", mm))m" : "\(mm) min"
    }
}
