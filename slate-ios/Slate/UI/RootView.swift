import SwiftUI

enum SlateTab: Hashable { case home, dives, add, gear, more }

/// The four pages and the Add button, in a native tab bar. Add does not open a page: it asks what to add.
struct RootView: View {
    @EnvironmentObject var store: LogbookStore
    @State private var tab: SlateTab = .home
    @State private var shown: SlateTab = .home
    @State private var showAdd = false
    @State private var showImport = false

    var body: some View {
        TabView(selection: $tab) {
            HomeView()
                .tabItem { Label("Home", systemImage: "house") }
                .tag(SlateTab.home)
            DivesView()
                .tabItem { Label("Dives", systemImage: "list.bullet") }
                .tag(SlateTab.dives)
            Color.clear
                .tabItem { Label("Add", systemImage: "plus.circle.fill") }
                .tag(SlateTab.add)
            GearView()
                .tabItem { Label("Gear", systemImage: "wrench.and.screwdriver") }
                .tag(SlateTab.gear)
            MoreView()
                .tabItem { Label("More", systemImage: "ellipsis") }
                .tag(SlateTab.more)
        }
        .tint(Color.accentColor)
        .onChange(of: tab) { _, newValue in
            if newValue == .add {
                tab = shown
                showAdd = true
            } else {
                shown = newValue
            }
        }
        .confirmationDialog("Add", isPresented: $showAdd, titleVisibility: .visible) {
            Button("Log a dive") {}
            Button("Add gear") {}
            Button("Import dives") { showImport = true }
            Button("Cancel", role: .cancel) {}
        }
        .fileImporter(isPresented: $showImport, allowedContentTypes: [.json]) { result in
            if case .success(let url) = result {
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                if let data = try? Data(contentsOf: url) { _ = try? store.importBackup(data) }
            }
        }
    }
}
