import Foundation

/// How a dive was done. Freediving is kept apart from scuba everywhere there is a total, a count, or a trend.
enum Discipline: String { case scuba, free }

/// One gas, as the web app saves it: oxygen and helium as percentages, and the cylinder when it is known.
struct Gas: Equatable {
    var o2: Double = 21
    var he: Double = 0
    var name: String = ""
    var vol: Double?      // litres
    var p0: Double?       // bar at the start
    var p1: Double?       // bar at the end
    var rated: Double?

    init(o2: Double = 21, he: Double = 0, name: String = "", vol: Double? = nil, p0: Double? = nil, p1: Double? = nil, rated: Double? = nil) {
        self.o2 = o2; self.he = he; self.name = name; self.vol = vol; self.p0 = p0; self.p1 = p1; self.rated = rated
    }

    init(json: JSONValue) {
        let o = json.object ?? [:]
        let o2v = o["o2"]?.double ?? 21
        self.o2 = (o2v >= 1 && o2v <= 100) ? o2v : 21
        self.he = o["he"]?.double ?? 0
        self.name = o["name"]?.string ?? ""
        self.vol = o["vol"]?.double
        self.p0 = o["p0"]?.double
        self.p1 = o["p1"]?.double
        self.rated = o["rated"]?.double
    }

    /// The short name used on charts: Air, Oxygen, EAN32, or 21/35.
    var label: String {
        let o = Int(o2.rounded()), h = Int(he.rounded())
        if h > 0 { return "\(o)/\(h)" }
        if o == 21 { return "Air" }
        if o == 100 { return "Oxygen" }
        return "EAN\(o)"
    }
}

/// One logged dive. `raw` is the dive exactly as saved; the properties read from it.
struct Dive: JSONRecord, Identifiable, Equatable {
    var raw: [String: JSONValue]

    init(raw: [String: JSONValue]) { self.raw = raw }
    init?(json: JSONValue) {
        guard let o = json.object, let id = o["id"]?.string, !id.isEmpty else { return nil }
        self.raw = o
    }

    var id: String { str("id") ?? "" }
    /// Local date and time as written by the web app, such as 2026-03-01T09:00.
    var start: String { str("start") ?? "" }
    var mode: String { str("mode") ?? "oc-rec" }
    var water: String { str("water") == "fresh" ? "fresh" : "salt" }
    var discipline: Discipline { mode == "free" ? .free : .scuba }
    var site: String { str("site") ?? "" }
    var maxDepth: Double? { num("maxDepth") }
    var avgDepth: Double? { num("avgDepth") }
    var duration: Double? { num("duration") }
    var waterTemp: Double? { num("tMin") }
    var notes: String { str("notes") ?? "" }
    var rating: Int? { num("rating").map { Int($0) } }
    var surfaceBar: Double? { if let p = num("surfP"), p > 0.5, p < 1.1 { return p }; return nil }
    var density: Double? { if let d = num("dens"), d >= 990, d <= 1040 { return d }; return nil }
    var gfLowOverride: Double? { num("gfLo") }
    var gfHighOverride: Double? { num("gfHi") }

    var gases: [Gas] {
        (raw["gases"]?.array ?? []).map { Gas(json: $0) }
    }

    /// Samples as [seconds, depth m, temp C, gas index, bar, second cylinder bar]; nil where a computer gave none.
    var profile: [[Double?]]? {
        guard let rows = raw["profile"]?.array, rows.count >= 3 else { return nil }
        return rows.map { row in (row.array ?? []).map { $0.double } }
    }

    var computerDecoSeconds: Double? { raw["computer"]?.object?["decoSec"]?.double }
    var computerModel: String { raw["computer"]?.object?["model"]?.string ?? "" }
}

/// One piece of gear, kept the same way.
struct Gear: JSONRecord, Identifiable, Equatable {
    var raw: [String: JSONValue]

    init(raw: [String: JSONValue]) { self.raw = raw }
    init?(json: JSONValue) {
        guard let o = json.object, let id = o["id"]?.string, !id.isEmpty else { return nil }
        self.raw = o
    }

    var id: String { str("id") ?? "" }
    var name: String { str("name") ?? "" }
    var type: String { str("type") ?? "Other" }
    var isDefault: Bool { flag("isDefault") }
}

struct Settings: Equatable {
    var raw: [String: JSONValue] = [:]

    var metric: Bool {
        get { raw["units"]?.string == "metric" }
        set { raw["units"] = .string(newValue ? "metric" : "imperial") }
    }
    var theme: String {
        get { let t = raw["theme"]?.string ?? "auto"; return ["auto", "light", "dark"].contains(t) ? t : "auto" }
        set { raw["theme"] = .string(newValue) }
    }
    var gfLow: Double { get { raw["gfLo"]?.double ?? 50 } set { raw["gfLo"] = .number(newValue) } }
    var gfHigh: Double { get { raw["gfHi"]?.double ?? 80 } set { raw["gfHi"] = .number(newValue) } }
    var startNumber: Int { Int(raw["startNum"]?.double ?? 0) }
    /// Reserve pressure in bar: 750 psi unless another is set.
    var reserveBar: Double {
        if let r = raw["reserve"]?.double, r >= 10, r <= 150 { return r }
        return 750 / 14.5038
    }
}

/// Everything in the logbook, in the shape of the web app's backup file.
struct Logbook: Equatable {
    var dives: [Dive] = []
    var gear: [Gear] = []
    var settings = Settings()
    /// Removal records and sync bookkeeping, passed through untouched so the web app and this one agree.
    var extras: [String: JSONValue] = [:]

    init() {}

    /// Reads a backup file or a copy of the web app's saved logbook.
    init(json: JSONValue) {
        let o = json.object ?? [:]
        var seen = Set<String>()
        for v in o["dives"]?.array ?? [] {
            if let d = Dive(json: v), !seen.contains(d.id) { seen.insert(d.id); dives.append(d) }
        }
        seen = []
        for v in o["gear"]?.array ?? [] {
            if let g = Gear(json: v), !seen.contains(g.id) { seen.insert(g.id); gear.append(g) }
        }
        settings = Settings(raw: o["settings"]?.object ?? [:])
        for (k, v) in o where !["dives", "gear", "settings", "app", "version", "exported"].contains(k) { extras[k] = v }
    }

    var json: JSONValue {
        var o = extras
        o["dives"] = .array(dives.map { .object($0.raw) })
        o["gear"] = .array(gear.map { .object($0.raw) })
        o["settings"] = .object(settings.raw)
        return .object(o)
    }

    /// A backup the web app can read too.
    var backupJSON: JSONValue {
        guard case .object(var o) = json else { return json }
        o["app"] = .string("bottomtime")
        o["version"] = .number(1)
        o["exported"] = .string(ISO8601DateFormatter().string(from: Date()))
        o.removeValue(forKey: "sync")
        o.removeValue(forKey: "tomb")
        return .object(o)
    }
}
