import SwiftUI

@main
struct SlateApp: App {
    @StateObject private var store = LogbookStore()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .preferredColorScheme(colorScheme)
        }
    }

    private var colorScheme: ColorScheme? {
        switch store.logbook.settings.theme {
        case "light": return .light
        case "dark": return .dark
        default: return nil
        }
    }
}
