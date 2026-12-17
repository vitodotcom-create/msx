import SwiftUI

enum Theme {
    static let ground = Color(red: 0.020, green: 0.027, blue: 0.043)
    static let graphite = Color(red: 0.062, green: 0.082, blue: 0.114)
    static let accent = Color(red: 0.21, green: 0.88, blue: 0.96)
    static let live = Color(red: 1.0, green: 0.36, blue: 0.45)
    static let warning = Color(red: 1.0, green: 0.74, blue: 0.35)
    static let ink = Color(red: 0.93, green: 0.97, blue: 1.0)
    static let dim = Color(red: 0.60, green: 0.68, blue: 0.76)
    static let logoDisc = Color(red: 0.49, green: 0.57, blue: 0.66)
    static let line = accent.opacity(0.22)

    static var backdrop: some View {
        ZStack {
            ground
            LinearGradient(colors: [accent.opacity(0.16), .clear], startPoint: .topLeading, endPoint: .center)
        }
    }
}

extension Match.Phase {
    var color: Color {
        switch self {
        case .live: return Theme.live
        case .upcoming: return Theme.accent
        case .awaiting: return Theme.warning
        case .ended: return Theme.dim
        }
    }
}

enum Format {
    static func time(_ d: Date) -> String { d.formatted(date: .omitted, time: .shortened) }

    static func day(_ d: Date, now: Date) -> String {
        let cal = Calendar.current
        if cal.isDate(d, inSameDayAs: now) { return "Сегодня" }
        if let t = cal.date(byAdding: .day, value: 1, to: now), cal.isDate(d, inSameDayAs: t) { return "Завтра" }
        return d.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "ru_RU")))
    }

    /// Короткая подпись состояния: «LIVE 48′», «20:00», «Ожидаем», «Завершён».
    static func status(_ m: Match, now: Date) -> String {
        switch m.phase(at: now) {
        case .live: return ["LIVE", m.minute].compactMap { $0 }.joined(separator: " ")
        case .upcoming: return m.kickoff.map(time) ?? "Скоро"
        case .awaiting: return "Ожидаем"
        case .ended: return "Завершён"
        }
    }

    static func accessibility(_ m: Match, now: Date, hasStream: Bool) -> String {
        var parts = [m.title, status(m, now: now)]
        if let s = m.score { parts.append("счёт \(s.home) : \(s.away)") }
        if m.phase(at: now) == .upcoming, let k = m.kickoff { parts.append(day(k, now: now)) }
        if let l = m.league { parts.append(l) }
        if hasStream { parts.append("есть трансляция") }
        return parts.joined(separator: ", ")
    }
}
