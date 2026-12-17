import Foundation

enum MatchOrder {
    /// Порядок топ-лиг взят из tv.html (TOPL).
    private static let top = [2, 3, 848, 39, 140, 135, 78, 61, 94, 88, 235, 342, 45, 143, 137, 81, 66, 48, 203, 1, 4, 9]

    static func sorted(_ matches: [Match], favorites: Set<String>, now: Date) -> [Match] {
        func key(_ m: Match) -> (Int, Int, Date, Int, String) {
            let phase: Int
            switch m.phase(at: now) { case .live: phase = 0; case .upcoming: phase = 1; case .awaiting: phase = 2; case .ended: phase = 3 }
            let rank = m.leagueID.flatMap { top.firstIndex(of: $0) } ?? 999
            // Идущие — по важности лиги, остальные — сначала те, что раньше.
            let time = phase == 0 ? Date.distantPast : m.kickoff ?? .distantPast
            return (phase, isFavorite(m, favorites) ? 0 : 1, time, rank, m.id)
        }
        return matches.sorted { key($0) < key($1) }
    }

    static func isFavorite(_ m: Match, _ favorites: Set<String>) -> Bool {
        favorites.contains(m.home) || favorites.contains(m.away)
    }

    enum Scope: String { case all, favorites, withStream }

    /// Матчи для виджета: идущие и ближайшие, по желанию только избранные или с трансляцией.
    static func forWidget(_ s: Snapshot, scope: Scope, favorites: Set<String>, leagues: Set<String>, now: Date) -> [Match] {
        let pool = s.matches.filter { m in
            let phase = m.phase(at: now)
            if phase == .awaiting, let k = m.kickoff, now.timeIntervalSince(k) > 3600 { return false }
            switch scope {
            case .favorites: return isFavorite(m, favorites)
            case .withStream: return s.stream(for: m, at: now) != nil
            case .all: return leagues.isEmpty || isFavorite(m, favorites) || leagues.contains(m.league ?? "")
            }
        }
        return sorted(pool, favorites: favorites, now: now)
    }
}
