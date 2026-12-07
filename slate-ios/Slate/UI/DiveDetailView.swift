import SwiftUI
import Charts

struct DiveDetailView: View {
    @EnvironmentObject var store: LogbookStore
    let dive: Dive
    let number: Int

    private struct Point: Identifiable { let id: Int; let minutes: Double; let depth: Double }

    var body: some View {
        let units = store.units
        let analysis = store.analyzer.analysis(for: dive)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let a = analysis {
                    let points = a.t.indices.map { Point(id: $0, minutes: a.t[$0] / 60, depth: units.depthValue(a.depth[$0])) }
                    Chart(points) { p in
                        AreaMark(x: .value("Minutes", p.minutes), yStart: .value("Depth", 0), yEnd: .value("Depth", p.depth))
                            .foregroundStyle(Color.accentColor.opacity(0.18))
                        LineMark(x: .value("Minutes", p.minutes), y: .value("Depth", p.depth))
                            .foregroundStyle(Color.accentColor)
                    }
                    .chartYScale(domain: .automatic(reversed: true))
                    .frame(height: 220)
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        StatTile(title: "Max depth", value: units.depth(a.maxDepth))
                        StatTile(title: "Time", value: Units.minutes(a.durationMinutes))
                        StatTile(title: "CNS", value: "\(Int(a.cns.rounded()))%")
                        StatTile(title: "Surface GF", value: "\(Int(a.maxSurfaceGF.rounded()))%")
                        StatTile(title: "Deco", value: a.hasDeco ? Units.minutes(a.decoSeconds / 60) : "None")
                        StatTile(title: "Max ceiling", value: units.depth(a.maxCeiling))
                    }
                } else {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        StatTile(title: "Max depth", value: units.depth(dive.maxDepth))
                        StatTile(title: "Time", value: Units.minutes(dive.duration))
                    }
                    Text("This dive has no depth profile.").foregroundStyle(.secondary)
                }
                if !dive.notes.isEmpty {
                    Text(dive.notes)
                }
            }
            .padding()
        }
        .navigationTitle(dive.site.isEmpty ? "Dive \(number)" : dive.site)
        .navigationBarTitleDisplayMode(.inline)
    }
}
