import AppKit

@main @MainActor enum PixelTests {
    static func main() throws {
        let folder = URL(fileURLWithPath:CommandLine.arguments[1])
        let water = try Water(assets:folder)
        let rect = CGRect(x:0,y:0,width:128,height:128)
        let live = Tile(frame:rect), reference = Tile(frame:rect) // no index, always renders from scratch
        live.padding = 0.098
        reference.padding = 0.098
        var hits = 0
        var frames = 0
        var tests = 0
        func viewBytes(_ tile:NSView, _ retina:Bool) throws -> Data {
            let size=retina ? 256 : 128
            let space=CGColorSpace(name:retina ? CGColorSpace.extendedDisplayP3 : CGColorSpace.sRGB)!
            let bits=CGImageAlphaInfo.premultipliedLast.rawValue | (retina ? CGBitmapInfo.floatComponents.rawValue|CGBitmapInfo.byteOrder16Little.rawValue : 0)
            let ctx=CGContext(data:nil,width:size,height:size,bitsPerComponent:retina ? 16 : 8,bytesPerRow:0,
                            space:space,bitmapInfo:bits)!
            if retina {ctx.scaleBy(x:2,y:2)}
            ctx.clear(rect)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(cgContext:ctx,flipped:false)
            tile.draw(rect)
            ctx.flush()
            NSGraphicsContext.restoreGraphicsState()
            return Data(bytes:ctx.data!,count:ctx.bytesPerRow*ctx.height)
        }
        func exact(_ fill:Double,_ slot:Int,_ steps:Int,_ badge:String?,retina:Bool=true,checkHit:Bool=false) throws {
            try autoreleasepool {
                let t=Double(slot)*6.4/Double(steps)
                let cg=try water.image(size:192, fill:fill,seconds:t)
                let image=NSImage(cgImage:cg,size:NSSize(width:192,height:192))
                reference.picture=image
                reference.badge=badge
                let old=try viewBytes(reference,retina)
                let hit=live.cache.contains(slot,.init(fill:fill,badge:badge,count:steps))
                if checkHit { precondition(hit,"Cold when expected cached") }
                live.index=slot
                live.picture=hit ? nil : image
                live.missingTime=t
                live.missingFill=fill
                live.fallbackRenderer=water
                live.badge=badge
                let new=try viewBytes(live,retina)
                precondition(old == new,"Difference at \(fill), \(slot), mode \(hit)")
                if checkHit {precondition(live.picture==nil);hits+=1}
                frames+=1
            }
        }
        // Compare incremental replacement against a freshly cleared bitmap,
        // including skipped frames and the wrap back to the start of a wave.
        func verifyReplacement() {
            func context() -> CGContext {
                let bits = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.floatComponents.rawValue | CGBitmapInfo.byteOrder16Little.rawValue
                let ctx = CGContext(data:nil,width:256,height:256,bitsPerComponent:16,bytesPerRow:0,
                    space:CGColorSpace(name:CGColorSpace.extendedDisplayP3)!,bitmapInfo:bits)!
                ctx.scaleBy(x:2,y:2)
                return ctx
            }
            let current=context(), fresh=context()
            var previous: Int?
            for step in 0..<348 {
                let index = (step < 232 ? step : step*13) % 116
                precondition(live.cache.present(index,in:current,bounds:rect,replacing:previous))
                fresh.clear(rect)
                precondition(live.cache.present(index,in:fresh,bounds:rect))
                precondition(memcmp(current.data!,fresh.data!,fresh.bytesPerRow*fresh.height)==0)
                previous=index
            }
        }
        for percent in [1,20,55,87,100] {
            for pass in 0...1 {
                for i in 0..<116 {try exact(Double(percent)/100,i,116,"\(percent)%",checkHit:pass==1)}
            }
            verifyReplacement()
            print("level",percent,"bytes",live.cache.cachedBytes)
            tests+=1
        }
        for pass in 0...1 {
            for i in 0..<52 {try exact(0.55,i,52,nil,retina:false,checkHit:pass==1)}
        }
        try exact(0.55,0,52,nil,retina:true)
        try exact(0.55,0,52,nil,retina:true,checkHit:true)
        live.cache.underPressure = true
        try exact(0.55,0,52,nil)
        precondition(live.cache.cachedBytes == 0)
        live.cache.underPressure = false
        try exact(0.55,0,52,nil)
        try exact(0.55,0,52,nil,checkHit:true)
        live.cache.reset()
        try exact(0,0,116,"0%")
        print("PASS: \(frames) frame pairs byte-identical including \(hits) cache hits, \(tests) normal cycles, low power, hidden badge, display change, zero and eviction")
    }
}
