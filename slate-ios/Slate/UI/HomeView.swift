import SwiftUI

struct HomeView: View {
    @EnvironmentObject var store: LogbookStore

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    let dives = store.logbook.dives
                    let hours = dives.reduce(0.0) { $0 + ($1.duration ?? 0) } / 60
                    let deepest = dives.compactMap { $0.maxDepth }.max()
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        StatTile(title: "Dives", value: "\(dives.count)")
                        StatTile(title: "Hours", value: Units.fixed(hours, 1))
                        StatTile(title: "Deepest", value: store.units.depth(deepest))
                        StatTile(title: "Gear", value: "\(store.logbook.gear.count)")
                    }
                    if dives.isEmpty {
                        ContentUnavailableView("No dives yet", systemImage: "water.waves",
                            description: Text("Import a backup from the web app, or log your first dive."))
                    }
                }
                .padding()
            }
            .navigationTitle("Home")
        }
    }
}

struct StatTile: View {
    let title: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(value).font(.title2.weight(.semibold))
            Text(title).font(.subheadline).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(.background.secondary, in: RoundedRectangle(cornerRadius: 14))
    }
}
