import Foundation
import Vision
import CoreImage

do {
    guard #available(macOS 14.0, *), CommandLine.arguments.count == 2 else {
        throw NSError(domain: "BackgroundRemoval", code: 1)
    }
    let url = URL(fileURLWithPath: CommandLine.arguments[1])
    let handler = VNImageRequestHandler(url: url)
    let request = VNGenerateForegroundInstanceMaskRequest()
    try handler.perform([request])
    guard let mask = request.results?.first, !mask.allInstances.isEmpty else {
        throw NSError(domain: "BackgroundRemoval", code: 2)
    }
    let pixels = try mask.generateMaskedImage(ofInstances: mask.allInstances, from: handler, croppedToInstancesExtent: false)
    let image = CIImage(cvPixelBuffer: pixels)
    let context = CIContext()
    let png = context.pngRepresentation(of: image, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
    guard let png else { throw NSError(domain: "BackgroundRemoval", code: 3) }
    FileHandle.standardOutput.write(png)
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(1)
}
