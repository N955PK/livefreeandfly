import SwiftUI

struct GearView: View {
    @EnvironmentObject var store: LogbookStore

    var body: some View {
        NavigationStack {
            List {
                ForEach(types, id: \.self) { type in
                    Section(type) {
                        ForEach(store.logbook.gear.filter { $0.type == type }) { g in
                            HStack {
                                Text(g.name)
                                Spacer()
                                if g.isDefault {
                                    Text("Default").font(.caption.weight(.semibold))
                                        .padding(.horizontal, 8).padding(.vertical, 2)
                                        .background(Color.accentColor.opacity(0.15), in: Capsule())
                                        .foregroundStyle(Color.accentColor)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Gear")
            .overlay {
                if store.logbook.gear.isEmpty {
                    ContentUnavailableView("No gear yet", systemImage: "wrench.and.screwdriver",
                        description: Text("Add your computer, regulators, and BCD to get service reminders."))
                }
            }
        }
    }

    private var types: [String] {
        Array(Set(store.logbook.gear.map { $0.type })).sorted()
    }
}
