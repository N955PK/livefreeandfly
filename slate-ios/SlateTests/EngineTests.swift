import XCTest
@testable import Slate

/// Checks the Swift engine against numbers the web app's engine produced for the same made-up dives
/// (see tools/make-fixtures.js). The two have to agree, or the same dive would read differently in each app.
final class EngineTests: XCTestCase {
    private struct Fixture: Decodable {
        let dives: [Entry]
        struct Entry: Decodable {
            let dive: JSONValue
            let expect: Expect
        }
        struct Expect: Decodable {
            let maxDepth, durMin, cns, cns0, otu, otuDay, maxCeil, maxSGF, endSGF, maxAsc, decoSec, maxPO: Double
            let avgDepth: Double?
            let safetySec: Double?
            let residual: Bool
            let endTn, endTh: [Double]
            let samples: [Sample]
            let sac: Sac?
            struct Sample: Decodable {
                let i: Int
                let t, ceil, gf99, sgf, ppo2, cnsA, vs: Double
                let dens: Double?
            }
            struct Sac: Decodable { let used, sac: Double; let est: Bool }
        }
    }

    private func loadFixture() throws -> Fixture {
        let url = try XCTUnwrap(Bundle(for: EngineTests.self).url(forResource: "engine", withExtension: "json"))
        return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }

    func testEngineMatchesWebApp() throws {
        let fx = try loadFixture()
        let dives = fx.dives.compactMap { Dive(json: $0.dive) }
        XCTAssertEqual(dives.count, fx.dives.count)
        var settings = Settings()
        settings.metric = true
        settings.gfLow = 50
        settings.gfHigh = 80
        let analyzer = Analyzer(dives: dives, settings: settings)
        let tol = 1e-6

        for (dive, entry) in zip(dives, fx.dives) {
            let e = entry.expect
            let a = try XCTUnwrap(analyzer.analysis(for: dive), dive.id)
            let id = dive.id
            XCTAssertEqual(a.maxDepth, e.maxDepth, accuracy: tol, "\(id) maxDepth")
            XCTAssertEqual(a.durationMinutes, e.durMin, accuracy: tol, "\(id) duration")
            XCTAssertEqual(a.cns, e.cns, accuracy: 1e-5, "\(id) cns")
            XCTAssertEqual(a.cnsAtStart, e.cns0, accuracy: 1e-5, "\(id) cns at start")
            XCTAssertEqual(a.otu, e.otu, accuracy: 1e-5, "\(id) otu")
            XCTAssertEqual(a.otuToday, e.otuDay, accuracy: 1e-5, "\(id) otu today")
            XCTAssertEqual(a.maxCeiling, e.maxCeil, accuracy: 1e-5, "\(id) ceiling")
            XCTAssertEqual(a.maxSurfaceGF, e.maxSGF, accuracy: 1e-4, "\(id) max surface GF")
            XCTAssertEqual(a.endSurfaceGF, e.endSGF, accuracy: 1e-4, "\(id) end surface GF")
            XCTAssertEqual(a.maxAscentRate, e.maxAsc, accuracy: 1e-5, "\(id) ascent rate")
            XCTAssertEqual(a.decoSeconds, e.decoSec, accuracy: 1e-6, "\(id) deco seconds")
            XCTAssertEqual(a.maxPPO2, e.maxPO, accuracy: 1e-6, "\(id) max ppO2")
            XCTAssertEqual(a.residual, e.residual, "\(id) residual")
            if let avg = e.avgDepth { XCTAssertEqual(try XCTUnwrap(a.avgDepth), avg, accuracy: 1e-6, "\(id) average depth") }
            if let ss = e.safetySec { XCTAssertEqual(try XCTUnwrap(a.safetyStopSeconds), ss, accuracy: 1e-6, "\(id) safety stop") }
            else { XCTAssertNil(a.safetyStopSeconds, "\(id) safety stop") }
            for k in 0..<16 {
                XCTAssertEqual(a.endTissues.n[k], e.endTn[k], accuracy: 1e-8, "\(id) nitrogen tissue \(k)")
                XCTAssertEqual(a.endTissues.h[k], e.endTh[k], accuracy: 1e-8, "\(id) helium tissue \(k)")
            }
            for s in e.samples {
                XCTAssertEqual(a.t[s.i], s.t, accuracy: tol, "\(id)[\(s.i)] t")
                XCTAssertEqual(a.ceiling[s.i], s.ceil, accuracy: 1e-5, "\(id)[\(s.i)] ceiling")
                XCTAssertEqual(a.gf99[s.i], s.gf99, accuracy: 1e-4, "\(id)[\(s.i)] gf99")
                XCTAssertEqual(a.surfaceGF[s.i], s.sgf, accuracy: 1e-4, "\(id)[\(s.i)] surface GF")
                XCTAssertEqual(a.ppO2[s.i], s.ppo2, accuracy: 1e-6, "\(id)[\(s.i)] ppO2")
                XCTAssertEqual(a.cnsSoFar[s.i], s.cnsA, accuracy: 1e-5, "\(id)[\(s.i)] cns so far")
                XCTAssertEqual(a.verticalSpeed[s.i], s.vs, accuracy: 1e-6, "\(id)[\(s.i)] vertical speed")
                if let d = s.dens { XCTAssertEqual(try XCTUnwrap(a.density[s.i]), d, accuracy: 1e-6, "\(id)[\(s.i)] density") }
                else { XCTAssertNil(a.density[s.i], "\(id)[\(s.i)] density") }
            }
            let sac = analyzer.gasConsumption(dive, a)
            if let es = e.sac {
                let got = try XCTUnwrap(sac, "\(id) gas")
                XCTAssertEqual(got.used, es.used, accuracy: 1e-6, "\(id) gas used")
                XCTAssertEqual(got.sac, es.sac, accuracy: 1e-6, "\(id) breathing rate")
                XCTAssertEqual(got.estimated, es.est, "\(id) estimated")
            } else {
                XCTAssertNil(sac, "\(id) gas")
            }
        }
    }
}
