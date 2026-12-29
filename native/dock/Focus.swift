import Foundation
import OSAKit

// A separately signed background agent owns JXA. Never launch another copy
// of the foreground app, even briefly. Closing stdin releases the agent.
actor TabFocus {
    private var worker: Process?
    private var idle: Task<Void, Never>?
    private var generation = 0

    private func stop() {
        (worker?.standardInput as? Pipe)?.fileHandleForWriting.closeFile()
        worker = nil
    }

    private func expire(_ ticket: Int) {
        if ticket == generation { stop() }
    }

    func destination(for board: Board) -> Board.Destination? {
        generation += 1
        idle?.cancel()
        do {
            if worker?.isRunning != true {
                stop()
                let child = Process(), input = Pipe()
                child.executableURL = Bundle.main.bundleURL
                    .appendingPathComponent("Contents/Helpers/SnapinFocus.app/Contents/MacOS/SnapinFocus")
                child.arguments = ["--focus-worker"]
                child.standardInput = input
                child.standardOutput = Pipe()
                child.standardError = FileHandle.nullDevice
                guard fcntl(input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1) != -1 else { return nil }
                try child.run()
                worker = child
            }
            guard let input = worker?.standardInput as? Pipe, let output = worker?.standardOutput as? Pipe
            else { stop(); return nil }
            try input.fileHandleForWriting.write(contentsOf: Data("focus\n".utf8))
            let reply = try output.fileHandleForReading.read(upToCount: 1)
            guard let reply, let status = String(data: reply, encoding: .ascii),
                  ["F", "M", "O"].contains(status) else { stop(); return nil }
            idle = Task { [ticket = generation] in
                do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
                expire(ticket)
            }
            if status == "F" { return .focused }
            let marker = status == "M" ? "#snapin-dock" : ""
            return URL(string: board.root + marker).map(Board.Destination.open)
        } catch {
            stop()
            return nil
        }
    }
}

private final class LocalSession: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private struct Identity: Decodable {
    let storageScope: String
    let instance: String?
    let legacyPreferences: Bool
}

// Synchronous only inside the helper. A failed probe hands control back to
// desktop-open.mjs for startup, update waits and authoritative errors.
private func matches(_ board: Board, _ session: URLSession) -> Bool {
    guard let url = URL(string: board.root + "api/session") else { return false }
    let done = DispatchSemaphore(value: 0)
    let result = DispatchSemaphore(value: 0)
    session.dataTask(with: url) { data, response, error in
        defer { done.signal() }
        guard error == nil, (response as? HTTPURLResponse)?.statusCode == 200, let data,
              let info = try? JSONDecoder().decode(Identity.self, from: data),
              info.storageScope == board.scope, info.instance == board.instance,
              info.legacyPreferences == board.personal else { return }
        result.signal()
    }.resume()
    return done.wait(timeout: .now() + 2) == .success && result.wait(timeout: .now()) == .success
}

func runFocusWorker(_ board: Board) {
    guard (1...65535).contains(board.port) else { return }
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.timeoutIntervalForResource = 2
    let session = URLSession(configuration: config, delegate: LocalSession(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    var script: OSAScript?
    while readLine() == "focus" {
        alarm(17)
        let reply: String = autoreleasepool {
            guard matches(board, session) else { return "S" }
            if script == nil {
                guard let js = try? String(contentsOf: Board.resources.appendingPathComponent("desktop-focus.js"), encoding: .utf8),
                      let language = OSALanguage(forName: "JavaScript") else { return "S" }
                let source = "var snapinRoot = '\(board.root)';\n" + js
                let compiled = OSAScript(source: source, language: language)
                guard compiled.compileAndReturnError(nil) else { return "S" }
                script = compiled
            }
            switch script?.executeAndReturnError(nil)?.stringValue {
            case "focused": return "F"
            case "missing": return "M"
            case "fallback": return "O"
            default: return "S"
            }
        }
        alarm(0)
        FileHandle.standardOutput.write(Data(reply.utf8))
    }
}
