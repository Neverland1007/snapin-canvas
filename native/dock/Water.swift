import Foundation
import MetalKit

enum PaintError: Error { case missingAssets, noMetal, renderFailed }

// One queue, no overlapping frames. The Dock requires a CPU-backed image,
// so read back only a small shared texture when the inspector isn't on screen.
final class Water: @unchecked Sendable {
    // The lock guards all mutable output textures through GPU completion/readback.
    private let frameLock = NSLock()
    private let queue: MTLCommandQueue
    private let pipeline: MTLComputePipelineState
    private let assets: URL
    private var art: MTLTexture?
    private var outputs: [Int: MTLTexture] = [:]
    private let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!

    init(assets: URL) throws {
        guard let device = MTLCreateSystemDefaultDevice(),
              let queue = device.makeCommandQueue() else { throw PaintError.noMetal }
        self.queue = queue
        self.assets = assets
        let source = try String(contentsOf: assets.appendingPathComponent("Water.metal"), encoding: .utf8)
        let library = try device.makeLibrary(source: source, options: nil)
        guard let liquid = library.makeFunction(name: "liquid") else { throw PaintError.missingAssets }
        pipeline = try device.makeComputePipelineState(function: liquid)
        art = try loadArt()
    }

    private func loadArt() throws -> MTLTexture {
        try MTKTextureLoader(device:queue.device).newTexture(
            URL: assets.appendingPathComponent("Icon.png"), options: [
                .SRGB: false, .origin: MTKTextureLoader.Origin.topLeft
            ])
    }

    // Retain the pipeline but release the 1024px art and output textures once
    // the wave can play entirely from memory. Reload only for actual changes.
    func releaseTextures() {
        frameLock.lock()
        defer { frameLock.unlock() }
        outputs.removeAll()
        art = nil
    }

    func image(size: Int, fill: Double, seconds: Double, tilt: Double = 0, glow: Double = 0) throws -> CGImage {
        frameLock.lock()
        defer { frameLock.unlock() }
        if art == nil { art = try loadArt() }
        if outputs[size] == nil {
            let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: size,
                                                                height: size, mipmapped: false)
            desc.usage = .shaderWrite
            desc.storageMode = .shared
            outputs[size] = queue.device.makeTexture(descriptor: desc)
        }
        guard let target = outputs[size], let buffer = queue.makeCommandBuffer(),
              let encoder = buffer.makeComputeCommandEncoder() else { throw PaintError.renderFailed }
        var args = SIMD4<Float>(Float(min(1,max(0,fill))), Float(seconds.truncatingRemainder(dividingBy: 6.4) * .pi / 3.2),
                                Float(tilt), Float(glow))
        encoder.setComputePipelineState(pipeline)
        encoder.setTexture(art, index: 0)
        encoder.setTexture(target, index: 1)
        encoder.setBytes(&args, length: MemoryLayout.size(ofValue: args), index: 0)
        encoder.dispatchThreads(MTLSize(width: size, height: size, depth: 1),
                                threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
        encoder.endEncoding()
        buffer.commit()
        buffer.waitUntilCompleted()
        guard buffer.status == .completed else { throw buffer.error ?? PaintError.renderFailed }
        let stride = 4 * size
        var pixels = Data(count: stride * size)
        pixels.withUnsafeMutableBytes { bytes in
            target.getBytes(bytes.baseAddress!, bytesPerRow: stride, from: MTLRegionMake2D(0,0,size,size), mipmapLevel: 0)
        }
        let format = CGBitmapInfo.byteOrder32Little.union(.init(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue))
        guard let provider = CGDataProvider(data: pixels as CFData),
              let image = CGImage(width: size, height: size, bitsPerComponent: 8, bitsPerPixel: 32,
                                  bytesPerRow: stride, space: colorSpace, bitmapInfo: format,
                                  provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
        else { throw PaintError.renderFailed }
        return image
    }
}
