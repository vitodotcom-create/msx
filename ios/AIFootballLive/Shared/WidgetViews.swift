import SwiftUI
import UIKit

/// Всё, что нужно для отрисовки виджета. Сеть и кэш остаются в TimelineProvider.
struct WidgetContent {
    var snapshot: Snapshot?
    var matches: [Match]
    var logos: [URL: UIImage] = [:]
    var favorites: Set<String> = []
    var scope: MatchOrder.Scope = .all
    var loadFailed = false
    var now: Date

    func hasStream(_ m: Match) -> Bool { snapshot?.stream(for: m, at: now) != nil }
    var isStale: Bool { loadFailed || (snapshot?.isStale(at: now) ?? false) }
    /// Минута и счёт верны на это время, поэтому оно всегда видно на виджете.
    var stamp: String? {
        guard let d = snapshot?.dataDate else { return nil }
        let old = now.timeIntervalSince(d) > 20 * 3600
        return old ? Format.day(d, now: now) : Format.time(d)
    }
    var emptyText: String {
        if snapshot == nil { return "Нет связи. Матчи появятся, когда загрузятся данные." }
        switch scope {
        case .favorites: return favorites.isEmpty ? "Отметьте команды звёздочкой в приложении" : "У избранных команд матчей пока нет"
        case .withStream: return "Сейчас нет матчей с трансляцией"
        case .all: return "Ближайших матчей пока нет"
        }
    }
}

struct SmallMatchView: View {
    let content: WidgetContent

    var body: some View {
        if let m = content.matches.first {
            let phase = m.phase(at: content.now)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 4) {
                    StatusPill(match: m, now: content.now)
                    Spacer(minLength: 0)
                    LeagueLogo(image: m.leagueLogo.flatMap { content.logos[$0] }, size: 22)
                }
                Spacer(minLength: 4)
                if phase == .upcoming, let k = m.kickoff {
                    Text(Format.time(k))
                        .font(.system(size: 32, weight: .bold, design: .rounded)).monospacedDigit()
                        .foregroundStyle(Theme.ink).widgetAccentable()
                        .lineLimit(1).minimumScaleFactor(0.7)
                    TeamLine(name: m.home, score: nil)
                    TeamLine(name: m.away, score: nil)
                } else {
                    TeamLine(name: m.home, score: m.score?.home, big: true)
                    TeamLine(name: m.away, score: m.score?.away, big: true)
                }
                Spacer(minLength: 4)
                HStack(spacing: 4) {
                    if content.hasStream(m) {
                        Label("Смотреть", systemImage: "play.fill")
                            .font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.accent)
                            .labelStyle(CompactLabel()).lineLimit(1).minimumScaleFactor(0.75)
                    } else {
                        Text(m.league ?? "").font(.system(size: 11)).foregroundStyle(Theme.dim).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Stamp(content: content)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Format.accessibility(m, now: content.now, hasStream: content.hasStream(m)))
        } else {
            EmptyMatches(text: content.emptyText)
        }
    }
}

/// Medium и Large: столько строк, сколько реально помещается при текущем размере текста.
struct MatchListView: View {
    let content: WidgetContent
    let maxRows: Int
    let large: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: large ? 8 : 3) {
            HStack(spacing: 6) {
                Text(heading).font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.accent).widgetAccentable()
                Spacer(minLength: 0)
                Stamp(content: content)
                Button(intent: RefreshMatchesIntent()) {
                    Image(systemName: "arrow.clockwise").font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.dim).frame(width: 30, height: 20).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel("Обновить")
            }
            if content.matches.isEmpty {
                EmptyMatches(text: content.emptyText)
            } else {
                let n = min(maxRows, content.matches.count)
                ViewThatFits(in: .vertical) {
                    ForEach(Array(stride(from: n, through: 1, by: -1)), id: \.self) { rows($0) }
                }
                .frame(maxHeight: .infinity, alignment: .top)
            }
        }
    }

    private var heading: String {
        let live = content.matches.filter { $0.phase(at: content.now) == .live }.count
        if live > 0 { return "В эфире: \(live)" }
        return content.scope == .favorites ? "Избранные" : "Ближайшие матчи"
    }

    private func rows(_ n: Int) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(content.matches.prefix(n).enumerated()), id: \.element.id) { i, m in
                if i > 0 { Rectangle().fill(Theme.line).frame(height: 0.5) }
                Link(destination: Config.matchURL(m.id)) {
                    WidgetRow(match: m, content: content, large: large)
                }
            }
        }
    }
}

private struct WidgetRow: View {
    let match: Match
    let content: WidgetContent
    let large: Bool

    var body: some View {
        let phase = match.phase(at: content.now)
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 0) {
                Text(phase == .live ? "LIVE" : phase == .upcoming ? Format.status(match, now: content.now) : phase == .awaiting ? "Ждём" : "Конец")
                    .font(.system(size: phase == .upcoming && large ? 14 : 12, weight: .bold, design: .rounded)).monospacedDigit()
                    .foregroundStyle(phase.color)
                if phase == .live {
                    if let minute = match.minute { small(minute) }
                } else if let k = match.kickoff {
                    small(Format.day(k, now: content.now))
                }
            }
            .lineLimit(1).minimumScaleFactor(0.8)
            .frame(width: 52, alignment: .leading)
            if large { LeagueLogo(image: match.leagueLogo.flatMap { content.logos[$0] }, size: 24) }
            VStack(spacing: large ? 1 : 0) {
                TeamLine(name: match.home, score: match.score?.home, compact: !large, star: content.favorites.contains(match.home))
                TeamLine(name: match.away, score: match.score?.away, compact: !large, star: content.favorites.contains(match.away))
            }
            Image(systemName: "play.circle.fill").font(.system(size: 20))
                .foregroundStyle(Theme.accent).opacity(content.hasStream(match) ? 1 : 0)
        }
        .padding(.vertical, large ? 7 : 2)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Format.accessibility(match, now: content.now, hasStream: content.hasStream(match)))
    }

    private func small(_ s: String) -> some View {
        Text(s).font(.system(size: 11)).monospacedDigit().foregroundStyle(Theme.dim)
    }
}

private struct TeamLine: View {
    let name: String
    let score: Int?
    var big = false
    var compact = false
    var star = false

    var body: some View {
        HStack(spacing: 4) {
            Text(name).font(.system(size: big ? 15 : compact ? 12 : 13, weight: .semibold)).foregroundStyle(Theme.ink)
                .lineLimit(1).minimumScaleFactor(0.85)
            if star { Image(systemName: "star.fill").font(.system(size: 8)).foregroundStyle(Theme.accent) }
            Spacer(minLength: 4)
            if let score {
                Text("\(score)").font(.system(size: big ? 24 : compact ? 12 : 14, weight: .bold, design: .rounded)).monospacedDigit()
                    .foregroundStyle(Theme.ink).widgetAccentable().contentTransition(.numericText())
            }
        }
    }
}

private struct StatusPill: View {
    let match: Match
    let now: Date
    var body: some View {
        let phase = match.phase(at: now)
        HStack(spacing: 4) {
            if phase == .live { Circle().fill(Theme.live).frame(width: 6, height: 6) }
            Text(phase == .upcoming ? (match.kickoff.map { Format.day($0, now: now) } ?? "Скоро") : Format.status(match, now: now))
                .font(.system(size: 12, weight: .bold, design: .rounded)).monospacedDigit()
                .foregroundStyle(phase.color).lineLimit(1).minimumScaleFactor(0.8)
        }
    }
}

private struct Stamp: View {
    let content: WidgetContent
    var body: some View {
        if let t = content.stamp {
            HStack(spacing: 2) {
                if content.isStale { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 9)) }
                Text("на \(t)").font(.system(size: 11)).monospacedDigit()
            }
            .foregroundStyle(content.isStale ? Theme.warning : Theme.dim).lineLimit(1).fixedSize()
            .accessibilityLabel(content.isStale ? "Данные могли устареть, на \(t)" : "Данные на \(t)")
        }
    }
}

private struct LeagueLogo: View {
    let image: UIImage?
    let size: CGFloat
    var body: some View {
        // Эмблемы приходят на прозрачном фоне: одни тёмные, другие белые. На среднем тоне видны и те и другие.
        ZStack {
            if let image {
                Circle().fill(Theme.logoDisc)
                Image(uiImage: image).resizable().scaledToFit().padding(size * 0.17)
            } else {
                Circle().fill(Theme.graphite)
                Image(systemName: "soccerball").font(.system(size: size * 0.5)).foregroundStyle(Theme.dim)
            }
        }
        .frame(width: size, height: size).accessibilityHidden(true)
    }
}

/// Значок вплотную к слову: на маленьком виджете важен каждый пункт.
private struct CompactLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 3) { configuration.icon.imageScale(.small); configuration.title }
    }
}

private struct EmptyMatches: View {
    let text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Image(systemName: "soccerball").font(.system(size: 24)).foregroundStyle(Theme.accent).accessibilityHidden(true)
            Text(text).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.ink).minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}
