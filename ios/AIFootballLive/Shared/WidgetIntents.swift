import AppIntents
import WidgetKit

enum WidgetScope: String, AppEnum {
    case all, favorites, withStream
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Матчи"
    static var caseDisplayRepresentations: [WidgetScope: DisplayRepresentation] = [
        .all: "Все матчи", .favorites: "Избранные команды", .withStream: "Только с трансляцией",
    ]
    var scope: MatchOrder.Scope { MatchOrder.Scope(rawValue: rawValue) ?? .all }
}

struct MatchesWidgetIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Футбольные матчи"
    static var description = IntentDescription("Какие матчи показывать в виджете.")
    @Parameter(title: "Показывать", default: .all) var scope: WidgetScope
}

/// Кнопка на виджете. После нажатия iOS сама заново запрашивает timeline.
struct RefreshMatchesIntent: AppIntent {
    static var title: LocalizedStringResource = "Обновить матчи"
    static var isDiscoverable = false
    func perform() async throws -> some IntentResult { .result() }
}
