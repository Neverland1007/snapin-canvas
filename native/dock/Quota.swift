import Foundation
import Darwin

struct Quota: Codable, Sendable {
    let usedPercent: Double
    let windowMinutes: Int?
    let resetsAt: Date?
}

struct QuotaReader: Sendable {
    let executable: URL
    let home: String?

    enum Failure: Error { case unavailable, timedOut }

    func read() async throws -> Quota {
        let request = Task.detached(priority: .utility) {
            try Self.probe(executable, timeout: 18, home: home)
        }
        return try await withTaskCancellationHandler {
            try await request.value
        } onCancel: { request.cancel() }
    }

    private struct Window: Decodable {
        let usedPercent: Double
        let windowDurationMins: Int?
        let resetsAt: TimeInterval?
    }
    private struct Bucket: Decodable {
        let limitId: String?
        let primary, secondary: Window?
    }
    private struct Snapshot: Decodable {
        let rateLimits: Bucket?
        let rateLimitsByLimitId: [String: Bucket]?
    }

    private static func decode(_ data: Data) throws -> Quota {
        let decoder = JSONDecoder()
        guard let limits = try? decoder.decode(Snapshot.self, from: data),
              let bucket = limits.rateLimitsByLimitId?["codex"] ??
                (limits.rateLimitsByLimitId == nil || limits.rateLimits?.limitId == "codex" ? limits.rateLimits : nil),
              bucket.limitId == nil || bucket.limitId == "codex" else { throw Failure.unavailable }
        let windows = [bucket.primary, bucket.secondary].compactMap { $0 }
        guard let window = windows.first(where: { $0.windowDurationMins == 7 * 24 * 60 }) ?? windows.first,
              window.usedPercent.isFinite, (0...100).contains(window.usedPercent) else { throw Failure.unavailable }
        return Quota(usedPercent: window.usedPercent, windowMinutes: window.windowDurationMins,
                     resetsAt: window.resetsAt.map { Date(timeIntervalSince1970: $0) })
    }

    // One short-lived, read-only RPC session. Never expose stderr or raw account responses.
    static func probe(_ executable: URL, timeout: TimeInterval, home: String? = nil) throws -> Quota {
        let child = Process(), input = Pipe(), output = Pipe()
        child.executableURL = executable
        if let home { child.environment = ProcessInfo.processInfo.environment.merging(["CODEX_HOME":home]) { _, new in new } }
        child.arguments = ["app-server", "-c", "features.respect_system_proxy=true"]
        child.standardInput = input
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice
        let writer = input.fileHandleForWriting, reader = output.fileHandleForReading
        _ = fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1)
        try Task.checkCancellation()
        try child.run()
        defer {
            try? writer.close()
            try? reader.close()
            if child.isRunning { child.terminate() }
            for _ in 0..<20 where child.isRunning { usleep(10_000) }
            if child.isRunning { kill(child.processIdentifier, SIGKILL) }
            for _ in 0..<20 where child.isRunning { usleep(10_000) }
        }

        let deadline = ProcessInfo.processInfo.systemUptime + timeout
        var buffer = Data(), chunk = [UInt8](repeating: 0, count: 8192)
        func send(_ message: String) throws {
            try writer.write(contentsOf: Data((message + "\n").utf8))
        }
        func reply(_ id: Int) throws -> Data {
            while true {
                try Task.checkCancellation()
                let remaining = deadline - ProcessInfo.processInfo.systemUptime
                guard remaining > 0 else { throw Failure.timedOut }
                if let newline = buffer.firstIndex(of: 10) {
                    let line = buffer[..<newline]
                    buffer.removeSubrange(...newline)
                    guard let msg = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
                          msg["id"] != nil else { continue }
                    guard msg["method"] == nil else { throw Failure.unavailable }
                    guard msg["id"] as? Int == id else { continue }
                    guard let result = msg["result"] as? [String: Any] else { throw Failure.unavailable }
                    return try JSONSerialization.data(withJSONObject: result)
                }
                var fd = pollfd(fd: reader.fileDescriptor, events: Int16(POLLIN), revents: 0)
                let count = poll(&fd, 1, Int32(min(200, ceil(remaining * 1000))))
                if count == 0 { continue }
                if count < 0 && errno == EINTR { continue }
                guard count > 0 else { throw Failure.unavailable }
                // FileHandle.read(upToCount:) can block waiting for more bytes on an open pipe.
                let received = Darwin.read(fd.fd, &chunk, 8192)
                if received < 0 && errno == EINTR { continue }
                guard received > 0, buffer.count + received <= 1_048_576 else { throw Failure.unavailable }
                buffer.append(contentsOf: chunk.prefix(received))
            }
        }
        try send(#"{"id":1,"method":"initialize","params":{"clientInfo":{"name":"snapin-dock","title":"Snapin Canvas","version":"1.0"}}}"#)
        _ = try reply(1)
        try send(#"{"method":"initialized"}"#)
        try send(#"{"method":"account/rateLimits/read","id":2}"#)
        return try decode(reply(2))
    }
}
