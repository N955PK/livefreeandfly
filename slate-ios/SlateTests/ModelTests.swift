import XCTest
@testable import Slate

final class ModelTests: XCTestCase {
    func testBackupKeepsUnknownFields() throws {
        let text = """
        {"app":"bottomtime","version":1,"dives":[{"id":"d1","start":"2026-03-01T09:00","site":"Reef","somethingNew":{"a":[1,2,3]}}],
         "gear":[{"id":"g1","name":"Reg","type":"Regulator","isDefault":true}],"settings":{"units":"metric","accent":"blue"}}
        """
        let book = Logbook(json: try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)))
        XCTAssertEqual(book.dives.count, 1)
        XCTAssertEqual(book.dives[0].site, "Reef")
        XCTAssertTrue(book.gear[0].isDefault)
        XCTAssertTrue(book.settings.metric)
        let round = Logbook(json: book.json)
        XCTAssertEqual(round.dives[0].raw["somethingNew"], .object(["a": .array([.number(1), .number(2), .number(3)])]))
        XCTAssertEqual(round.settings.raw["accent"], .string("blue"))
    }

    func testDuplicateAndBadRecordsAreDropped() throws {
        let text = #"{"dives":[{"id":"x","start":"2026-01-01T09:00"},{"id":"x","start":"2026-01-02T09:00"},{"start":"2026-01-03T09:00"}]}"#
        let book = Logbook(json: try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)))
        XCTAssertEqual(book.dives.count, 1)
    }

    func testUnits() {
        let imp = Units(metric: false), met = Units(metric: true)
        XCTAssertEqual(imp.depth(30), "98 ft")
        XCTAssertEqual(met.depth(30), "30.0 m")
        XCTAssertEqual(imp.temperature(20), "68 °F")
        XCTAssertEqual(Units.minutes(65), "1h 05m")
        XCTAssertEqual(Units.minutes(49), "49 min")
    }

    func testGasLabels() {
        XCTAssertEqual(Gas(o2: 21).label, "Air")
        XCTAssertEqual(Gas(o2: 32).label, "EAN32")
        XCTAssertEqual(Gas(o2: 21, he: 35).label, "21/35")
        XCTAssertEqual(Gas(o2: 100).label, "Oxygen")
    }
}
