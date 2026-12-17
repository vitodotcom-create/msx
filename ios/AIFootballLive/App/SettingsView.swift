import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var store: MatchStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if store.favorites.isEmpty {
                        Text("Откройте матч и нажмите звёздочку под командой.").foregroundStyle(.secondary)
                    }
                    ForEach(store.favorites.sorted(), id: \.self) { Text($0) }
                        .onDelete { idx in
                            let names = store.favorites.sorted()
                            store.favorites.subtract(idx.map { names[$0] })
                        }
                } header: { Text("Избранные команды") }

                Section {
                    ForEach(store.knownLeagues, id: \.self) { league in
                        Toggle(league, isOn: Binding(
                            get: { store.leagues.contains(league) },
                            set: { if $0 { store.leagues.insert(league) } else { store.leagues.remove(league) } }))
                    }
                } header: { Text("Турниры") } footer: {
                    Text("Если ничего не выбрано, показаны все. Матчи избранных команд видны всегда.")
                }

                Section {
                    Picker("Обновлять виджет", selection: $store.widgetMinutes) {
                        ForEach([10, 15, 30, 60], id: \.self) { Text("раз в \($0) мин").tag($0) }
                    }
                } footer: {
                    Text("Это пожелание: точное время выбирает iOS. Открытое приложение обновляется раз в минуту.")
                }

                Section("Данные") {
                    LabeledContent("Матчи и счёт", value: "LiveBall через проект msx")
                    LabeledContent("Трансляции", value: "streams/list.json")
                    if let s = store.snapshot {
                        LabeledContent("Источник обновлён", value: "\(Format.day(s.dataDate, now: store.now)), \(Format.time(s.dataDate))")
                        LabeledContent("Загружено", value: "\(Format.day(s.fetchedAt, now: store.now)), \(Format.time(s.fetchedAt))")
                    }
                    LabeledContent("Общие настройки с виджетом", value: SharedStore.isShared ? "Работают" : "Недоступны")
                }
            }
            .scrollContentBackground(.hidden).background(Theme.backdrop.ignoresSafeArea())
            .navigationTitle("Настройки").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Готово") { dismiss() } }
        }
        .preferredColorScheme(.dark)
    }
}
