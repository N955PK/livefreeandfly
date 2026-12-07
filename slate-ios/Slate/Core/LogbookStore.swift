import Foundation
import SwiftUI

/// The logbook, kept in a file in the app's own folder and saved after every change.
@MainActor
final class LogbookStore: ObservableObject {
    @Published private(set) var logbook = Logbook() {
        didSet { analyzer = Analyzer(dives: logbook.dives, settings: logbook.settings) }
    }
    private(set) var analyzer = Analyzer(dives: [], settings: Settings())
    @Published var loadError: String?

    private let url: URL

    init(url: URL? = nil) {
        if let url = url {
            self.url = url
        } else {
            let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
            self.url = base.appendingPathComponent("slate-logbook.json")
        }
        load()
    }

    var units: Units { Units(metric: logbook.settings.metric) }

    func load() {
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        do {
            let data = try Data(contentsOf: url)
            logbook = Logbook(json: try JSONDecoder().decode(JSONValue.self, from: data))
        } catch {
            // Keep the unreadable file aside so the next save cannot erase it.
            let aside = url.deletingLastPathComponent().appendingPathComponent("slate-logbook-unreadable-\(Int(Date().timeIntervalSince1970)).json")
            try? FileManager.default.copyItem(at: url, to: aside)
            loadError = "The saved logbook could not be read. A copy was kept aside."
        }
    }

    func save() {
        do {
            let data = try JSONEncoder().encode(logbook.json)
            try data.write(to: url, options: .atomic)
        } catch {
            loadError = "The logbook could not be saved."
        }
    }

    func update(_ change: (inout Logbook) -> Void) {
        var copy = logbook
        change(&copy)
        logbook = copy
        save()
    }

    /// Adds the dives and gear from a backup file, leaving what is already here. Returns how many dives were new.
    @discardableResult
    func importBackup(_ data: Data) throws -> Int {
        let incoming = Logbook(json: try JSONDecoder().decode(JSONValue.self, from: data))
        var added = 0
        update { book in
            let haveDives = Set(book.dives.map { $0.id }), haveGear = Set(book.gear.map { $0.id })
            for d in incoming.dives where !haveDives.contains(d.id) { book.dives.append(d); added += 1 }
            for g in incoming.gear where !haveGear.contains(g.id) { book.gear.append(g) }
            if book.settings.raw.isEmpty { book.settings = incoming.settings }
        }
        return added
    }

    func backupData() throws -> Data {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try enc.encode(logbook.backupJSON)
    }

    /// Dives newest first.
    var divesNewestFirst: [Dive] { logbook.dives.sorted { $0.start > $1.start } }

    /// Dive numbers by id, counting each discipline separately from its first dive.
    func diveNumbers() -> [String: Int] {
        var counts: [Discipline: Int] = [.scuba: logbook.settings.startNumber, .free: 0]
        var out: [String: Int] = [:]
        for d in logbook.dives.sorted(by: { $0.start < $1.start }) {
            counts[d.discipline, default: 0] += 1
            out[d.id] = counts[d.discipline]
        }
        return out
    }
}
