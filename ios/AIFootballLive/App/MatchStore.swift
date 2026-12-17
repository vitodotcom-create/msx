import SwiftUI
import WidgetKit

@MainActor
final class MatchStore: ObservableObject {
    @Published private(set) var snapshot: Snapshot?
    @Published private(set) var isLoading = false
    @Published private(set) var error: String?
    @Published private(set) var streamsFailed = false
    @Published private(set) var now = Date()
    @Published var favorites: Set<String> { didSet { SharedStore.favoriteTeams = favorites; reloadWidgets() } }
    @Published var leagues: Set<String> { didSet { SharedStore.preferredLeagues = leagues; reloadWidgets() } }
    @Published var widgetMinutes: Int { didSet { SharedStore.widgetMinutes = widgetMinutes; reloadWidgets() } }

    private let repository: MatchRepository

    init(repository: MatchRepository = MatchRepository()) {
        self.repository = repository
        snapshot = repository.cached()
        favorites = SharedStore.favoriteTeams
        leagues = SharedStore.preferredLeagues
        widgetMinutes = SharedStore.widgetMinutes
    }

    func refresh() async {
        guard !isLoading else { return }
        isLoading = true
        let result = await repository.refresh()
        let changed = result.snapshot?.matches != snapshot?.matches || result.snapshot?.streams != snapshot?.streams
        snapshot = result.snapshot
        error = result.error?.errorDescription
        streamsFailed = result.streamsFailed
        now = Date()
        isLoading = false
        if changed { reloadWidgets() }
    }

    /// Пока приложение открыто, данные обновляются раз в минуту. Отмена задачи останавливает цикл.
    func poll() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(for: .seconds(60))
        }
    }

    func toggleFavorite(_ team: String) {
        if favorites.contains(team) { favorites.remove(team) } else { favorites.insert(team) }
    }

    func stream(for m: Match) -> StreamLink? { snapshot?.stream(for: m, at: Date()) }

    var knownLeagues: [String] {
        Set((snapshot?.matches ?? []).compactMap(\.league)).union(leagues).sorted()
    }

    private func reloadWidgets() { WidgetCenter.shared.reloadAllTimelines() }
}
