import AppKit

// Offline optical regression. Run after building WindowReader.
// swift src/prediction/check-fixtures.swift /path/to/WindowReader
let binary = URL(fileURLWithPath: CommandLine.arguments[1])
let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: false)
defer { try? FileManager.default.removeItem(at: tmp) }
let input = try JSONSerialization.data(withJSONObject: [
  "pid": 0, "stamp": 0, "title": "Test", "question": "可以帮我比较一下这两个方案吗？",
  "answer": "两个方案都能实现，主要区别是维护成本和兼容性。",
])
func check(_ png: Data, expected: String?, index: Int) throws {
  let file = tmp.appendingPathComponent("field.png")
  try png.write(to: file)
  let task = Process()
  let stdin = Pipe()
  let stdout = Pipe()
  task.executableURL = binary
  task.arguments = ["--check-frame", file.path]
  task.standardInput = stdin
  task.standardOutput = stdout
  try task.run()
  stdin.fileHandleForWriting.write(input)
  try stdin.fileHandleForWriting.close()
  let result = stdout.fileHandleForReading.readDataToEndOfFile()
  task.waitUntilExit()
  let actual = result.isEmpty ? nil : try JSONDecoder().decode(String.self, from: result)
  guard task.terminationStatus == 0, actual == expected else {
    print("Failed fixture", index, "expected", expected ?? "(empty)", "got", actual ?? "(empty)")
    exit(1)
  }
}
let rows = [
  ["先检查 README 里的 API 地址，", "然后把结果发给我。"],
  ["Please update the sidebar", "and keep the current spacing."],
  ["再补一份对比表，", "列出每个方案的差异，", "先发给我看。"], ["先把 Codex 的深色模式和浅色模式都测一下。"],
]
var index = 0
for light in [true, false] {
  for typed in [false, true] {
    for lines in rows {
      let width = 1230
      let height = 810
      let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)!
      let context = NSGraphicsContext(bitmapImageRep: bitmap)!
      NSGraphicsContext.saveGraphicsState()
      NSGraphicsContext.current = context
      let page = NSColor(deviceWhite: light ? 0.965 : 0.094, alpha: 1)
      let panel = NSColor(deviceWhite: light ? 1 : 0.205, alpha: 1)
      let border = NSColor(deviceWhite: light ? 0.91 : 0.26, alpha: 1)
      let ink = NSColor(deviceWhite: light ? 0.07 : 1, alpha: 1)
      let hint = NSColor(deviceWhite: light ? 0.765 : 0.41, alpha: 1)
      page.setFill()
      NSRect(x: 0, y: 0, width: width, height: height).fill()
      let h = 196 + max(0, lines.count - 2) * 40
      let box = NSRect(x: 80, y: 22, width: 1070, height: h)
      let path = NSBezierPath(roundedRect: box, xRadius: 65, yRadius: 65)
      panel.setFill()
      path.fill()
      border.setStroke()
      path.lineWidth = 2
      path.stroke()
      func draw(_ text: String, _ x: Int, _ y: Int, _ color: NSColor) {
        (text as NSString).draw(
          at: NSPoint(x: x, y: y),
          withAttributes: [.font: NSFont.systemFont(ofSize: 28), .foregroundColor: color])
      }
      draw("可以帮我比较一下这两个方案吗？", 480, 610, ink)
      draw("两个方案都能实现，主要区别是维护成本和兼容性。", 122, 505, ink)
      for (i, s) in lines.enumerated() { draw(s, 104, 22 + h - 65 - i * 40, typed ? ink : hint) }
      draw("+   Model", 110, 44, ink)
      NSGraphicsContext.restoreGraphicsState()
      let png = bitmap.representation(using: .png, properties: [:])!
      let expected = lines.joined(separator: lines.first?.first?.isASCII == true ? " " : "")
      try check(png, expected: typed ? nil : expected, index: index)
      index += 1
    }
  }
}
print("Passed", index, "offline composer checks")
