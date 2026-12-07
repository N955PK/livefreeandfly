import SwiftUI

struct MoreView: View {
    @EnvironmentObject var store: LogbookStore
    @State private var exporting = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Preferences") {
                    Picker("Units", selection: Binding(
                        get: { store.logbook.settings.metric },
                        set: { v in store.update { $0.settings.metric = v } })) {
                        Text("Metric").tag(true)
                        Text("Imperial").tag(false)
                    }
                    Picker("Theme", selection: Binding(
                        get: { store.logbook.settings.theme },
                        set: { v in store.update { $0.settings.theme = v } })) {
                        Text("Auto").tag("auto")
                        Text("Light").tag("light")
                        Text("Dark").tag("dark")
                    }
                }
                Section("Gradient factors") {
                    Stepper("Low \(Int(store.logbook.settings.gfLow))", value: Binding(
                        get: { store.logbook.settings.gfLow },
                        set: { v in store.update { $0.settings.gfLow = v } }), in: 5...100, step: 5)
                    Stepper("High \(Int(store.logbook.settings.gfHigh))", value: Binding(
                        get: { store.logbook.settings.gfHigh },
                        set: { v in store.update { $0.settings.gfHigh = v } }), in: 20...120, step: 5)
                }
                Section("Data") {
                    Button("Export a backup") { exporting = true }
                }
                if let e = store.loadError {
                    Section { Text(e).foregroundStyle(.red) }
                }
            }
            .navigationTitle("More")
            .fileExporter(isPresented: $exporting,
                          document: BackupDocument(data: (try? store.backupData()) ?? Data()),
                          contentType: .json, defaultFilename: "slate-backup") { _ in }
        }
    }
}
