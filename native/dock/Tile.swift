import AppKit

// Keep the badge in screen space, outside the refracted layer.
final class Tile: NSView {
    override var wantsDefaultClipping: Bool { false }
    let cache = FrameCache()
    var index: Int?
    var fallbackRenderer: Water?
    var missingTime = 0.0, missingFill = 0.0, missingGlow = 0.0
    var picture: NSImage?
    var badge: String?
    var padding: CGFloat = 0
    // Only reuse a bitmap that AppKit has supplied on consecutive, explicit
    // full-tile draws. Never keep its raw pixel pointer across draw calls.
    private var canvas: CGContext?
    private var lastIndex: Int?
    private var storage: UInt?
    private var repeated = false
    private var presenting = false
    private var framesUntilCheck = 0
    func invalidateSurface() {
        canvas = nil
        lastIndex = nil
        storage = nil
        repeated = false
        framesUntilCheck = 0
    }

    func present(on dock: NSDockTile) {
        if let index, repeated, framesUntilCheck > 0, cache.complete,
           let cg = canvas, let data = cg.data, storage == UInt(bitPattern:data),
           cache.present(index, in:cg, bounds:bounds, replacing:lastIndex) {
            lastIndex = index
            framesUntilCheck -= 1
            cg.flush()
            return
        }
        presenting = true
        dock.display()
        presenting = false
    }

    override func draw(_ dirtyRect: NSRect) {
        let cg = NSGraphicsContext.current?.cgContext
        if let index, let cg, cache.present(index,in:cg,bounds:bounds) {
            if presenting {
                repeated = canvas === cg && storage == cg.data.map { UInt(bitPattern:$0) }
                storage = cg.data.map { UInt(bitPattern:$0) }
                lastIndex = index
                canvas = cg
                framesUntilCheck = 29
            } else {
                invalidateSurface()
            }
            return
        }
        invalidateSurface()
        if picture == nil, let image = try? fallbackRenderer?.image(size:192, fill:missingFill, seconds:missingTime, glow:missingGlow) {
            picture = NSImage(cgImage:image,size:NSSize(width:192,height:192))
        }
        defer {
            if let index, let cg, picture != nil { cache.save(index,in:cg,bounds:bounds) }
        }
        NSGraphicsContext.current?.imageInterpolation = .high
        let size = min(bounds.width, bounds.height) * (1 - padding * 2)
        let box = NSRect(x: bounds.midX - size/2, y: bounds.midY - size/2, width: size, height: size)
        picture?.draw(in: box)
        guard let badge, picture != nil else { return }
        let attrs: [NSAttributedString.Key:Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize:size * 0.176,weight:.bold),
            .foregroundColor:NSColor.white
        ]
        let text = badge as NSString
        let span = text.size(withAttributes: attrs)
        // Follow the lower left glass corner; only the top right of the
        // badge turns back into the image. Leave the rim unobstructed.
        let w = span.width + size * 0.138, h = size * 0.244
        let x = box.minX + size * 0.006, y = box.minY + size * 0.006
        let r = size * 0.044
        let path = NSBezierPath()
        path.move(to: NSPoint(x:x, y:y+h))
        path.line(to: NSPoint(x:x+w-r,y:y+h))
        path.curve(to:NSPoint(x:x+w,y:y+h-r),controlPoint1:NSPoint(x:x+w-r*0.45,y:y+h),
                   controlPoint2:NSPoint(x:x+w,y:y+h-r*0.45))
        path.line(to: NSPoint(x:x+w,y:y))
        path.line(to: NSPoint(x:x+size*0.306,y:y))
        path.curve(to:NSPoint(x:x+size*0.005,y:y+h),controlPoint1:NSPoint(x:x+size*0.106,y:y),
                   controlPoint2:NSPoint(x:x+size*0.026,y:y+size*0.057))
        path.close()
        NSColor.black.withAlphaComponent(0.66).setFill()
        path.fill()
        text.draw(at:NSPoint(x:x+w-span.width-size*0.036,y:y+(h-span.height)/2),withAttributes:attrs)
    }
}


extension Quota {
    var cycle: String {
        guard let m = windowMinutes, m > 0 else { return "当前周期" }
        if m == 10080 { return "7 天" }
        if m % 1440 == 0 { return "\(m / 1440) 天" }
        if m % 60 == 0 { return "\(m / 60) 小时" }
        return "\(m) 分钟"
    }

    var reset: String {
        guard let time = resetsAt else { return "重置时间未知" }
        let formatter = DateFormatter()
        formatter.dateFormat = "M 月 d 日 HH:mm"
        return formatter.string(from: time) + " 重置"
    }
}
