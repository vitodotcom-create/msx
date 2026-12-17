import Foundation

enum FeedError: LocalizedError, Equatable {
    case badStatus(Int)
    case badJSON
    case offline
    case timeout
    case network

    var errorDescription: String? {
        switch self {
        case .badStatus(let c): return "Источник ответил ошибкой \(c)."
        case .badJSON: return "Источник прислал данные в незнакомом формате."
        case .offline: return "Нет подключения к интернету."
        case .timeout: return "Источник не ответил вовремя."
        case .network: return "Не удалось связаться с источником."
        }
    }
}

/// Разбор data/liveball.json (плитки MSX) и streams/list.json.
enum FeedParser {
    struct Feed {
        var matches: [Match]
        var updatedAt: Date?
    }

    private struct Root: Decodable { let items: [Lossy] }
    private struct Item: Decodable {
        let title: String
        let titleHeader: String?
        let titleFooter: String?
        let image: String?
        let action: String?
    }
    /// Одна испорченная плитка не должна ломать весь список.
    private struct Lossy: Decodable {
        let item: Item?
        init(from decoder: Decoder) throws { item = try? Item(from: decoder) }
    }

    static func matches(from data: Data, now: Date) throws -> Feed {
        guard let root = try? JSONDecoder().decode(Root.self, from: data) else { throw FeedError.badJSON }
        let items = root.items.compactMap(\.item)
        let updated = items.lazy.compactMap { updatedAt($0.titleFooter, now: now) }.first
        var seen: [String: Int] = [:]
        var result: [Match] = []
        for m in items.compactMap({ match($0, now: now, confirmed: updated ?? now) }) {
            if let i = seen[m.id] {
                if m.status == .live && result[i].status != .live { result[i] = m }
            } else {
                seen[m.id] = result.count
                result.append(m)
            }
        }
        return Feed(matches: result, updatedAt: updated)
    }

    static func streams(from data: Data) throws -> [String: StreamLink] {
        guard let json = try? JSONSerialization.jsonObject(with: data) else { throw FeedError.badJSON }
        if json is [Any] { return [:] } // пустой список проект иногда пишет массивом
        guard let dict = json as? [String: Any] else { throw FeedError.badJSON }
        return dict.compactMapValues { value in
            guard let s = value as? String, let u = URL(string: s), u.scheme == "https", u.host != nil else { return nil }
            return StreamLink(url: u)
        }
    }

    private static func match(_ i: Item, now: Date, confirmed: Date) -> Match? {
        guard let action = i.action, let idMatch = action.firstMatch(of: /\/match\/(?:[A-Za-z0-9-]*-)?(\d+)/) else { return nil }
        let teams = i.title.components(separatedBy: " — ")
        guard teams.count == 2, !teams[0].isEmpty, !teams[1].isEmpty else { return nil }
        let logo = i.image.flatMap { URL(string: $0) }.flatMap { $0.scheme == "https" ? $0 : nil }
        let leagueID = i.image?.firstMatch(of: /leagues\/(\d+)/).flatMap { Int($0.1) }
        let footer = i.titleFooter ?? ""
        let live = footer.contains("LIVE")
        var m = Match(id: String(idMatch.1), home: teams[0], away: teams[1],
                      league: i.titleHeader.flatMap { $0.isEmpty ? nil : $0 }, leagueID: leagueID,
                      leagueLogo: logo, kickoff: nil, score: nil, minute: nil,
                      status: live ? .live : .scheduled,
                      pageURL: URL(string: action.replacing(/^link:(window:)?/, with: "")), confirmedAt: confirmed)
        if live {
            // «● LIVE 48′ · 1 : 1»: минута и счёт бывают пустыми
            let tail = footer.components(separatedBy: "LIVE").last ?? ""
            for part in tail.components(separatedBy: "·").map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) }) where !part.isEmpty {
                if let s = part.firstMatch(of: /^(\d{1,2})\s*[:\-–]\s*(\d{1,2})/), let h = Int(s.1), let a = Int(s.2) {
                    m.score = Score(home: h, away: a)
                } else {
                    m.minute = part
                }
            }
        } else {
            m.kickoff = kickoff(footer, now: now)
        }
        return m
    }

    /// «17.12 · 20:00» по Еревану. Года нет, поэтому берём ближайший к сегодняшнему дню.
    static func kickoff(_ text: String, now: Date) -> Date? {
        guard let m = text.firstMatch(of: /(\d{2})\.(\d{2})\s*·\s*(\d{2}):(\d{2})/),
              let day = Int(m.1), let month = Int(m.2), let hour = Int(m.3), let minute = Int(m.4),
              (1...31).contains(day), (1...12).contains(month), hour < 24, minute < 60 else { return nil }
        let cal = sourceCalendar
        let year = cal.component(.year, from: now)
        return (year - 1...year + 1)
            .compactMap { cal.date(from: DateComponents(year: $0, month: month, day: day, hour: hour, minute: minute)) }
            .min { abs($0.timeIntervalSince(now)) < abs($1.timeIntervalSince(now)) }
    }

    /// «Все матчи · обновлено 19:12» → последний такой момент в прошлом.
    static func updatedAt(_ text: String?, now: Date) -> Date? {
        guard let m = text?.firstMatch(of: /обновлено (\d{2}):(\d{2})/), let h = Int(m.1), let min = Int(m.2), h < 24, min < 60 else { return nil }
        let cal = sourceCalendar
        guard let d = cal.date(bySettingHour: h, minute: min, second: 0, of: now) else { return nil }
        return d.timeIntervalSince(now) > 5 * 60 ? cal.date(byAdding: .day, value: -1, to: d) : d
    }

    private static var sourceCalendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = Config.sourceTimeZone
        return c
    }
}

/// Соединяет новый ответ источника с тем, что уже известно.
enum SnapshotBuilder {
    static func build(feed: FeedParser.Feed, streams: [String: StreamLink]?, previous: Snapshot?, now: Date) -> Snapshot {
        let old = Dictionary((previous?.matches ?? []).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var matches = feed.matches.map { m -> Match in
            var m = m
            // Во время эфира источник не пишет время начала — берём запомненное.
            if m.kickoff == nil { m.kickoff = old[m.id]?.kickoff }
            return m
        }
        let ids = Set(matches.map(\.id))
        // Завершённые матчи источник просто убирает. Если матч шёл и пропал, оставляем его с последним счётом на сутки;
        // интерфейс прямо пишет, что счёт последний известный, а не официальный итог.
        for var m in previous?.matches ?? [] where !ids.contains(m.id) && m.status != .scheduled {
            guard now.timeIntervalSince(m.confirmedAt) < 24 * 3600 else { continue }
            m.status = .ended
            matches.append(m)
        }
        let links = (streams ?? previous?.streams ?? [:]).filter { $0.value.isUsable(at: now) }
        return Snapshot(matches: matches, streams: links, sourceUpdatedAt: feed.updatedAt, fetchedAt: now)
    }
}
