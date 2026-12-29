import AppKit
import OSLog

let statusLog = Logger(subsystem: Bundle.main.bundleIdentifier ?? "local.snapin.canvas", category: "Launcher")

extension Quota {
    var percent: Int { Int(usedPercent.rounded()) }
    var badge: String { "\(percent)%" }
    var valid: Bool { resetsAt.map { $0 > Date() } ?? true }
}

@MainActor
final class LiveDock {
    private let reader: QuotaReader
    init(reader: QuotaReader) { self.reader = reader }

    private let tile = Tile()
    private let queue = DispatchQueue(label:"snapin.canvas.water", qos:.utility)
    private var renderer: Water?
    private var timer: Timer?
    private lazy var surface = NSApp.dockTile
    private var looping = false
    private var reloadTimer: Timer?
    private var request: Task<Void,Never>?
    private var inFlight = false
    private var sleeping = false
    private var sessionActive = true
    private var paused: Bool { sleeping || !sessionActive }
    private var renderFailed = false
    private var firstFrame = true
    private var didLogLoop = false
    private var level: Double = 0
    private static let period = 6.4
    private var steps = 116
    private var phase: Double = 0
    private var memory: DispatchSourceMemoryPressure?
    private var previousTick: TimeInterval?
    private var pulse: TimeInterval = -100
    private var generation: UInt64 = 0
    private var reduced = false
    private var snapshot: Quota?
    private(set) var showPercent = true
    var quota: Quota? { snapshot?.valid == true ? snapshot : nil }
    var refreshing: Bool { request != nil }
    private var badge: String? { showPercent ? quota?.badge : nil }

    func start() {
        let hub = NSWorkspace.shared.notificationCenter
        hub.addObserver(self, selector:#selector(wake), name:NSWorkspace.didWakeNotification, object:nil)
        hub.addObserver(self, selector:#selector(pause), name:NSWorkspace.screensDidSleepNotification, object:nil)
        hub.addObserver(self, selector:#selector(resume), name:NSWorkspace.screensDidWakeNotification, object:nil)
        hub.addObserver(self, selector:#selector(reconfigure), name:NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object:nil)
        NotificationCenter.default.addObserver(self, selector:#selector(reconfigure),
                                               name:.NSProcessInfoPowerStateDidChange, object:nil)
        NotificationCenter.default.addObserver(self, selector:#selector(reconfigure),
                                               name:NSApplication.didChangeScreenParametersNotification, object:nil)
        hub.addObserver(self, selector:#selector(reconfigure), name:NSWorkspace.activeSpaceDidChangeNotification, object:nil)
        hub.addObserver(self, selector:#selector(deactivateSession), name:NSWorkspace.sessionDidResignActiveNotification, object:nil)
        hub.addObserver(self, selector:#selector(activateSession), name:NSWorkspace.sessionDidBecomeActiveNotification, object:nil)
        let pressure = DispatchSource.makeMemoryPressureSource(eventMask:[.normal,.warning,.critical],queue:.main)
        pressure.setEventHandler { [weak self] in
            guard let self, let flags = self.memory?.data else { return }
            self.handlePressure(flags)
        }
        pressure.resume()
        memory = pressure
        tile.padding = 0.098
        tile.setFrameSize(surface.size)
        let resources = Bundle.main.resourceURL!
        queue.async {
            let water = try? Water(assets:resources)
            DispatchQueue.main.async {
                self.renderer = water
                self.renderFailed = water == nil
                self.reconfigure()
            }
        }
        refresh()
    }

    // No sample levels or disk cache. Keep the static app icon until there
    // is a valid window. An unavailable read never masquerades as zero usage.
    func refresh() {
        if snapshot != nil && quota == nil { apply(nil) }
        guard request == nil else { return }
        reloadTimer?.invalidate()
        request = Task { [self] in
            let data = try? await reader.read()
            request = nil
            guard !Task.isCancelled else { return }
            let valid = data?.valid == true ? data : nil
            apply(valid)
            let reset = valid?.resetsAt?.timeIntervalSinceNow ?? 300
            let delay = valid == nil ? 60 : max(1,min(300,reset))
            let reload = Timer(timeInterval:delay,repeats:false) { [weak self] _ in
                MainActor.assumeIsolated { self?.refresh() }
            }
            reload.tolerance = delay < 300 ? 0 : 3
            RunLoop.main.add(reload,forMode:.common)
            reloadTimer = reload
        }
    }

    private func apply(_ value: Quota?) {
        if let value, value.usedPercent == snapshot?.usedPercent {
            snapshot = value
            return
        }
        if let value {
            if let snapshot, snapshot.usedPercent != value.usedPercent {
                pulse = ProcessInfo.processInfo.systemUptime
            } else if snapshot == nil {
                level = value.usedPercent / 100
            }
        } else {
            statusLog.notice("Quota unavailable or expired. Restoring static icon.")
        }
        tile.cache.reset()
        snapshot = value
        reconfigure()
    }

    func toggle() {
        showPercent.toggle()
        reconfigure()
    }
    private func handlePressure(_ flags:DispatchSource.MemoryPressureEvent) {
        // Rebuilding every frame under a sustained warning uses more CPU and
        // GPU memory than keeping the bounded compressed working set.
        tile.cache.underPressure = flags.contains(.critical)
        if tile.cache.underPressure || paused {
            tile.invalidateSurface()
            tile.cache.reset()
            looping = false
            didLogLoop = false
        }
    }

    @objc private func deactivateSession() { sessionActive = false; reconfigure() }
    @objc private func activateSession() { sessionActive = true; reconfigure() }
    @objc private func pause() { sleeping = true; reconfigure() }
    @objc private func resume() { sleeping = false; reconfigure() }
    @objc private func wake() { resume(); refresh() }

    @objc private func reconfigure() {
        tile.invalidateSurface()
        generation &+= 1
        timer?.invalidate()
        timer = nil
        looping = false
        previousTick = nil
        guard quota != nil, !renderFailed else {
            tile.picture = nil
            surface.contentView = nil
            surface.badgeLabel = badge
            surface.display()
            return
        }
        if paused {
            tile.cache.reset()
            tile.picture = nil
            didLogLoop = false
            return
        }
        guard renderer != nil else { return }
        reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if reduced { tile.cache.reset() }
        // Sample a whole number of frames without slowing the original 6.4s wave.
        let fps: Double = ProcessInfo.processInfo.isLowPowerModeEnabled ? 8 : 18
        steps = Int(ceil(Self.period * fps))
        tick()
        guard !reduced, quota?.usedPercent != 0 else { return }
        let step = Self.period/Double(steps)
        let frameTimer = Timer(fire:Date(timeIntervalSinceNow:step),interval:step,repeats:true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        frameTimer.tolerance = 0.002
        timer = frameTimer
        RunLoop.main.add(frameTimer,forMode:.common)
    }

    private func tick() {
        guard !inFlight, !paused, let renderer else { return }
        guard let quota else { refresh(); return }
        let now = ProcessInfo.processInfo.systemUptime
        let dt = min(0.15, max(0,now-(previousTick ?? now)))
        previousTick = now
        let target = quota.usedPercent / 100
        if !reduced { phase = (phase + dt).truncatingRemainder(dividingBy:Self.period) }
        if looping && tile.cache.complete {
            let slot = Int((phase * Double(steps)/Self.period).rounded()) % steps
            tile.picture = nil
            tile.index = slot
            tile.missingTime = Double(slot)*Self.period/Double(steps)
            tile.present(on:surface)
            return
        }
        level += (target-level) * (reduced || target == 0 ? 1 : 1-exp(-dt*10))
        if abs(level-target) < 0.0004 { level = target }
        let glow = reduced || target == 0 ? 0 : max(0,1-(now-pulse)/1.4)
        let fill = level, revision = generation
        let stable = !reduced && fill > 0 && fill == target && glow == 0
        let index = stable ? Int((phase * Double(steps)/Self.period).rounded()) % steps : nil
        let seconds = index.map { Double($0) * Self.period / Double(steps) } ?? phase
        if let index, tile.cache.contains(index,.init(fill:fill,badge:badge,count:steps)) {
            looping = tile.cache.complete
            if looping { renderer.releaseTextures() }
            if looping && !didLogLoop {
                didLogLoop = true
                statusLog.notice("Compact wave cache active. Released source textures.")
            }
            tile.picture = nil
            tile.index = index
            tile.missingTime = seconds
            tile.present(on:surface)
            return
        }
        inFlight = true
        queue.async {
            let cg = try? renderer.image(size:192, fill:fill, seconds:seconds, glow:glow)
            DispatchQueue.main.async {
                self.inFlight = false
                if revision != self.generation {
                    if self.quota != nil && !self.renderFailed { self.tick() }
                    return
                }
                guard self.quota != nil else { self.refresh(); return }
                guard let cg else { self.renderFailed = true; self.reconfigure(); return }
                self.tile.index = index
                self.tile.fallbackRenderer = renderer
                self.tile.missingTime = seconds
                self.tile.missingFill = fill
                self.tile.missingGlow = glow
                self.tile.picture = NSImage(cgImage:cg,size:NSSize(width:192,height:192))
                self.tile.badge = self.badge
                if self.surface.contentView !== self.tile {
                    self.surface.badgeLabel = nil
                    self.surface.contentView = self.tile
                }
                self.surface.display()
                if self.reduced || fill == 0 { renderer.releaseTextures() }
                if self.firstFrame && self.tile.badge != nil {
                    self.firstFrame = false
                    if self.quota?.windowMinutes == 10080 {
                        statusLog.notice("Live Codex weekly window drawn with percentage in Dock.")
                    } else {
                        statusLog.notice("Live Codex rate window drawn with percentage in Dock.")
                    }
                }
            }
        }
    }

    func stop() -> Task<Void,Never>? {
        tile.invalidateSurface()
        sleeping = true
        timer?.invalidate()
        reloadTimer?.invalidate()
        memory?.cancel()
        request?.cancel()
        return request
    }
}
