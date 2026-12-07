import Foundation

/// Any JSON value. The logbook is kept as JSON in the same shape the web app uses, so a dive or a gear item holds
/// every field it was saved with, including ones this version does not know about. Backups and cloud sync can
/// then pass between the two apps without losing anything.
enum JSONValue: Codable, Equatable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else if let o = try? c.decode([String: JSONValue].self) { self = .object(o) }
        else { throw DecodingError.dataCorruptedError(in: c, debugDescription: "Not JSON") }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let b): try c.encode(b)
        case .number(let n): try c.encode(n)
        case .string(let s): try c.encode(s)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }

    var double: Double? {
        if case .number(let n) = self, n.isFinite { return n }
        return nil
    }
    var string: String? { if case .string(let s) = self { return s }; return nil }
    var bool: Bool? { if case .bool(let b) = self { return b }; return nil }
    var array: [JSONValue]? { if case .array(let a) = self { return a }; return nil }
    var object: [String: JSONValue]? { if case .object(let o) = self { return o }; return nil }
    var isNull: Bool { if case .null = self { return true }; return false }
}

/// A record kept as loose JSON with typed ways to read and write the fields the app uses.
protocol JSONRecord {
    var raw: [String: JSONValue] { get set }
}

extension JSONRecord {
    func num(_ k: String) -> Double? { raw[k]?.double }
    func str(_ k: String) -> String? { raw[k]?.string }
    func flag(_ k: String) -> Bool { raw[k]?.bool ?? false }
    mutating func set(_ k: String, _ v: Double?) {
        if let v = v { raw[k] = JSONValue.number(v) } else { raw.removeValue(forKey: k) }
    }
    mutating func set(_ k: String, _ v: String?) {
        if let v = v { raw[k] = JSONValue.string(v) } else { raw.removeValue(forKey: k) }
    }
    mutating func set(_ k: String, _ v: Bool?) {
        if let v = v { raw[k] = JSONValue.bool(v) } else { raw.removeValue(forKey: k) }
    }
}
