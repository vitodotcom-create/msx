import SwiftUI
import XCTest
@testable import AIFootballLive

/// Ответ сети для тестов: данные или ошибка на каждый адрес.
private struct StubLoader: DataLoading {
    let reply: @Sendable (URL) throws -> Data
    func load(_ url: URL) async throws -> Data { try reply(url) }
}

final class AIFootballTests: XCTestCase {
    /// Момент, когда был сохранён Fixtures/liveball.json: 17.12.2026 19:13 по Еревану.
    private let now = ISO8601DateFormatter().date(from: "2026-12-17T19:13:00+04:00")!
    private var dir: URL!

    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    override func tearDown() { try? FileManager.default.removeItem(at: dir) }

    private func fixture() throws -> Data {
        try Data(contentsOf: XCTUnwrap(Bundle(for: Self.self).url(forResource: "liveball", withExtension: "json")))
    }
    private func link(_ id: String, expires: Date) -> String {
        "https://example.com/t/v2.1.abc.1797520068.\(Int(expires.timeIntervalSince1970)).sig/\(id)/index.m3u8?sha=1"
    }
    private func streamData(expires: Date) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["1585857": link("a", expires: expires), "1601875": link("b", expires: expires)])
    }
    private func snapshot() throws -> Snapshot {
        SnapshotBuilder.build(feed: try FeedParser.matches(from: fixture(), now: now),
                              streams: try FeedParser.streams(from: streamData(expires: now.addingTimeInterval(7200))), previous: nil, now: now)
    }

    func testRealFeed() throws {
        let feed = try FeedParser.matches(from: fixture(), now: now)
        XCTAssertEqual(feed.matches.count, 12, "плитка «LiveBall» матчем не считается")
        let live = try XCTUnwrap(feed.matches.first { $0.id == "1585857" })
        XCTAssertEqual([live.home, live.away], ["Мардин", "Сариер"])
        XCTAssertEqual(live.score, Score(home: 1, away: 1))
        XCTAssertEqual(live.minute, "48′")
        XCTAssertEqual(live.leagueID, 204)
        XCTAssertEqual(live.phase(at: now), .live)
        XCTAssertEqual(live.pageURL?.absoluteString, "https://liveball.sx/match/1585857#player_block")
        let next = try XCTUnwrap(feed.matches.first { $0.id == "1603111" })
        XCTAssertEqual(next.kickoff, ISO8601DateFormatter().date(from: "2026-12-17T16:00:00Z"))
        XCTAssertNil(next.score)
        XCTAssertEqual(feed.updatedAt, ISO8601DateFormatter().date(from: "2026-12-17T15:12:00Z"))
    }

    func testPastKickoffWithoutLiveIsNotShownAsLive() throws {
        let m = try XCTUnwrap(FeedParser.matches(from: fixture(), now: now).matches.first { $0.id == "1657489" })
        XCTAssertEqual(m.phase(at: now), .awaiting)
    }

    func testBrokenTilesAndDuplicates() throws {
        let json = """
        {"items":[{"title":5},{"title":"А — Б","action":"link:https://liveball.sx/match/1#player_block","titleFooter":"17.12 · 20:00"},
        {"title":"А — Б","action":"link:https://liveball.sx/match/1#player_block","titleFooter":"● LIVE "},
        {"title":"Без действия — Нет"},{"title":"Нет разделителя","action":"link:https://liveball.sx/match/2"},
        {"title":"В — Г","action":"link:https://liveball.sx/match/v-g-3","titleFooter":"45.99 · 77:00","titleHeader":""}]}
        """
        let m = try FeedParser.matches(from: Data(json.utf8), now: now).matches
        XCTAssertEqual(m.map(\.id), ["1", "3"])
        XCTAssertEqual(m[0].status, .live)
        XCTAssertNil(m[0].score); XCTAssertNil(m[0].minute)
        XCTAssertNil(m[1].kickoff); XCTAssertNil(m[1].league); XCTAssertNil(m[1].leagueLogo)
    }

    func testBadJSON() {
        XCTAssertThrowsError(try FeedParser.matches(from: Data("<html>".utf8), now: now)) { XCTAssertEqual($0 as? FeedError, .badJSON) }
        XCTAssertThrowsError(try FeedParser.streams(from: Data("oops".utf8)))
        XCTAssertEqual(try FeedParser.streams(from: Data("[]".utf8)), [:])
        XCTAssertEqual(try FeedParser.streams(from: Data(#"{"1":"http://insecure/a","2":7,"3":"https://ok.com/a"}"#.utf8)).keys.sorted(), ["3"])
    }

    func testYearAndMidnight() {
        let newYear = ISO8601DateFormatter().date(from: "2026-12-31T22:00:00+04:00")!
        XCTAssertEqual(FeedParser.kickoff("01.01 · 01:00", now: newYear), newYear.addingTimeInterval(3 * 3600))
        let midnight = ISO8601DateFormatter().date(from: "2026-12-18T00:03:00+04:00")!
        XCTAssertEqual(FeedParser.updatedAt("обновлено 23:58", now: midnight), midnight.addingTimeInterval(-300))
    }

    func testStreamMatchingAndExpiry() throws {
        let s = try snapshot()
        let live = try XCTUnwrap(s.match("1585857"))
        XCTAssertNotNil(s.stream(for: live, at: now))
        XCTAssertNil(s.stream(for: live, at: now.addingTimeInterval(7201)), "истёкшую ссылку не показываем")
        XCTAssertNil(s.stream(for: try XCTUnwrap(s.match("1603113")), at: now), "матч без ссылки")
    }

    func testEndedMatchKeepsLastScoreAndKickoffSurvives() throws {
        var old = try snapshot()
        old.matches[old.matches.firstIndex { $0.id == "1603111" }!].confirmedAt = now
        let later = now.addingTimeInterval(3600)
        let json = #"{"items":[{"title":"Аль-Хиляль — Абха","action":"link:https://liveball.sx/match/1603111","titleFooter":"● LIVE 10′ · 1 : 0"}]}"#
        let s = SnapshotBuilder.build(feed: try FeedParser.matches(from: Data(json.utf8), now: later), streams: nil, previous: old, now: later)
        XCTAssertEqual(s.match("1603111")?.kickoff, old.match("1603111")?.kickoff)
        XCTAssertEqual(s.match("1585857")?.phase(at: later), .ended)
        XCTAssertEqual(s.match("1585857")?.score, Score(home: 1, away: 1))
        XCTAssertNil(s.stream(for: try XCTUnwrap(s.match("1585857")), at: later))
        XCTAssertNil(s.match("1553135"), "не начавшийся матч, убранный источником, не считается завершённым")
        let nextDay = SnapshotBuilder.build(feed: .init(matches: [], updatedAt: nil), streams: nil, previous: s, now: now.addingTimeInterval(26 * 3600))
        XCTAssertTrue(nextDay.matches.isEmpty)
    }

    func testOldLiveIsNotLive() throws {
        let m = try XCTUnwrap(snapshot().match("1585857"))
        XCTAssertEqual(m.phase(at: now.addingTimeInterval(4 * 3600)), .ended)
    }

    func testOfflineReturnsCache() async throws {
        let feed = try fixture(), links = try streamData(expires: now.addingTimeInterval(7200))
        let ok = MatchRepository(loader: StubLoader { $0 == Config.streamList ? links : feed }, directory: dir)
        let first = await ok.refresh(now: now)
        XCTAssertNil(first.error); XCTAssertFalse(first.streamsFailed)
        let off = MatchRepository(loader: StubLoader { _ in throw FeedError.offline }, directory: dir)
        let second = await off.refresh(now: now.addingTimeInterval(1800))
        XCTAssertEqual(second.error, .offline)
        XCTAssertEqual(second.snapshot, first.snapshot)
        XCTAssertEqual(second.snapshot?.isStale(at: now.addingTimeInterval(1800)), true)
    }

    func testNoCacheAndServerError() async {
        let r = await MatchRepository(loader: StubLoader { _ in throw FeedError.badStatus(500) }, directory: dir).refresh(now: now)
        XCTAssertNil(r.snapshot); XCTAssertEqual(r.error, .badStatus(500))
    }

    func testFallbackFeedAndMissingStreams() async throws {
        let feed = try fixture()
        let r = await MatchRepository(loader: StubLoader { url in
            if url == Config.matchFeeds[1] { return feed }
            throw FeedError.badStatus(404)
        }, directory: dir).refresh(now: now)
        XCTAssertNil(r.error); XCTAssertTrue(r.streamsFailed); XCTAssertEqual(r.snapshot?.matches.count, 12)
    }

    func testDeepLinks() {
        XCTAssertEqual(Config.matchID(from: Config.matchURL("1601875")), "1601875")
        for bad in ["aifootball://match/", "aifootball://match/abc", "aifootball://other/1", "https://match/1"] {
            XCTAssertNil(Config.matchID(from: URL(string: bad)!), bad)
        }
    }

    func testWidgetSelection() throws {
        let s = try snapshot()
        func ids(_ scope: MatchOrder.Scope, fav: Set<String> = [], leagues: Set<String> = []) -> [String] {
            MatchOrder.forWidget(s, scope: scope, favorites: fav, leagues: leagues, now: now).map(\.id)
        }
        XCTAssertEqual(Set(ids(.all).prefix(3)), ["1585857", "1601875", "1603113"])
        XCTAssertEqual(Array(ids(.all)[3...5]), ["1603111", "1657301", "1648192"], "ближайшие идут по времени")
        XCTAssertFalse(ids(.all).contains("1657489"), "матч, зависший на два часа, в виджет не попадает")
        XCTAssertEqual(ids(.favorites, fav: ["Порту"]), ["1651282"])
        XCTAssertEqual(Set(ids(.withStream)), ["1585857", "1601875"])
        XCTAssertEqual(Set(ids(.all, leagues: ["Про-лига"])), ["1603113", "1603111"])
    }

    /// Рисует виджеты в PNG, чтобы посмотреть на них после сборки.
    @MainActor func testRenderWidgets() async throws {
        guard let out = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"] else { throw XCTSkip("SNAPSHOT_DIR не задан") }
        let s = try snapshot()
        let matches = Array(MatchOrder.forWidget(s, scope: .all, favorites: ["Карабах"], leagues: [], now: now).prefix(6))
        let logos = await LogoStore.images(for: matches.compactMap(\.leagueLogo))
        let full = WidgetContent(snapshot: s, matches: matches, logos: logos, favorites: ["Карабах"], now: now)
        var next = full; next.matches = matches.filter { $0.phase(at: now) == .upcoming }; next.logos = [:]
        let empty = WidgetContent(snapshot: nil, matches: [], loadFailed: true, now: now)
        var old = full; old.now = now.addingTimeInterval(1800); old.loadFailed = true
        for (name, c) in [("full", full), ("upcoming", next), ("empty", empty), ("stale", old)] {
            let views: [(String, CGSize, AnyView)] = [
                ("small", CGSize(width: 158, height: 158), AnyView(SmallMatchView(content: c))),
                ("medium", CGSize(width: 338, height: 158), AnyView(MatchListView(content: c, maxRows: 3, large: false))),
                ("large", CGSize(width: 338, height: 354), AnyView(MatchListView(content: c, maxRows: 6, large: true))),
            ]
            for (size, box, view) in views {
                let r = ImageRenderer(content: view.padding(16).frame(width: box.width, height: box.height)
                    .background(Theme.backdrop).clipShape(RoundedRectangle(cornerRadius: 24)).environment(\.colorScheme, .dark))
                r.scale = 3
                try XCTUnwrap(r.uiImage?.pngData()).write(to: URL(fileURLWithPath: out).appendingPathComponent("widget-\(size)-\(name).png"))
            }
        }
    }
}
