import SwiftUI

struct MatchView: View {
    let id: String
    @EnvironmentObject private var store: MatchStore
    @Environment(\.openURL) private var openURL
    @State private var playing: StreamLink?

    var body: some View {
        ScrollView {
            if let m = store.snapshot?.match(id) {
                details(m)
            } else if store.isLoading {
                ProgressView("Загружаю матч").padding(.top, 80)
            } else {
                ContentUnavailableView("Матча нет в списке", systemImage: "soccerball",
                                       description: Text("Он закончился или источник его убрал."))
                    .padding(.top, 60)
            }
        }
        .background(Theme.backdrop.ignoresSafeArea())
        .navigationTitle("Матч").navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refresh() }
        .fullScreenCover(item: $playing) { link in
            PlayerScreen(url: link.url, title: store.snapshot?.match(id)?.title ?? "", page: store.snapshot?.match(id)?.pageURL)
        }
    }

    private func details(_ m: Match) -> some View {
        let phase = m.phase(at: store.now)
        return VStack(spacing: 20) {
            VStack(spacing: 8) {
                LeagueBadge(url: m.leagueLogo, size: 64)
                Text(m.league ?? "Турнир не указан").font(.subheadline).foregroundStyle(Theme.dim)
            }
            VStack(spacing: 14) {
                Text(Format.status(m, now: store.now)).font(.headline).monospacedDigit().foregroundStyle(phase.color)
                if let s = m.score {
                    Text("\(s.home) : \(s.away)").font(.system(size: 60, weight: .bold, design: .rounded)).monospacedDigit()
                        .foregroundStyle(Theme.ink).contentTransition(.numericText())
                        .shadow(color: phase == .live ? Theme.accent.opacity(0.5) : .clear, radius: 14)
                        .accessibilityLabel("Счёт \(s.home) : \(s.away)")
                }
                HStack(alignment: .top, spacing: 12) {
                    team(m.home)
                    team(m.away)
                }
                if phase == .ended {
                    Text("Последний известный счёт\(m.minute.map { " на \($0)" } ?? ""). Официальный итог источник не присылает.")
                        .font(.footnote).foregroundStyle(Theme.dim).multilineTextAlignment(.center)
                }
                if phase == .awaiting {
                    Text("Время начала прошло, но источник ещё не подтвердил, что матч идёт.")
                        .font(.footnote).foregroundStyle(Theme.warning).multilineTextAlignment(.center)
                }
                if let k = m.kickoff {
                    Label("\(Format.day(k, now: store.now)), \(Format.time(k))", systemImage: "calendar")
                        .font(.subheadline).foregroundStyle(Theme.dim)
                }
            }
            .padding(20).frame(maxWidth: .infinity)
            .background(Theme.graphite.opacity(0.85), in: RoundedRectangle(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(Theme.line, lineWidth: 1))
            watch(m, phase)
            DataNotice()
        }
        .padding(16).frame(maxWidth: 560).frame(maxWidth: .infinity)
    }

    private func team(_ name: String) -> some View {
        let on = store.favorites.contains(name)
        return VStack(spacing: 6) {
            Text(name).font(.title3.weight(.semibold)).foregroundStyle(Theme.ink).multilineTextAlignment(.center)
            Button { store.toggleFavorite(name) } label: {
                Image(systemName: on ? "star.fill" : "star").font(.title3).frame(width: 44, height: 44)
            }
            .accessibilityLabel(on ? "Убрать \(name) из избранного" : "Добавить \(name) в избранное")
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private func watch(_ m: Match, _ phase: Match.Phase) -> some View {
        if let link = store.stream(for: m) {
            Button { playing = link } label: {
                Label("Смотреть", systemImage: "play.fill").font(.headline).foregroundStyle(Theme.ground)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .background(Theme.accent, in: RoundedRectangle(cornerRadius: 16))
                    .shadow(color: Theme.accent.opacity(0.4), radius: 14)
            }
            .buttonStyle(.plain)
        } else if phase != .ended {
            Text(phase == .upcoming ? "Трансляции пока нет. Обычно ссылка появляется, когда матч уже идёт." : "Для этого матча трансляции сейчас нет.")
                .font(.subheadline).foregroundStyle(Theme.dim).multilineTextAlignment(.center)
        }
        if let page = m.pageURL, phase != .ended {
            Button("Открыть страницу матча") { openURL(page) }.font(.subheadline)
        }
    }
}

extension StreamLink: Identifiable { var id: URL { url } }
