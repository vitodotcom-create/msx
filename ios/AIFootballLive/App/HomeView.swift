import SwiftUI

struct HomeView: View {
    enum Filter: String, CaseIterable, Identifiable {
        case all = "Все", live = "Live", upcoming = "Скоро", ended = "Итоги"
        var id: Self { self }
    }

    @EnvironmentObject private var store: MatchStore
    @State private var filter = Filter.all
    @State private var query = ""
    @State private var showSettings = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Picker("Какие матчи", selection: $filter) {
                    ForEach(Filter.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                DataNotice()
                content
            }
            .padding(.horizontal, 16).padding(.bottom, 24)
        }
        .background(Theme.backdrop.ignoresSafeArea())
        .navigationTitle("AI Football Live")
        .searchable(text: $query, prompt: "Команда или турнир")
        .refreshable { await store.refresh() }
        .toolbar {
            Button { showSettings = true } label: { Image(systemName: "slider.horizontal.3") }
                .accessibilityLabel("Настройки")
        }
        .sheet(isPresented: $showSettings) { SettingsView() }
    }

    @ViewBuilder private var content: some View {
        let list = matches
        let favorites = list.filter { MatchOrder.isFavorite($0, store.favorites) }
        let rest = list.filter { !MatchOrder.isFavorite($0, store.favorites) }
        if list.isEmpty {
            if store.snapshot == nil && store.isLoading {
                ProgressView("Загружаю матчи").frame(maxWidth: .infinity).padding(.top, 60)
            } else {
                ContentUnavailableView(emptyTitle, systemImage: "soccerball", description: Text(emptyText))
                    .padding(.top, 24)
            }
        } else {
            section(favorites.isEmpty ? nil : "Избранные команды", favorites)
            section(favorites.isEmpty || rest.isEmpty ? nil : "Остальные матчи", rest)
        }
    }

    @ViewBuilder private func section(_ title: String?, _ items: [Match]) -> some View {
        if let title { Text(title).font(.headline).foregroundStyle(Theme.ink).accessibilityAddTraits(.isHeader) }
        if !items.isEmpty {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 320), spacing: 12)], spacing: 12) {
                ForEach(items) { m in
                    NavigationLink(value: m.id) {
                        MatchCard(match: m, hasStream: store.stream(for: m) != nil, favorites: store.favorites, now: store.now)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var matches: [Match] {
        let q = query.trimmingCharacters(in: .whitespaces)
        let found = (store.snapshot?.matches ?? []).filter { m in
            switch (filter, m.phase(at: store.now)) {
            case (.all, _), (.live, .live), (.upcoming, .upcoming), (.upcoming, .awaiting), (.ended, .ended): break
            default: return false
            }
            if !q.isEmpty {
                return [m.home, m.away, m.league ?? ""].contains { $0.localizedStandardContains(q) }
            }
            return store.leagues.isEmpty || store.leagues.contains(m.league ?? "") || MatchOrder.isFavorite(m, store.favorites)
        }
        return MatchOrder.sorted(found, favorites: store.favorites, now: store.now)
    }

    private var emptyTitle: String {
        if store.snapshot == nil { return "Матчи не загрузились" }
        if !query.isEmpty { return "Ничего не найдено" }
        switch filter {
        case .all: return "Матчей нет"
        case .live: return "Сейчас никто не играет"
        case .upcoming: return "Ближайших матчей нет"
        case .ended: return "Завершённых матчей нет"
        }
    }

    private var emptyText: String {
        if store.snapshot == nil { return "Проверьте интернет и потяните экран вниз." }
        if !query.isEmpty { return "Попробуйте другое название." }
        if filter == .ended { return "Источник не присылает итоги. Здесь появляются матчи, которые шли, пока вы пользовались приложением." }
        return store.leagues.isEmpty ? "Потяните экран вниз, чтобы обновить." : "В настройках выбраны не все турниры."
    }
}

/// Свежесть данных: тихая строка в норме, заметная — когда что-то не загрузилось.
struct DataNotice: View {
    @EnvironmentObject private var store: MatchStore

    var body: some View {
        if let s = store.snapshot {
            let when = "\(Format.day(s.dataDate, now: store.now).lowercased()) в \(Format.time(s.dataDate))"
            if let e = store.error {
                notice("\(e) Показаны сохранённые данные: \(when). Они могли устареть.")
            } else if s.isStale(at: store.now) {
                notice("Источник давно не обновлялся: \(when). Счёт мог измениться.")
            } else if store.streamsFailed {
                notice("Матчи свежие, но список трансляций не загрузился.")
            } else {
                Text("Данные \(when)").font(.footnote).foregroundStyle(Theme.dim)
            }
        } else if let e = store.error {
            notice(e)
        }
    }

    private func notice(_ text: String) -> some View {
        Label(text, systemImage: "exclamationmark.triangle.fill")
            .font(.footnote).foregroundStyle(Theme.warning)
            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.warning.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
    }
}

struct MatchCard: View {
    let match: Match
    let hasStream: Bool
    let favorites: Set<String>
    let now: Date

    var body: some View {
        let phase = match.phase(at: now)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                LeagueBadge(url: match.leagueLogo, size: 24)
                Text(match.league ?? "Турнир не указан").font(.footnote).foregroundStyle(Theme.dim).lineLimit(1)
                Spacer(minLength: 8)
                if phase == .live { Circle().fill(Theme.live).frame(width: 7, height: 7).shadow(color: Theme.live, radius: 4) }
                Text(status(phase)).font(.footnote.weight(.semibold)).monospacedDigit().foregroundStyle(phase.color)
            }
            team(match.home, match.score?.home)
            team(match.away, match.score?.away)
            if hasStream {
                Label("Есть трансляция", systemImage: "play.fill").font(.footnote.weight(.medium)).foregroundStyle(Theme.accent)
            }
        }
        .padding(14)
        .background(Theme.graphite.opacity(0.85), in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(phase == .live ? Theme.accent.opacity(0.6) : Theme.line, lineWidth: 1))
        .shadow(color: phase == .live ? Theme.accent.opacity(0.18) : .clear, radius: 12)
        .contentShape(RoundedRectangle(cornerRadius: 18))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Format.accessibility(match, now: now, hasStream: hasStream))
        .accessibilityAddTraits(.isButton)
    }

    private func status(_ phase: Match.Phase) -> String {
        guard phase == .upcoming, let k = match.kickoff else { return Format.status(match, now: now) }
        return "\(Format.day(k, now: now)), \(Format.time(k))"
    }

    private func team(_ name: String, _ score: Int?) -> some View {
        HStack(spacing: 6) {
            Text(name).font(.body.weight(.semibold)).foregroundStyle(Theme.ink)
            if favorites.contains(name) { Image(systemName: "star.fill").font(.caption2).foregroundStyle(Theme.accent) }
            Spacer(minLength: 8)
            if let score {
                Text("\(score)").font(.title3.weight(.bold)).fontDesign(.rounded).monospacedDigit()
                    .foregroundStyle(Theme.ink).contentTransition(.numericText())
            }
        }
    }
}

struct LeagueBadge: View {
    let url: URL?
    let size: CGFloat
    var body: some View {
        AsyncImage(url: url) { phase in
            if let image = phase.image {
                image.resizable().scaledToFit().padding(size * 0.17).background(Circle().fill(.white.opacity(0.92)))
            } else {
                Image(systemName: "soccerball").font(.system(size: size * 0.5)).foregroundStyle(Theme.dim)
                    .frame(width: size, height: size).background(Circle().fill(Theme.graphite))
            }
        }
        .frame(width: size, height: size).accessibilityHidden(true)
    }
}
