import AVKit
import SwiftUI

/// Играет ту же ссылку, что и tv.html (#play=…), но системным плеером: tv.html рассчитана на пульт ТВ
/// и ширину 1920, а iPhone умеет HLS сам — с паузой, AirPlay и «картинкой в картинке».
struct PlayerScreen: View {
    let url: URL
    let title: String
    let page: URL?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @StateObject private var model = PlayerModel()

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let message = model.failure {
                VStack(spacing: 16) {
                    Image(systemName: "play.slash.fill").font(.largeTitle).foregroundStyle(Theme.warning)
                    Text(message).multilineTextAlignment(.center).foregroundStyle(Theme.ink)
                    Button("Попробовать ещё раз") { model.start(url, title: title) }.buttonStyle(.borderedProminent).foregroundStyle(Theme.ground)
                    if let page { Button("Открыть страницу матча") { openURL(page) } }
                }
                .padding(32)
            } else {
                SystemPlayer(player: model.player).ignoresSafeArea()
            }
        }
        .overlay(alignment: .topTrailing) {
            if model.failure != nil {
                Button { dismiss() } label: { Image(systemName: "xmark").font(.headline).frame(width: 44, height: 44) }
                    .accessibilityLabel("Закрыть").padding()
            }
        }
        .overlay(alignment: .bottomLeading) {
            if model.failure == nil {
                Button { dismiss() } label: {
                    Label("К матчу", systemImage: "chevron.left").font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 14).frame(minHeight: 44).background(.ultraThinMaterial, in: Capsule())
                }
                .padding(.leading, 16).padding(.bottom, 80)
            }
        }
        .onAppear { model.start(url, title: title) }
        .onDisappear { model.stop() }
    }
}

@MainActor
final class PlayerModel: ObservableObject {
    @Published private(set) var failure: String?
    let player = AVPlayer()
    private var observers: [NSKeyValueObservation] = []
    private var failedToEnd: NSObjectProtocol?

    func start(_ url: URL, title: String) {
        stop()
        failure = nil
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)
        let item = AVPlayerItem(url: url)
        let name = AVMutableMetadataItem()
        name.identifier = .commonIdentifierTitle
        name.value = title as NSString
        name.extendedLanguageTag = "und"
        item.externalMetadata = [name]
        observers = [item.observe(\.status) { [weak self] item, _ in
            guard item.status == .failed else { return }
            let offline = (item.error as NSError?)?.code == NSURLErrorNotConnectedToInternet
            Task { @MainActor in self?.fail(offline) }
        }]
        failedToEnd = NotificationCenter.default.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.fail(false) }
        }
        player.replaceCurrentItem(with: item)
        player.play()
    }

    func stop() {
        observers = []
        if let f = failedToEnd { NotificationCenter.default.removeObserver(f); failedToEnd = nil }
        player.pause()
        player.replaceCurrentItem(with: nil)
    }

    private func fail(_ offline: Bool) {
        failure = offline ? "Нет подключения к интернету." : "Трансляция не открылась. Ссылка могла устареть, или эфир закончился."
    }
}

private struct SystemPlayer: UIViewControllerRepresentable {
    let player: AVPlayer
    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let c = AVPlayerViewController()
        c.player = player
        c.allowsPictureInPicturePlayback = true
        c.canStartPictureInPictureAutomaticallyFromInline = true
        return c
    }
    func updateUIViewController(_ c: AVPlayerViewController, context: Context) {}
}
