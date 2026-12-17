import Foundation

/// Кэш и настройки, общие для приложения и виджета. Если App Group недоступна
/// (такое бывает при установке через сторонние программы), каждая часть хранит своё и виджет продолжает работать.
enum SharedStore {
    static let container: URL? = {
        // AltStore и похожие программы переименовывают группу и пишут новое имя сюда.
        let renamed = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] ?? []
        return (renamed + [Config.appGroup]).lazy
            .compactMap { id in FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id).map { (id, $0) } }
            .first.map { groupID = $0.0; return $0.1 }
    }()
    private static var groupID: String?
    static var isShared: Bool { container != nil }

    static let defaults: UserDefaults = {
        _ = container
        return groupID.flatMap { UserDefaults(suiteName: $0) } ?? .standard
    }()

    static let directory: URL = {
        let base = container ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("AIFootball", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    static func loadSnapshot(from dir: URL = directory) -> Snapshot? {
        guard let data = try? Data(contentsOf: dir.appendingPathComponent("snapshot.json")) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: data)
    }

    static func save(_ snapshot: Snapshot, to dir: URL = directory) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        try? data.write(to: dir.appendingPathComponent("snapshot.json"), options: .atomic)
    }

    static var favoriteTeams: Set<String> {
        get { Set(defaults.stringArray(forKey: "favoriteTeams") ?? []) }
        set { defaults.set(newValue.sorted(), forKey: "favoriteTeams") }
    }
    /// Пусто = все турниры.
    static var preferredLeagues: Set<String> {
        get { Set(defaults.stringArray(forKey: "preferredLeagues") ?? []) }
        set { defaults.set(newValue.sorted(), forKey: "preferredLeagues") }
    }
    /// Желаемый интервал; окончательно время выбирает iOS.
    static var widgetMinutes: Int {
        get { max(10, defaults.object(forKey: "widgetMinutes") as? Int ?? 15) }
        set { defaults.set(newValue, forKey: "widgetMinutes") }
    }
}
