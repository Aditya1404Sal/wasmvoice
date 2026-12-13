// Prints the chapters that AVFoundation (the framework of Apple's players) finds in a file, one JSON line each:
// {"title": ..., "start": seconds, "duration": seconds}. Usage: swift tests/helpers/read-chapters.swift <file>
import AVFoundation

struct Chapter: Encodable {
  let title: String
  let start: Double
  let duration: Double
}

let asset = AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[1]))
let locales = try await asset.load(.availableChapterLocales)
let groups = try await asset.loadChapterMetadataGroups(
  withTitleLocale: locales.first ?? Locale.current, containingItemsWithCommonKeys: [.commonKeyTitle])
let encoder = JSONEncoder()
for group in groups {
  let item = group.items.first { $0.commonKey == .commonKeyTitle }
  let title = try await item?.load(.stringValue) ?? ""
  let chapter = Chapter(title: title, start: group.timeRange.start.seconds, duration: group.timeRange.duration.seconds)
  print(String(decoding: try encoder.encode(chapter), as: UTF8.self))
}
