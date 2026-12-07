import SwiftUI

struct DivesView: View {
    @EnvironmentObject var store: LogbookStore
    @State private var query = ""

    var body: some View {
        NavigationStack {
            let numbers = store.diveNumbers()
            List(filtered) { d in
                NavigationLink(value: d.id) {
                    DiveRow(dive: d, number: numbers[d.id] ?? 0, units: store.units)
                }
            }
            .listStyle(.plain)
            .navigationTitle("Dives")
            .searchable(text: $query, prompt: "Search sites, buddies, notes")
            .navigationDestination(for: String.self) { id in
                if let d = store.logbook.dives.first(where: { $0.id == id }) {
                    DiveDetailView(dive: d, number: numbers[id] ?? 0)
                }
            }
        }
    }

    private var filtered: [Dive] {
        let all = store.divesNewestFirst
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        if q.isEmpty { return all }
        return all.filter { d in
            d.site.lowercased().contains(q) || d.notes.lowercased().contains(q)
        }
    }
}

struct DiveRow: View {
    let dive: Dive
    let number: Int
    let units: Units

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(dive.site.isEmpty ? "Dive \(number)" : dive.site).font(.headline)
                Text(String(dive.start.prefix(10))).font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text(units.depth(dive.maxDepth)).font(.headline)
                Text(Units.minutes(dive.duration)).font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }
}
