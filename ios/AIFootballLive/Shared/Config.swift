import Foundation

/// Адреса существующего проекта msx. Приложение их только читает.
enum Config {
    static let appGroup = "group.com.vitodotcom.aifootball"
    static let urlScheme = "aifootball"

    /// Плитки матчей: сначала GitHub Pages, затем та же ветка напрямую.
    static let matchFeeds = [
        URL(string: "https://vitodotcom-create.github.io/msx/data/liveball.json")!,
        URL(string: "https://raw.githubusercontent.com/vitodotcom-create/msx/claude/focused-ritchie-npbods/data/liveball.json")!,
    ]
    /// {"номер матча": "ссылка на поток"}
    static let streamList = URL(string: "https://raw.githubusercontent.com/vitodotcom-create/msx/main/streams/list.json")!

    /// Время в titleFooter всегда ереванское, год в нём не указан.
    static let sourceTimeZone = TimeZone(identifier: "Asia/Yerevan")!
    static let staleAfter: TimeInterval = 20 * 60

    static func matchURL(_ id: String) -> URL { URL(string: "\(urlScheme)://match/\(id)")! }

    /// aifootball://match/1601875 → "1601875"
    static func matchID(from url: URL) -> String? {
        guard url.scheme?.lowercased() == urlScheme, url.host == "match" else { return nil }
        let id = url.lastPathComponent
        return !id.isEmpty && id.allSatisfy(\.isNumber) ? id : nil
    }
}
