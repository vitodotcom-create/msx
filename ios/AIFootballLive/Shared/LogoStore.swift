import CryptoKit
import ImageIO
import UIKit

/// Эмблемы турниров для виджета: уменьшаем и храним на диске, у виджета мало памяти.
enum LogoStore {
    static func images(for urls: [URL]) async -> [URL: UIImage] {
        await withTaskGroup(of: (URL, UIImage?).self) { group in
            for u in Set(urls) { group.addTask { (u, await image(u)) } }
            var out: [URL: UIImage] = [:]
            for await (u, i) in group { out[u] = i }
            return out
        }
    }

    private static func image(_ url: URL) async -> UIImage? {
        let name = SHA256.hash(data: Data(url.absoluteString.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
        let file = SharedStore.directory.appendingPathComponent("logo-\(name).png")
        if let d = try? Data(contentsOf: file), let i = UIImage(data: d) { return i }
        guard let (d, r) = try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 5)),
              (r as? HTTPURLResponse)?.statusCode == 200,
              let src = CGImageSourceCreateWithData(d as CFData, nil),
              let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: 96,
              ] as CFDictionary) else { return nil }
        let image = UIImage(cgImage: cg)
        try? image.pngData()?.write(to: file, options: .atomic)
        return image
    }
}
