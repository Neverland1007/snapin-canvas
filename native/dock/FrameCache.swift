import AppKit

// Cache the finished Dock pixels (including AppKit's P3 conversion and glyphs).
// No cached bitmap may be applied to a different geometry, profile or clip.
@MainActor
final class FrameCache {
    struct Key: Equatable {
        let fill: Double
        let badge: String?
        let count: Int
    }
    private struct Layout: Equatable {
        let bounds: NSRect
        let width, height, row, bits: Int
        let format: UInt32
        let space: CGColorSpace
        let transform: CGAffineTransform
        var length: Int { row * height }
        init?(_ cg: CGContext, _ bounds: NSRect) {
            guard let profile = cg.colorSpace, cg.width > 0, cg.width <= 512,
                  cg.height > 0, cg.height <= 512, cg.bytesPerRow > 0, cg.bytesPerRow <= 4096,
                  cg.ctm.b == 0, cg.ctm.c == 0, cg.boundingBoxOfClipPath == bounds,
                  cg.convertToDeviceSpace(bounds).standardized == CGRect(x:0,y:0,width:cg.width,height:cg.height)
            else { return nil }
            self.bounds=bounds; width=cg.width; height=cg.height; row=cg.bytesPerRow
            bits=cg.bitsPerPixel; format=cg.bitmapInfo.rawValue; space=profile; transform=cg.ctm
        }
    }

    // A common, immutable first frame plus the exact bytes that differ on
    // each scanline. Smooth gradients use exact integer differences.
    private struct Patch {
        struct Span { let start: Int; let count: Int }
        let spans: [Span]
        let pixels: Data

        init(_ src: UnsafeRawPointer, _ base: Data, _ row: Int) {
            var ranges = [Span]()
            var length = 0
            base.withUnsafeBytes { buffer in
                let previous = buffer.baseAddress!
                for offset in stride(from:0,to:buffer.count,by:row) {
                    if memcmp(src+offset,previous+offset,row) == 0 { continue }
                    var start = offset, end = offset+row
                    while start+32 <= end && memcmp(src+start,previous+start,32) == 0 { start += 32 }
                    while end >= start+32 && memcmp(src+end-32,previous+end-32,32) == 0 { end -= 32 }
                    ranges.append(Span(start:start,count:end-start))
                    length += end-start
                }
            }
            var data = Data(count:length+length/64)
            if length > 0 {
                let bytes = data.withUnsafeMutableBytes { buffer in
                    var to = buffer.baseAddress!
                    for span in ranges {
                        to += packRow(to,src+span.start,span.count)
                    }
                    return to-buffer.baseAddress!
                }
                if bytes < length {
                    data = data.withUnsafeBytes { Data(bytes:$0.baseAddress!,count:bytes) }
                } else {
                    data.count=bytes
                }
            }
            spans=ranges; pixels=data
        }

        // Reuse pixels only when this exact destination still contains the previous
        // complete frame. Patch spans are ordered, one span per changed scanline.
        func draw(into dest:UnsafeMutableRawPointer, over base:Data, replacing previous: Patch?) {
            base.withUnsafeBytes { original in
                let source=original.baseAddress!
                if let previous {
                    pixels.withUnsafeBytes { patch in
                        var next = 0
                        var cursor = 0
                        for old in previous.spans {
                            let end = old.start + old.count
                            while next < spans.count && spans[next].start + spans[next].count <= old.start { next += 1 }
                            if next == spans.count || spans[next].start >= end {
                                (dest+old.start).copyMemory(from:source+old.start,byteCount:old.count)
                                continue
                            }
                            let new = spans[next]
                            if new.start > old.start {
                                (dest+old.start).copyMemory(from:source+old.start,byteCount:new.start-old.start)
                            }
                            let right = new.start + new.count
                            if right < end { (dest+right).copyMemory(from:source+right,byteCount:end-right) }
                        }
                        for span in spans {
                            cursor += unpackRow(dest+span.start,patch.baseAddress!+cursor,span.count)
                        }
                    }
                    return
                }
                if spans.isEmpty {
                    dest.copyMemory(from:source,byteCount:original.count)
                    return
                }
                pixels.withUnsafeBytes { patch in
                    var from=patch.baseAddress!
                    var end=0
                    for span in spans {
                        (dest+end).copyMemory(from:source+end,byteCount:span.start-end)
                        from += unpackRow(dest+span.start,from,span.count)
                        end=span.start+span.count
                    }
                    (dest+end).copyMemory(from:source+end,byteCount:original.count-end)
                }
            }
        }
    }
    private var layout: Layout?
    private var retained = 0
    var complete: Bool { retained > 0 && retained == frames.count }
    var cachedBytes: Int { bytes+base.count }
    private var key: Key?
    private var frames = [Patch?]()
    private var base = Data()
    private var bytes = 0
    private var disabled = false
    var underPressure = false {
        didSet { if underPressure { reset() } }
    }

    func reset() {
        layout=nil; key=nil; bytes=0; retained=0; base=Data(); frames=[]; disabled=false
    }
    func contains(_ index:Int, _ tag:Key) -> Bool {
        guard !underPressure else { return false }
        if key != tag {
            reset(); key=tag; frames=Array(repeating:nil,count:tag.count)
        }
        return frames[index] != nil
    }

    func present(_ index:Int, in cg:CGContext, bounds:NSRect, replacing prior:Int? = nil) -> Bool {
        guard frames.indices.contains(index), let patch=frames[index], let layout,
              Layout(cg,bounds) == layout, let dest=cg.data else { return false }
        let previous = prior.flatMap { frames.indices.contains($0) ? frames[$0] : nil }
        patch.draw(into:dest,over:base,replacing:previous)
        return true
    }

    func save(_ index:Int, in cg:CGContext, bounds:NSRect) {
        guard !disabled, !underPressure, frames.indices.contains(index), let actual=Layout(cg,bounds), let raw=cg.data else { return }
        if layout != actual {
            retained=0; frames=Array(repeating:nil,count:frames.count); layout=actual
            base=Data(); bytes=0
        }
        guard frames[index] == nil else { return }
        if base.isEmpty { base=Data(bytes:raw,count:actual.length) }
        let patch=Patch(raw,base,actual.row)
        bytes += patch.pixels.count
        #if arch(arm64)
        let budget = 28 * 1024 * 1024
        #else
        let budget = 42 * 1024 * 1024
        #endif
        if bytes > budget {
            retained=0; frames=Array(repeating:nil,count:frames.count); base=Data(); bytes=0; disabled=true; return
        }
        frames[index]=patch
        retained += 1
    }
}
