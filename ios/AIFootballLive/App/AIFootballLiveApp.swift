import SwiftUI

@main
struct AIFootballLiveApp: App {
    @StateObject private var store = MatchStore()
    @State private var path: [String] = []
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            NavigationStack(path: $path) {
                HomeView()
                    .navigationDestination(for: String.self) { MatchView(id: $0) }
            }
            .environmentObject(store)
            .environment(\.locale, Locale(identifier: "ru_RU"))
            .tint(Theme.accent)
            .preferredColorScheme(.dark)
            .task(id: scenePhase) { if scenePhase == .active { await store.poll() } }
            .onOpenURL { url in if let id = Config.matchID(from: url) { path = [id] } }
            #if DEBUG
            .onAppear { // только для снимков экрана на симуляторе: -openMatch first
                guard UserDefaults.standard.string(forKey: "openMatch") == "first" else { return }
                Task {
                    for _ in 0..<40 where path.isEmpty {
                        if let s = store.snapshot,
                           let m = MatchOrder.sorted(s.matches, favorites: [], now: Date()).first { path = [m.id] }
                        try? await Task.sleep(for: .milliseconds(500))
                    }
                }
            }
            #endif
        }
    }
}
