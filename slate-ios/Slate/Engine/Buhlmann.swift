import Foundation

/// The Bühlmann ZHL-16C decompression model with gradient factors, the oxygen clock (CNS and OTU), and the gas
/// helpers. This is a line-for-line port of the web app's engine so both apps give the same numbers; the tests
/// compare them against results the web app produced.
enum Buhlmann {
    static let surface = 1.01325
    static let waterVapour = 0.0627
    /// A ceiling at or below this depth, in metres, is not counted as decompression.
    static let decoMinimum = 1.0

    static let halfTimesN: [Double] = [5, 8, 12.5, 18.5, 27, 38.3, 54.3, 77, 109, 146, 187, 239, 305, 390, 498, 635]
    static let aN: [Double] = [1.1696, 1.0, 0.8618, 0.7562, 0.62, 0.5043, 0.441, 0.4, 0.375, 0.35, 0.3295, 0.3065, 0.2835, 0.261, 0.248, 0.2327]
    static let bN: [Double] = [0.5578, 0.6514, 0.7222, 0.7825, 0.8126, 0.8434, 0.8693, 0.891, 0.9092, 0.9222, 0.9319, 0.9403, 0.9477, 0.9544, 0.9602, 0.9653]
    static let halfTimesHe: [Double] = [1.88, 3.02, 4.72, 6.99, 10.21, 14.48, 20.53, 29.11, 41.2, 55.19, 70.69, 90.34, 115.29, 147.42, 188.24, 240.03]
    static let aHe: [Double] = [1.6189, 1.383, 1.1919, 1.0458, 0.922, 0.8205, 0.7305, 0.6502, 0.595, 0.5545, 0.5333, 0.5189, 0.5181, 0.5176, 0.5172, 0.5119]
    static let bHe: [Double] = [0.477, 0.5747, 0.6527, 0.7223, 0.7582, 0.7957, 0.8279, 0.8553, 0.8757, 0.8903, 0.8997, 0.9073, 0.9122, 0.9171, 0.9217, 0.9267]
    static let kN: [Double] = halfTimesN.map { M_LN2 / $0 }
    static let kHe: [Double] = halfTimesHe.map { M_LN2 / $0 }

    /// Bar of pressure per metre of water.
    static func perMetre(fresh: Bool) -> Double { fresh ? 0.0980665 : 0.10051 }

    /// Absolute pressure at a depth.
    static func ambient(depth: Double, fresh: Bool, surface sf: Double = surface) -> Double {
        sf + depth * perMetre(fresh: fresh)
    }

    // MARK: Tissues

    struct Tissues {
        var n: [Double]
        var h: [Double]

        /// Saturated with air at the surface pressure.
        init(surface sf: Double = Buhlmann.surface) {
            n = Array(repeating: (sf - Buhlmann.waterVapour) * 0.7902, count: 16)
            h = Array(repeating: 0, count: 16)
        }
    }

    /// Moves the tissues toward the pressure of the gas being breathed for `minutes`.
    /// On a rebreather, `setpoint` fixes the oxygen and the diluent's nitrogen and helium share what is left.
    static func step(_ t: inout Tissues, ambient pamb: Double, gas g: Gas, rebreather: Bool, setpoint sp: Double, minutes dt: Double) {
        let fO = g.o2 / 100, fH = g.he / 100, fN = max(0, 1 - fO - fH)
        var pN: Double, pH: Double
        if rebreather {
            let inert = max(0, pamb - waterVapour - min(sp, pamb - waterVapour))
            let dl = (fN + fH) == 0 ? 1 : (fN + fH)
            pN = inert * fN / dl
            pH = inert * fH / dl
        } else {
            let p = max(0, pamb - waterVapour)
            pN = p * fN
            pH = p * fH
        }
        for i in 0..<16 {
            t.n[i] += (pN - t.n[i]) * (1 - exp(-kN[i] * dt))
            t.h[i] += (pH - t.h[i]) * (1 - exp(-kHe[i] * dt))
        }
    }

    /// Each tissue's loading as a percentage of the way from the ambient pressure to its M-value.
    static func gradientFactors(_ t: Tissues, ambient pamb: Double) -> [Double] {
        var row = [Double](repeating: -100, count: 16)
        for i in 0..<16 {
            let pt = t.n[i] + t.h[i]
            if pt > 0 {
                let a = (aN[i] * t.n[i] + aHe[i] * t.h[i]) / pt
                let b = (bN[i] * t.n[i] + bHe[i] * t.h[i]) / pt
                row[i] = (pt - pamb) / (pamb / b + a - pamb) * 100
            }
        }
        return row
    }

    /// The highest of the sixteen.
    static func gradientFactor(_ t: Tissues, ambient pamb: Double) -> Double {
        gradientFactors(t, ambient: pamb).max() ?? -100
    }

    /// The shallowest pressure, in bar, the tissues allow at gradient factor `gf` (0.8 for 80%).
    static func ceilingBar(_ t: Tissues, gf: Double) -> Double {
        var mx = 0.0
        for i in 0..<16 {
            let pt = t.n[i] + t.h[i]
            if pt <= 0 { continue }
            let a = (aN[i] * t.n[i] + aHe[i] * t.h[i]) / pt
            let b = (bN[i] * t.n[i] + bHe[i] * t.h[i]) / pt
            let tol = (pt - a * gf) / (gf / b - gf + 1)
            if tol > mx { mx = tol }
        }
        return mx
    }

    // MARK: Oxygen

    static func ppO2(ambient pa: Double, gas g: Gas, rebreather: Bool, setpoint sp: Double) -> Double {
        rebreather ? min(sp, pa) : pa * g.o2 / 100
    }

    private static let cnsTable: [(Double, Double)] = [
        (0.5, 1000), (0.6, 720), (0.7, 570), (0.8, 450), (0.9, 360), (1.0, 300),
        (1.1, 240), (1.2, 210), (1.3, 180), (1.4, 150), (1.5, 120), (1.6, 45)]

    /// Minutes allowed at a partial pressure of oxygen (NOAA single-exposure limits).
    static func cnsLimit(_ p: Double) -> Double {
        if p <= 0.5 { return .infinity }
        if p >= 1.6 { return max(1, 45 - (p - 1.6) * 750) }
        for i in 1..<cnsTable.count where p <= cnsTable[i].0 {
            let a = cnsTable[i - 1], b = cnsTable[i]
            return a.1 + (b.1 - a.1) * (p - a.0) / (b.0 - a.0)
        }
        return 45
    }

    /// Percent of the CNS clock used per minute.
    static func cnsRate(_ p: Double) -> Double { p <= 0.5 ? 0 : 100 / cnsLimit(p) }
    /// Oxygen toxicity units per minute.
    static func otuRate(_ p: Double) -> Double { p <= 0.5 ? 0 : pow((p - 0.5) / 0.5, 5.0 / 6.0) }

    // MARK: Gas

    /// Compressibility of air near 20 °C.
    static func zAir(_ p: Double) -> Double { 1 - 1.567e-4 * p + 1.633e-6 * p * p }

    /// Litres of gas at the surface in a cylinder of `vol` litres at `p` bar.
    static func freeLitres(vol: Double, bar p: Double) -> Double {
        p > 0 ? vol * p / 1.01325 / zAir(p) : 0
    }
}
