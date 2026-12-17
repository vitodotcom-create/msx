import Foundation

struct Score: Codable, Hashable {
    let home: Int
    let away: Int
}

struct Match: Codable, Hashable, Identifiable {
    /// Что сообщил источник. `ended` источник не присылает — см. SnapshotBuilder.
    enum Status: String, Codable { case live, scheduled, ended }
    /// Что показываем в конкретный момент времени.
    enum Phase { case live, upcoming, awaiting, ended }

    /// Номер из liveball.sx/match/<id>; он же ключ в streams/list.json.
    let id: String
    let home: String
    let away: String
    var league: String?
    var leagueID: Int?
    var leagueLogo: URL?
    var kickoff: Date?
    var score: Score?
    var minute: String?
    var status: Status
    var pageURL: URL?
    /// На какой момент источник подтверждал эти данные.
    var confirmedAt: Date

    var title: String { "\(home) — \(away)" }

    func phase(at now: Date) -> Phase {
        switch status {
        case .ended: return .ended
        case .live:
            // Матч не идёт дольше трёх часов: старый LIVE из кэша эфиром не считаем.
            return now.timeIntervalSince(confirmedAt) > 3 * 3600 ? .ended : .live
        case .scheduled:
            guard let kickoff else { return .awaiting }
            return now.timeIntervalSince(kickoff) > 10 * 60 ? .awaiting : .upcoming
        }
    }
}

struct StreamLink: Codable, Hashable {
    let url: URL
    let expires: Date?

    init(url: URL) {
        self.url = url
        self.expires = Self.expiry(in: url.absoluteString)
    }

    func isUsable(at now: Date) -> Bool { expires.map { $0 > now } ?? true }

    /// В ссылке лежат «.выдана.истекает.» — то же правило использует scraper.js.
    static func expiry(in text: String) -> Date? {
        guard let m = text.firstMatch(of: /\.(\d{10})\.(\d{10})\./), let t = TimeInterval(m.2) else { return nil }
        return Date(timeIntervalSince1970: t)
    }
}

struct Snapshot: Codable, Equatable {
    var matches: [Match]
    var streams: [String: StreamLink]
    /// «обновлено 19:12» из самого источника.
    var sourceUpdatedAt: Date?
    var fetchedAt: Date

    var dataDate: Date { sourceUpdatedAt ?? fetchedAt }
    func isStale(at now: Date) -> Bool { now.timeIntervalSince(dataDate) > Config.staleAfter }

    func match(_ id: String) -> Match? { matches.first { $0.id == id } }

    func stream(for match: Match, at now: Date) -> StreamLink? {
        guard match.phase(at: now) != .ended, let s = streams[match.id], s.isUsable(at: now) else { return nil }
        return s
    }
}
