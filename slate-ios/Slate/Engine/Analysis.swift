import Foundation

/// Local times as the logbook writes them: 2026-03-01T09:00, or a bare date.
enum LocalTime {
    /// Seconds since 1970 for a logged start, read as local time. Nil when it cannot be read.
    static func seconds(_ s: String) -> Double? {
        let t = s.replacingOccurrences(of: " ", with: "T")
        let parts = t.split(separator: "T", maxSplits: 1, omittingEmptySubsequences: false)
        guard let day = parts.first else { return nil }
        let ymd = day.split(separator: "-").compactMap { Int($0) }
        guard ymd.count == 3 else { return nil }
        var hm = [0, 0]
        if parts.count > 1 {
            let clock = parts[1].prefix(5).split(separator: ":").compactMap { Int($0) }
            if clock.count >= 2 { hm = [clock[0], clock[1]] }
        }
        var c = DateComponents()
        c.year = ymd[0]; c.month = ymd[1]; c.day = ymd[2]; c.hour = hm[0]; c.minute = hm[1]
        return Calendar.current.date(from: c)?.timeIntervalSince1970
    }
}

/// Everything worked out from one dive's profile.
struct Analysis {
    var t: [Double] = []              // seconds
    var depth: [Double] = []          // metres
    var temp: [Double?] = []
    var ceiling: [Double] = []        // metres, at the dive's gradient factor high
    var gf99: [Double] = []           // loading at the current depth
    var surfaceGF: [Double] = []      // loading if the diver surfaced right now
    var ppO2: [Double] = []
    var gasIndex: [Int] = []
    var tissues: [[Float]] = []       // sixteen surfacing loadings at each sample
    var cnsSoFar: [Double] = []
    var density: [Double?] = []       // g/L of the gas breathed
    var pressure: [Double?] = []      // bar, first cylinder
    var pressure2: [Double?] = []     // bar, second cylinder
    var ambient: [Double] = []
    var verticalSpeed: [Double] = []  // m/min, positive going down
    var averageDepth: [Double] = []
    var breathingRate: [Double?] = []

    var maxDepth = 0.0
    var avgDepth: Double?
    var durationMinutes = 0.0
    var cns = 0.0
    var cnsAtStart = 0.0
    var otu = 0.0
    var otuToday = 0.0
    var maxCeiling = 0.0
    var maxSurfaceGF = 0.0
    var endSurfaceGF = 0.0
    var endTissues = Buhlmann.Tissues()
    var maxAscentRate = 0.0
    var safetyStopSeconds: Double?
    var decoSeconds = 0.0
    var modelDecoSeconds = 0.0
    var decoFromComputer = false
    var avgAmbient: Double?
    var tempMin: Double?
    var tempMax: Double?
    var residual = false
    var maxPPO2 = 0.0
    var gfHigh = 80.0
    var surfacePressure = Buhlmann.surface
    var hasDeco: Bool { decoSeconds > 0 }

    var maxDescent = 0.0
    var avgDescent: Double?
    var avgAscent: Double?
    var secondsOverAscentLimit = 0.0
    var maxDensity: Double?

    /// First and last tank readings, and the surface-equivalent rate over the dive.
    var gasUsed: (start: Double, end: Double, used: Double)?
    var gasRate: Double?
    var cylinderVolume: Double?
}

/// Works out analyses for a logbook, remembering each, and chains a dive to the one before it for residual
/// nitrogen, oxygen clock, and surface interval.
final class Analyzer {
    let dives: [Dive]
    let settings: Settings
    private var cache: [String: Analysis] = [:]
    private var previous: [String: Dive] = [:]

    init(dives: [Dive], settings: Settings) {
        self.dives = dives
        self.settings = settings
        var last: [Discipline: Dive] = [:]
        for d in dives.sorted(by: { $0.start < $1.start }) {
            if let p = last[d.discipline] { previous[d.id] = p }
            last[d.discipline] = d
        }
    }

    func analysis(for d: Dive) -> Analysis? {
        if let a = cache[d.id] { return a }
        guard let a = compute(d) else { return nil }
        cache[d.id] = a
        return a
    }

    private func compute(_ d: Dive) -> Analysis? {
        guard let p = d.profile else { return nil }
        let water = d.water, fresh = water == "fresh"
        let rebreather = d.mode == "ccr"
        let spLow = (d.num("setpoint") ?? 0) > 0 ? d.num("setpoint")! : 1.3
        let spHighVal = d.num("spHigh") ?? 0, spSwitch = d.num("spSwitch") ?? 0
        let hasHigh = spHighVal > 0 && spSwitch > 0
        func setpoint(at dep: Double) -> Double { hasHigh && dep >= spSwitch ? spHighVal : spLow }
        let sf = d.surfaceBar ?? Buhlmann.surface
        var gases = d.gases
        if gases.isEmpty { gases = [Gas(o2: 21, he: 0)] }
        let gfHighRaw = (d.gfHighOverride ?? 0) > 0 ? d.gfHighOverride! : settings.gfHigh
        let gfHi = gfHighRaw / 100

        var tissues = Buhlmann.Tissues(surface: sf)
        var residual = false
        var cns0 = 0.0, otuPrior = 0.0

        if let pr = previous[d.id], let prProfile = pr.profile, prProfile.count > 2,
           let startSec = LocalTime.seconds(d.start), let prStart = LocalTime.seconds(pr.start),
           let prFirst = prProfile.first?.first ?? nil, let prLast = prProfile.last?.first ?? nil {
            let gapMinutes = (startSec - (prStart + (prLast - prFirst))) / 60
            if gapMinutes < 1440, let pa = analysis(for: pr) {
                var si = (startSec - (prStart + pa.durationMinutes * 60)) / 60
                if si < 0 && si > -10 { si = 0 }
                if si >= 0 && si < 1440 {
                    tissues = pa.endTissues
                    Buhlmann.step(&tissues, ambient: sf, gas: Gas(o2: 21, he: 0), rebreather: false, setpoint: 0, minutes: si)
                    residual = true
                    cns0 = pa.cns * pow(0.5, max(0, si) / 90)
                }
                if d.start.prefix(10) == pr.start.prefix(10) { otuPrior = pa.otuToday }
            }
        }

        let n = p.count
        let r = d.density.map { $0 * 9.80665e-5 } ?? Buhlmann.perMetre(fresh: fresh)
        var A = Analysis()
        A.surfacePressure = sf
        A.gfHigh = gfHi * 100
        A.t = [Double](repeating: 0, count: n)
        A.depth = A.t
        A.temp = [Double?](repeating: nil, count: n)
        A.ceiling = A.t
        A.gf99 = A.t
        A.surfaceGF = A.t
        A.ppO2 = A.t
        A.gasIndex = [Int](repeating: 0, count: n)
        A.tissues = [[Float]](repeating: [], count: n)
        A.cnsSoFar = A.t
        A.density = [Double?](repeating: nil, count: n)
        A.pressure = A.temp
        A.pressure2 = A.temp
        A.ambient = A.t

        let noDensity = rebreather || d.mode == "free" || d.mode == "gauge"
        var lastP: Double?, lastP2: Double?, lastTemp: Double?
        var gi = 0
        var cns = cns0, otu = 0.0, maxCeil = 0.0, maxSGF = -100.0
        var ampTime = 0.0, ambSum = 0.0, maxDepth = 0.0
        var tMin: Double?, tMax: Double?

        func v(_ row: [Double?], _ k: Int) -> Double? { k < row.count ? row[k] : nil }

        for i in 0..<n {
            let s = p[i]
            let t = v(s, 0) ?? 0, dep = v(s, 1) ?? 0
            if let g = v(s, 3), g >= 0, Int(g) < gases.count { gi = Int(g) }
            if let tp = v(s, 2) {
                lastTemp = tp
                tMin = tMin.map { min($0, tp) } ?? tp
                tMax = tMax.map { max($0, tp) } ?? tp
            }
            let g = gases[gi]
            if i > 0 {
                let prev = p[i - 1]
                let prevT = v(prev, 0) ?? 0, prevD = v(prev, 1) ?? 0
                let dt = (t - prevT) / 60
                let mid = (dep + prevD) / 2
                let pa = sf + mid * r
                let sp = setpoint(at: mid)
                Buhlmann.step(&tissues, ambient: pa, gas: g, rebreather: rebreather, setpoint: sp, minutes: dt)
                let po = Buhlmann.ppO2(ambient: pa, gas: g, rebreather: rebreather, setpoint: sp)
                cns += Buhlmann.cnsRate(po) * dt
                otu += Buhlmann.otuRate(po) * dt
                ambSum += pa * dt
                ampTime += dt
            }
            let pa = sf + dep * r
            if let x = v(s, 4), x > 0 { lastP = x }
            if let x = v(s, 5), x > 0 { lastP2 = x }
            A.pressure2[i] = lastP2
            A.t[i] = t
            A.depth[i] = dep
            A.temp[i] = lastTemp
            A.gasIndex[i] = gi
            A.pressure[i] = lastP
            A.ambient[i] = pa
            A.ceiling[i] = max(0, (Buhlmann.ceilingBar(tissues, gf: gfHi) - sf) / r)
            A.gf99[i] = Buhlmann.gradientFactor(tissues, ambient: pa)
            let row = Buhlmann.gradientFactors(tissues, ambient: sf)
            A.surfaceGF[i] = row.max() ?? -100
            A.tissues[i] = row.map { Float($0) }
            A.ppO2[i] = Buhlmann.ppO2(ambient: pa, gas: g, rebreather: rebreather, setpoint: setpoint(at: dep))
            A.cnsSoFar[i] = cns
            if !noDensity {
                let fo = g.o2 / 100, fh = g.he / 100
                A.density[i] = pa / 1.01325 * (fo * 1.429 + fh * 0.1786 + max(0, 1 - fo - fh) * 1.251)
            }
            if A.ceiling[i] > maxCeil { maxCeil = A.ceiling[i] }
            if A.surfaceGF[i] > maxSGF { maxSGF = A.surfaceGF[i] }
            if dep > maxDepth { maxDepth = dep }
        }

        var dsum = 0.0
        for i in 1..<n { dsum += (A.depth[i] + A.depth[i - 1]) / 2 * (A.t[i] - A.t[i - 1]) }
        let total = A.t[n - 1] - A.t[0]

        // Vertical speed over a centred window of about twenty seconds.
        A.verticalSpeed = [Double](repeating: 0, count: n)
        do {
            var lo = 0, hi = 0
            for i in 0..<n {
                while lo < i && A.t[lo] < A.t[i] - 10 { lo += 1 }
                if hi < i { hi = i }
                while hi < n - 1 && A.t[hi] < A.t[i] + 10 { hi += 1 }
                let dt = A.t[hi] - A.t[lo]
                A.verticalSpeed[i] = dt > 0 ? (A.depth[hi] - A.depth[lo]) / (dt / 60) : 0
            }
        }
        A.averageDepth = [Double](repeating: 0, count: n)
        do {
            var area = 0.0
            for i in 0..<n {
                if i > 0 { area += (A.depth[i] + A.depth[i - 1]) / 2 * (A.t[i] - A.t[i - 1]) }
                A.averageDepth[i] = A.t[i] > 0 ? area / A.t[i] : A.depth[i]
            }
        }
        // Breathing rate from the tank pressure: bar used per minute at surface pressure, over about 90 seconds.
        A.breathingRate = [Double?](repeating: nil, count: n)
        if A.pressure.contains(where: { $0 != nil }) && !rebreather {
            var lo = 0, hi = 0
            for i in 0..<n {
                while lo < i && A.t[lo] < A.t[i] - 45 { lo += 1 }
                if hi < i { hi = i }
                while hi < n - 1 && A.t[hi] < A.t[i] + 45 { hi += 1 }
                let dt = (A.t[hi] - A.t[lo]) / 60
                if dt >= 0.5, let plo = A.pressure[lo], let phi = A.pressure[hi] {
                    let am = (A.ambient[lo] + A.ambient[hi]) / 2 / 1.01325
                    A.breathingRate[i] = max(0, (plo - phi) / dt / am)
                }
            }
        }
        A.cylinderVolume = (gases.first?.vol ?? 0) > 0 ? gases.first?.vol : nil
        if let first = A.pressure.compactMap({ $0 }).first, let last = A.pressure.compactMap({ $0 }).last {
            A.gasUsed = (first, last, max(0, first - last))
        }

        var maxDesc = 0.0, dS = 0.0, dT = 0.0, aS = 0.0, aT = 0.0, overSec = 0.0
        if n > 1 {
            for i in 1..<n {
                let dt = A.t[i] - A.t[i - 1], vs = A.verticalSpeed[i]
                if vs > maxDesc { maxDesc = vs }
                if vs > 3 { dS += vs * dt; dT += dt }
                if vs < -3 { aS += -vs * dt; aT += dt }
                if -vs > 10 && A.depth[i] >= 1 { overSec += dt }
            }
        }
        var maxDens = 0.0
        for x in A.density { if let x = x, x > maxDens { maxDens = x } }
        A.maxDescent = maxDesc
        A.avgDescent = dT > 0 ? dS / dT : nil
        A.avgAscent = aT > 0 ? aS / aT : nil
        A.secondsOverAscentLimit = overSec
        A.maxDensity = noDensity ? nil : maxDens

        var j = 0, maxAsc = 0.0
        for i in 0..<n {
            while j + 1 < i && A.t[i] - A.t[j + 1] >= 20 { j += 1 }
            if i > 0 && A.t[i] - A.t[j] >= 20 && A.depth[i] >= 1 {
                let rt = (A.depth[j] - A.depth[i]) / ((A.t[i] - A.t[j]) / 60)
                if rt > maxAsc { maxAsc = rt }
            }
        }
        var last8 = -1
        for i in 0..<n where A.depth[i] > 8 { last8 = i }
        var ss: Double?
        if maxDepth > 9 && last8 >= 0 {
            var acc = 0.0
            if last8 + 1 < n {
                for i in (last8 + 1)..<n where A.depth[i] >= 3 && A.depth[i] <= 6.5 { acc += A.t[i] - A.t[i - 1] }
            }
            ss = acc
        }

        // Decompression: trust the dive computer's own record when the log carries it, otherwise the rebuilt ceiling.
        var decoSec = 0.0
        for i in 1..<n where A.ceiling[i] >= Buhlmann.decoMinimum { decoSec += A.t[i] - A.t[i - 1] }
        A.modelDecoSeconds = decoSec
        if let c = d.computerDecoSeconds { decoSec = c; A.decoFromComputer = true }

        A.maxDepth = maxDepth
        A.avgDepth = total > 0 ? dsum / total : nil
        A.durationMinutes = total / 60
        A.cns = cns
        A.cnsAtStart = cns0
        A.otu = otu
        A.otuToday = otu + otuPrior
        A.maxCeiling = maxCeil
        A.maxSurfaceGF = max(0, maxSGF)
        A.endSurfaceGF = max(0, A.surfaceGF[n - 1])
        A.endTissues = tissues
        A.maxAscentRate = maxAsc
        A.safetyStopSeconds = ss
        A.decoSeconds = decoSec
        A.avgAmbient = ampTime > 0 ? ambSum / ampTime : nil
        A.tempMin = tMin
        A.tempMax = tMax
        A.residual = residual
        A.maxPPO2 = A.ppO2.max() ?? 0
        if let g = A.gasUsed, A.durationMinutes > 0, let am = A.avgAmbient {
            A.gasRate = g.used / (A.durationMinutes * am / 1.01325)
        }
        return A
    }

    /// Gas used and the surface breathing rate (litres per minute), from the cylinders when they were logged.
    func gasConsumption(_ d: Dive, _ an: Analysis?) -> (used: Double, sac: Double, estimated: Bool)? {
        if d.mode == "ccr" || d.mode == "free" || d.mode == "gauge" { return nil }
        var used = 0.0
        var any = false
        for g in d.gases {
            if let p0 = g.p0, let p1 = g.p1, let vol = g.vol, vol > 0, p0 >= p1 {
                used += Buhlmann.freeLitres(vol: vol, bar: p0) - Buhlmann.freeLitres(vol: vol, bar: p1)
                any = true
            }
        }
        if !any { return nil }
        let dur = an?.durationMinutes ?? d.duration ?? 0
        if dur <= 0 { return nil }
        let amb: Double
        var estimated = false
        if let a = an?.avgAmbient {
            amb = a
        } else {
            guard let ad = d.avgDepth ?? d.maxDepth.map({ $0 * 0.6 }) else { return nil }
            amb = Buhlmann.ambient(depth: ad, fresh: d.water == "fresh", surface: d.surfaceBar ?? Buhlmann.surface)
            estimated = d.avgDepth == nil
        }
        return (used, used / (dur * amb / 1.01325), estimated)
    }
}
