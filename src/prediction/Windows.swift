// macOS 26+. Only inspect a uniquely titled window in the client that emitted
// the decision. No activation, input events, network, clipboard or image files.
import AppKit
import CryptoKit
import ScreenCaptureKit
import Vision

struct Request: Decodable {
  let pid: Int32
  let stamp: Double
  let title: String
  let question: String
  let answer: String
  let known: String?
}

func normalized(_ s: String) -> String {
  String(
    s.precomposedStringWithCompatibilityMapping.lowercased().filter { $0.isLetter || $0.isNumber })
}

struct Gray {
  let w: Int, h: Int
  let bytes: [UInt8]

  init(_ image: CGImage) {
    let w = image.width
    let h = image.height
    self.w = w
    self.h = h
    var data = [UInt8](repeating: 0, count: w * h)
    data.withUnsafeMutableBytes { p in
      let context = CGContext(
        data: p.baseAddress, width: w, height: h, bitsPerComponent: 8,
        bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue)!
      context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
    bytes = data
  }

  subscript(_ x: Int, _ y: Int) -> Int { Int(bytes[w * y + x]) }
}

// Work in native 2x coordinates. A flat strip separates text and controls even
// in a split view. Find both horizontal edges of the same rounded field rather
// than assuming a theme, a fixed height, or that the chat fills the window.
func locate(_ image: CGImage) -> CGRect? {
  let w = image.width
  let h = min(image.height, 960)
  guard w >= 400, h >= 210,
    let band = image.cropping(to: CGRect(x: 0, y: image.height - h, width: w, height: h))
  else { return nil }
  let gray = Gray(band)
  struct Span: Hashable { let x: Int, end: Int, light: Bool }
  var counts = [Span: Int]()
  for y in stride(from: h - 82, through: max(0, h - 272), by: -3) {
    var start = 0
    for x in 1..<w {
      let level = gray[start, y]
      if abs(gray[x, y] - level) <= 3 && x < w - 1 { continue }
      if (390...1900).contains(x - start), start > 4, x < w - 5,
        (38...78).contains(level) || level >= 242
      {
        counts[Span(x: start, end: x, light: level >= 242), default: 0] += 1
      }
      start = x
    }
  }
  var boxes = [CGRect]()
  for (span, n) in counts where n >= 3 {
    let l = span.x
    let r = span.end
    // Require a thin rim against a flat interior. Avoid using a long stretch
    // of the page background, the sidebar or a canvas panel as an input.
    func edge(_ y: Int, _ direction: Int) -> Bool {
      let inside = y + direction * 5
      for k in 1...9 {
        let x = l + (r - l) * k / 10
        let inner = gray[x, inside]
        let delta = gray[x, y] - inner
        if span.light ? (inner < 242 || delta > -8) : (inner > 78 || delta < 6) { return false }
      }
      return true
    }
    guard
      let bottom = stride(from: h - 1, through: max(0, h - 165), by: -1).first(where: {
        edge($0, -1)
      }),
      let top = stride(from: bottom - 168, through: 0, by: -1).first(where: { edge($0, 1) }),
      top > 0
    else { continue }
    let y = bottom - 85
    let background = gray[l + 10, y]
    guard span.light ? background >= 242 : (38...78).contains(background),
      abs(gray[l - 2, y] - background) > 5, abs(gray[r + 1, y] - background) > 5,
      abs(gray[l + 5, bottom - 5] - background) > 1, abs(gray[r - 5, bottom - 5] - background) > 1
    else { continue }
    let rect = CGRect(x: l, y: image.height - h + top + 1, width: r - l, height: bottom - top - 1)
    if !boxes.contains(where: { abs($0.minX - rect.minX) < 6 && abs($0.maxX - rect.maxX) < 6 }) {
      boxes.append(rect)
    }
  }
  return boxes.count == 1 ? boxes[0] : nil
}

func compact(_ s: String) -> String { s.filter { !$0.isWhitespace } }
func stripHint(_ text: String) -> String {
  text.replacingOccurrences(
    of: #"\s*(按\s*Tab\s*键接受|Press\s*Tab\s*to\s*accept)\s*$"#, with: "",
    options: [.regularExpression, .caseInsensitive]
  ).trimmingCharacters(in: .whitespacesAndNewlines)
}
func textLines(_ pic: CGImage, _ box: CGRect) throws -> [String] {
  let r = VNRecognizeTextRequest()
  r.recognitionLevel = .accurate
  r.recognitionLanguages = ["zh-Hans", "en-US"]
  r.usesLanguageCorrection = false
  r.regionOfInterest = box
  try VNImageRequestHandler(cgImage: pic).perform([r])
  return (r.results ?? []).compactMap { $0.topCandidates(1).first?.string }
}

// Vision sometimes trims the space between a CJK character and a Latin
// word or number. Restore it only if there is a real gap in that text row.
func withSpacing(_ line: VNRecognizedText, _ gray: Gray) -> String {
  let raw = line.string
  var text = ""
  func latin(_ c: Character) -> Bool { c.isASCII && (c.isLetter || c.isNumber) }
  func han(_ c: Character) -> Bool { !c.isASCII && c.isLetter }
  for i in raw.indices {
    let next = raw[i]
    defer { text.append(next) }
    guard let last = text.last, (latin(last) && han(next)) || (han(last) && latin(next)),
      let range = try? line.boundingBox(for: i..<raw.index(after: i))?.boundingBox
    else { continue }
    let x = Int(range.minX * Double(gray.w))
    let mid = Int((1 - range.midY) * Double(gray.h))
    guard x > 10, x < gray.w - 10, mid > 0, mid < gray.h else { continue }
    let base = gray[gray.w / 2, 4]
    var gap = 0
    var cut = 0
    for k in (x - 12)...(x + 12) where k >= 0 && k < gray.w {
      if (max(0, mid - 12)...min(mid + 12, gray.h - 1)).contains(where: {
        abs(gray[k, $0] - base) > 12
      }) {
        gap = 0
      } else {
        gap += 1
        if k >= x - 3 && k - gap + 1 <= x + 3 { cut = max(cut, gap) }
      }
    }
    if (7...18).contains(cut) { text.append(" ") }
  }
  return text
}

func readLines(_ pic: CGImage, _ gray: Gray, _ scale: Double, reverse: Bool) throws -> [String] {
  let w = Int(Double(pic.width) * scale)
  let h = Int(Double(pic.height) * scale)
  guard
    let context = CGContext(
      data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
  else { return [] }
  context.draw(pic, in: CGRect(x: 0, y: 0, width: w, height: h))
  // On disagreement try the opposite contrast polarity on an in-memory
  // copy. This helps recover thin strokes on a low-contrast background.
  if reverse, let data = context.data {
    let pixels = data.assumingMemoryBound(to: UInt8.self)
    let light = gray[gray.w / 2, 4] > 128
    for i in 0..<(w * h) {
      let level = Int(pixels[i])
      pixels[i] = UInt8(clamping: light ? 52 + (255 - level) * 9 / 10 : 255 - (level - 52))
    }
  }
  guard let input = context.makeImage() else { return [] }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["zh-Hans", "en-US"]
  request.usesLanguageCorrection = false
  try VNImageRequestHandler(cgImage: input).perform([request])
  let rows = (request.results ?? []).compactMap { $0.topCandidates(1).first }
  return rows.map { stripHint(withSpacing($0, gray)) }.filter { !$0.isEmpty }
}
// Only compare visible text. A long reply may have pushed the question off
// screen. In that case require a distinctive portion of the latest reply near
// its end. Ignore preview buttons and Markdown destinations, not other turns.
func matches(_ context: String, _ request: Request) -> Bool {
  let user = normalized(request.question)
  let rendered = request.answer
    .replacingOccurrences(
      of: #"(?s)<oai-mem-citation>.*?</oai-mem-citation>"#, with: "", options: .regularExpression
    )
    .replacingOccurrences(
      of: #"!?\[([^\]]*)\]\((?:<[^>]*>|[^)\n]*)\)"#, with: "$1", options: .regularExpression)
  let reply = normalized(rendered)
  let actual = normalized(context)
  guard !reply.isEmpty, !actual.isEmpty else { return false }
  if !user.isEmpty && user.count + reply.count >= 15 && actual.hasSuffix(user + reply) {
    return true
  }
  let tail = String(actual.suffix(200))
  if reply.count >= 12 && tail.hasSuffix(reply) { return true }
  guard reply.count >= 24 else { return false }
  let chars = Array(reply.suffix(120))
  // A run of 24 is sufficient on its own. Otherwise accept two ordered
  // independent anchors for minor OCR differences around inline formatting.
  let first = max(0, chars.count - 52)
  for i in stride(from: chars.count - 12, through: first, by: -1) {
    guard let match = tail.range(of: String(chars[i..<(i + 12)]), options: .backwards),
      tail.distance(from: match.upperBound, to: tail.endIndex) <= 64
    else { continue }
    let before = tail[..<match.lowerBound]
    for j in stride(from: i - 12, through: 0, by: -1) {
      if before.contains(String(chars[j..<(j + 12)])) { return true }
    }
  }
  return false
}

func body(_ image: CGImage, _ box: CGRect) -> CGImage? {
  // Exclude the footer (model, mic and send) and the border shadow.
  // Light shadows can move the detected rim by 2-3 pixels. Snap just
  // that small variation so the same glyphs have the same OCR margins.
  let rows = ((box.height - 196) / 40).rounded()
  let expected = 196 + 40 * rows
  let height = abs(box.height - expected) <= 4 ? expected : box.height
  return image.cropping(
    to: CGRect(x: box.minX + 12, y: box.minY + 17, width: box.width - 24, height: height - 99))
}

// Keep word breaks recognized inside a line. Soft wraps in Chinese need no
// separator. For two English words split across lines use a single space.
func joined(_ lines: [String]) -> String {
  var text = ""
  for line in lines.map(stripHint) where !line.isEmpty {
    if let prev = text.last, let next = line.first, prev.isASCII, next.isASCII,
      prev.isLetter || prev.isNumber || ",.:;!?".contains(prev),
      next.isLetter || next.isNumber
    {
      text.append(" ")
    }
    text += line
  }
  return text
}

func suggestion(_ pic: CGImage) async throws -> String? {
  let gray = Gray(pic)
  let base = gray[gray.w / 2, 4]
  // Ghost ink is low contrast in either theme. User-entered drafts,
  // selections and attachments have high contrast. Ignore a thin caret.
  var ink = 0
  var bright = [Int]()
  for x in 0..<gray.w {
    var peak = 0
    for y in 0..<gray.h { peak = max(peak, abs(gray[x, y] - base)) }
    if peak > 18 { ink += 1 }
    if peak > 95 { bright.append(x) }
  }
  guard ink > 8, bright.isEmpty || (bright.count <= 4 && bright.last! < 20) else { return nil }
  // Require independent readings at different scales to agree on content.
  // Extra passes are needed only for uncertain text.
  var readings = [String: [String]]()
  for (scale, reverse) in [(1.25, false), (1.5, false), (1.0, false), (1.0, true), (1.75, false)] {
    let lines = try readLines(pic, gray, scale, reverse: reverse)
    let text = joined(lines)
    let folded = normalized(text)
    if ["和codex一起工作", "workwithcodex"].contains(folded) { return nil }
    guard !folded.isEmpty else { continue }
    let key = compact(text)
    readings[key, default: []].append(text)
    if readings.count == 1 && readings[key]!.count == 2 {
      return readings[key]!.max(by: { $0.count < $1.count })
    }
  }
  // Retain only verbatim alternatives seen at least twice. If two readings
  // differ by one omitted glyph, use the complete independently seen line.
  // For incompatible alternatives do not guess which text was on screen.
  let confirmed = readings.keys.filter { readings[$0]!.count >= 2 }.sorted { $0.count > $1.count }
  guard let best = confirmed.first else { return nil }
  if confirmed.count > 1 {
    let shorter = confirmed[1]
    guard best.count == shorter.count + 1 else { return nil }
    let prefix = zip(best, shorter).prefix { $0 == $1 }.count
    guard best.dropFirst(prefix + 1) == shorter.dropFirst(prefix) else { return nil }
  }
  return readings[best]?.max(by: { $0.count < $1.count })
}

func readFrame(_ image: CGImage, _ request: Request) async throws -> String? {
  guard let box = locate(image), let input = body(image, box),
    let text = try await suggestion(input), !text.isEmpty
  else { return nil }
  let transcript = CGRect(x: box.minX, y: 0, width: box.width, height: box.minY)
  guard let history = image.cropping(to: transcript) else { return nil }
  let lines = try textLines(history, CGRect(x: 0, y: 0, width: 1, height: 1))
  if matches(lines.joined(), request) { return text }
  if let last = lines.last, last.count <= 5, normalized(last).count <= 1,
    matches(lines.dropLast().joined(), request)
  {
    return text
  }
  return nil
}

// Hash just the input pixels. Changes to the conversation, animated sidebar or
// adjacent in-app browser should not invalidate a stable composer.
func fingerprint(_ image: CGImage) -> SHA256.Digest? {
  guard let box = locate(image), let pic = body(image, box) else { return nil }
  return SHA256.hash(data: Data(Gray(pic).bytes))
}

func capture(_ w: SCWindow) async throws -> CGImage {
  let cfg = SCStreamConfiguration()
  cfg.showsCursor = false
  cfg.ignoreShadowsSingleWindow = true
  let frame = w.frame
  let top = max(55, frame.height - 1050)
  cfg.sourceRect = CGRect(x: 8, y: top, width: frame.width - 16, height: frame.height - top - 6)
  cfg.width = Int(cfg.sourceRect.width * 2)
  cfg.height = Int(cfg.sourceRect.height * 2)
  return try await SCScreenshotManager.captureImage(
    contentFilter: SCContentFilter(desktopIndependentWindow: w), configuration: cfg)
}

struct Source: Encodable {
  let pid: Int32
  let start: Double
}

func window(_ title: String) async throws -> SCWindow? {
  let content = try await SCShareableContent.excludingDesktopWindows(
    true, onScreenWindowsOnly: false)
  let selected = content.windows.filter {
    $0.owningApplication?.bundleIdentifier == "com.openai.codex" && $0.windowLayer == 0
      && $0.title == title && $0.frame.width >= 400 && $0.frame.height >= 350
  }
  return selected.count == 1 ? selected.first : nil
}

// Warm Vision using only synthetic pixels. Never enumerate or capture windows here.
@MainActor func warmVision() throws -> Bool {
  guard let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: 960, pixelsHigh: 98, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
    bytesPerRow: 0, bitsPerPixel: 0), let context = NSGraphicsContext(bitmapImageRep: bitmap)
  else { return false }
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = context
  NSColor.white.setFill()
  NSRect(x: 0, y: 0, width: 960, height: 98).fill()
  ("画布 Canvas" as NSString).draw(at: NSPoint(x: 16, y: 32), withAttributes: [
    .font: NSFont.systemFont(ofSize: 28), .foregroundColor: NSColor.gray,
  ])
  NSGraphicsContext.restoreGraphicsState()
  guard let image = bitmap.cgImage else { return false }
  return try !readLines(image, Gray(image), 1.25, reverse: false).isEmpty
}

// Only reuse verified text if both the input and the visible conversation
// still match. Ignore unrelated panels outside this conversation's column.
func frameSignature(_ image: CGImage, _ input: SHA256.Digest) -> String? {
  guard let box = locate(image), let transcript = image.cropping(
    to: CGRect(x: box.minX, y: 0, width: box.width, height: box.minY))
  else { return nil }
  var hash = SHA256()
  hash.update(data: Data(input))
  hash.update(data: Data(Gray(transcript).bytes))
  return Data(hash.finalize()).base64EncodedString()
}

@main struct NativeReader {
  static func main() async {
    _ = NSScreen.screens.count
    let data = FileHandle.standardInput.readDataToEndOfFile()
    let args = CommandLine.arguments
    if args.count == 2, args[1] == "--warmup" {
      if (try? warmVision()) == true { print("true") }
      return
    }
    if args.count == 2, args[1] == "--identify" {
      guard CGPreflightScreenCaptureAccess(),
        let title = try? JSONDecoder().decode(String.self, from: data), !title.isEmpty,
        let owner = try? await window(title)?.owningApplication,
        let app = NSRunningApplication(processIdentifier: owner.processID),
        let start = app.launchDate,
        let output = try? JSONEncoder().encode(
          Source(pid: owner.processID, start: start.timeIntervalSince1970))
      else { return }
      FileHandle.standardOutput.write(output)
      return
    }
    guard let r = try? JSONDecoder().decode(Request.self, from: data) else { return }
    // Offline regression check. This mode is not exposed over HTTP.
    if args.count == 3, args[1] == "--check-frame" {
      guard
        let image = NSImage(contentsOfFile: args[2])?.cgImage(
          forProposedRect: nil, context: nil, hints: nil),
        let text = try? await readFrame(image, r),
        let result = try? JSONEncoder().encode(text)
      else { return }
      FileHandle.standardOutput.write(result)
      return
    }
    guard args.count == 1, CGPreflightScreenCaptureAccess(),
      let app = NSRunningApplication(processIdentifier: r.pid),
      app.bundleIdentifier == "com.openai.codex",
      let start = app.launchDate, start.timeIntervalSince1970 <= r.stamp + 0.001,
      let first = try? await window(r.title), first.owningApplication?.processID == r.pid,
      let image = try? await capture(first),
      let key = fingerprint(image), let signature = frameSignature(image, key)
    else { return }
    if signature == r.known {
      print(#"{"unchanged":true}"#)
      return
    }
    guard let text = try? await readFrame(image, r),
      !app.isTerminated, let last = try? await window(r.title), first.windowID == last.windowID,
      let current = try? await capture(last), fingerprint(current) == key,
      let result = try? JSONEncoder().encode(["text": text, "signature": signature])
    else { return }
    FileHandle.standardOutput.write(result)
  }
}
