import SwiftUI
import WidgetKit

struct MatchesEntry: TimelineEntry {
    let date: Date
    var content: WidgetContent
}

struct MatchesProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> MatchesEntry {
        // Система рисует это серыми плашками, пока нет данных.
        let m = Match(id: "0", home: "Хозяева", away: "Гости", status: .scheduled, confirmedAt: .now)
        return MatchesEntry(date: .now, content: WidgetContent(snapshot: nil, matches: [m], now: .now))
    }

    func snapshot(for configuration: MatchesWidgetIntent, in context: Context) async -> MatchesEntry {
        let cached = MatchRepository().cached()
        let result = cached == nil ? await MatchRepository().refresh() : MatchRepository.Result(snapshot: cached)
        return await entry(result, configuration, at: .now)
    }

    func timeline(for configuration: MatchesWidgetIntent, in context: Context) async -> Timeline<MatchesEntry> {
        let result = await MatchRepository().refresh()
        let now = Date()
        let first = await entry(result, configuration, at: now)
        let snapshot = result.snapshot
        // Без новой загрузки меняются только подписи: матч начался, ссылка истекла, данные устарели.
        var moments = (snapshot?.matches ?? []).compactMap { $0.status == .scheduled ? $0.kickoff?.addingTimeInterval(601) : nil }
        moments += (snapshot?.streams.values.compactMap(\.expires) ?? [])
        if let d = snapshot?.dataDate { moments.append(d.addingTimeInterval(Config.staleAfter + 1)) }
        let later = Set(moments.filter { $0 > now && $0 < now.addingTimeInterval(4 * 3600) }).sorted().prefix(12)
        let entries = [first] + later.map { date in
            var e = make(result, configuration, at: date)
            e.content.logos = first.content.logos
            return e
        }
        return Timeline(entries: entries, policy: .after(nextLoad(snapshot, failed: result.error != nil, now: now)))
    }

    /// iOS даёт виджету несколько десятков обновлений в сутки, поэтому чаще просим только во время матчей.
    private func nextLoad(_ s: Snapshot?, failed: Bool, now: Date) -> Date {
        let base = TimeInterval(SharedStore.widgetMinutes * 60)
        if failed || s == nil { return now.addingTimeInterval(base) }
        if s!.matches.contains(where: { [.live, .awaiting].contains($0.phase(at: now)) }) { return now.addingTimeInterval(base) }
        let next = s!.matches.compactMap(\.kickoff).filter { $0 > now }.min()?.addingTimeInterval(120)
        return min(next ?? .distantFuture, now.addingTimeInterval(max(base, 3600)))
    }

    private func entry(_ r: MatchRepository.Result, _ c: MatchesWidgetIntent, at date: Date) async -> MatchesEntry {
        var e = make(r, c, at: date)
        e.content.logos = await LogoStore.images(for: e.content.matches.compactMap(\.leagueLogo))
        return e
    }

    private func make(_ r: MatchRepository.Result, _ c: MatchesWidgetIntent, at date: Date) -> MatchesEntry {
        let favorites = SharedStore.favoriteTeams
        let matches = r.snapshot.map {
            MatchOrder.forWidget($0, scope: c.scope.scope, favorites: favorites, leagues: SharedStore.preferredLeagues, now: date)
        } ?? []
        return MatchesEntry(date: date, content: WidgetContent(
            snapshot: r.snapshot, matches: Array(matches.prefix(6)), favorites: favorites,
            scope: c.scope.scope, loadFailed: r.error != nil, now: date))
    }
}

struct MatchesWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: MatchesEntry

    var body: some View {
        Group {
            switch family {
            case .systemSmall:
                SmallMatchView(content: entry.content)
                    .widgetURL(entry.content.matches.first.map { Config.matchURL($0.id) })
            case .systemLarge:
                MatchListView(content: entry.content, maxRows: 6, large: true)
            default:
                MatchListView(content: entry.content, maxRows: 3, large: false)
            }
        }
        .containerBackground(for: .widget) { Theme.backdrop }
        .environment(\.colorScheme, .dark)
    }
}

struct MatchesWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "MatchesWidget", intent: MatchesWidgetIntent.self, provider: MatchesProvider()) {
            MatchesWidgetView(entry: $0)
        }
        .configurationDisplayName("AI Football Live")
        .description("Матчи в эфире и ближайшие. Нажмите на матч, чтобы открыть его.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

@main
struct AIFootballWidgetBundle: WidgetBundle {
    var body: some Widget { MatchesWidget() }
}
