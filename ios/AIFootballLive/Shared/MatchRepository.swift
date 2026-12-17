import Foundation

protocol DataLoading: Sendable {
    func load(_ url: URL) async throws -> Data
}

struct HTTPLoader: DataLoading {
    func load(_ url: URL) async throws -> Data {
        // Метка времени обходит пятиминутный кэш CDN, так же делает tv.html.
        let fresh = url.appending(queryItems: [URLQueryItem(name: "t", value: String(Int(Date().timeIntervalSince1970)))])
        let request = URLRequest(url: fresh, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard (200..<300).contains(code) else { throw FeedError.badStatus(code) }
            return data
        } catch let e as URLError {
            switch e.code {
            case .notConnectedToInternet, .dataNotAllowed, .networkConnectionLost: throw FeedError.offline
            case .timedOut: throw FeedError.timeout
            case .cancelled: throw CancellationError()
            default: throw FeedError.network
            }
        }
    }
}

/// Объединяет матчи и ссылки на трансляции. Одинаково работает в приложении и в виджете.
struct MatchRepository {
    struct Result {
        var snapshot: Snapshot?
        /// Матчи не обновились; в snapshot лежит прошлый сохранённый ответ.
        var error: FeedError?
        /// Матчи свежие, но список трансляций не загрузился.
        var streamsFailed = false
    }

    var loader: DataLoading = HTTPLoader()
    var directory: URL = SharedStore.directory

    func cached() -> Snapshot? { SharedStore.loadSnapshot(from: directory) }

    func refresh(now: Date = Date()) async -> Result {
        async let streamTask = loadStreams()
        let previous = cached()
        do {
            let feed = try await loadFeed(now: now)
            let streams = await streamTask
            let snapshot = SnapshotBuilder.build(feed: feed, streams: streams, previous: previous, now: now)
            SharedStore.save(snapshot, to: directory)
            return Result(snapshot: snapshot, streamsFailed: streams == nil)
        } catch is CancellationError {
            return Result(snapshot: previous)
        } catch {
            return Result(snapshot: previous, error: error as? FeedError ?? .network)
        }
    }

    private func loadFeed(now: Date) async throws -> FeedParser.Feed {
        var last: Error = FeedError.network
        for url in Config.matchFeeds {
            do { return try FeedParser.matches(from: try await loader.load(url), now: now) }
            catch is CancellationError { throw CancellationError() }
            catch { last = error }
        }
        throw last
    }

    private func loadStreams() async -> [String: StreamLink]? {
        guard let data = try? await loader.load(Config.streamList) else { return nil }
        return try? FeedParser.streams(from: data)
    }
}
