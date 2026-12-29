import AppKit

// Only the locally signed app carries this machine's launch settings.
// desktop-open.mjs remains the cold-start and recovery path.
struct Board: Decodable, Sendable {
    let port: Int
    let scope: String
    let instance: String?
    var root: String { "http://127.0.0.1:\(port)/" }
    let personal: Bool
    let codexHome: String?
    let codexCLI: String

    static let isFocusAgent = Bundle.main.bundleIdentifier?.hasSuffix(".focus") == true

    // The nested agent reads the same signed resources as its containing app.
    static var resources: URL {
        if isFocusAgent {
            return Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Resources", isDirectory: true)
        }
        return Bundle.main.resourceURL!
    }
    static func load() throws -> Board {
        let data = try Data(contentsOf: resources.appendingPathComponent("board.json"))
        return try JSONDecoder().decode(Board.self, from: data)
    }

    enum Destination { case focused, open(URL) }

    func destination(reuse: Bool) throws -> Destination {
        let process = Process(), output = Pipe()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = reuse ? ["start.sh", "--reuse"] : ["start.sh"]
        process.currentDirectoryURL = Board.resources
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        try process.run()
        let reply = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        let expected = "http://127.0.0.1:\(port)/"
        guard process.terminationStatus == 0, (1...65535).contains(port)
        else { throw CocoaError(.fileReadCorruptFile) }
        if reuse && reply == Data("focused\n".utf8) { return .focused }
        let marked = reuse && reply == Data((expected + "#snapin-dock\n").utf8)
        guard marked || reply == Data((expected + "\n").utf8),
              let url = URL(string: marked ? expected + "#snapin-dock" : expected)
        else { throw CocoaError(.fileReadCorruptFile) }
        return .open(url)
    }
}

@main @MainActor
final class SnapinLauncher: NSObject, NSApplicationDelegate {
    private let focus = TabFocus()
    private let board: Board
    private let dock: LiveDock
    private var opening = false
    private var lastOpen: TimeInterval = -1
    private var openTitle: String { board.personal ? "打开个人画板" : "打开团队画板" }

    private init(board: Board) {
        self.board = board
        dock = LiveDock(reader: QuotaReader(executable: URL(fileURLWithPath: board.codexCLI), home: board.codexHome))
    }

    static func main() {
        let worker = CommandLine.arguments.contains("--focus-worker")
        if Board.isFocusAgent || worker {
            guard Board.isFocusAgent, worker,
                  Bundle.main.object(forInfoDictionaryKey: "LSUIElement") as? Bool == true,
                  let board = try? Board.load() else { exit(1) }
            // LSUIElement keeps the agent off the Dock from process creation.
            // Prohibit activation before loading any browser automation code.
            let app = NSApplication.shared
            app.setActivationPolicy(.prohibited)
            guard app.activationPolicy() != .regular else { exit(1) }
            runFocusWorker(board)
            return
        }
        let check = CommandLine.arguments.contains("--check")
        guard let board = try? Board.load() else {
            if !check { showError() }
            exit(1)
        }
        // Exercise the signed app bundle without opening a browser or reading usage.
        if check {
            guard case .open(let address) = try? board.destination(reuse: false) else { exit(1) }
            print(address.absoluteString)
            return
        }
        let app = NSApplication.shared
        let controller = SnapinLauncher(board: board)
        app.setActivationPolicy(.regular)
        app.delegate = controller
        withExtendedLifetime(controller) { app.run() }
    }

    private static func showError() {
        NSApplication.shared.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = "暂时无法打开 Snapin Canvas"
        alert.informativeText = "请检查原画板的安装目录、端口和文件访问权限，或从画板重新添加启动器。"
        alert.runModal()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu(), actions = NSMenu()
        let top = NSMenuItem()
        menu.addItem(top)
        actions.addItem(item(openTitle, #selector(open), "o"))
        actions.addItem(item("在新标签页打开", #selector(openNewTab), "t"))
        actions.addItem(item("刷新 Codex 用量", #selector(refresh), "r"))
        actions.addItem(.separator())
        actions.addItem(item("退出 Snapin Canvas", #selector(quit), "q"))
        top.submenu = actions
        NSApp.mainMenu = menu
        open()
        dock.start()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        open()
        return false
    }

    @objc private func open() { launch(reuse: true) }
    @objc private func openNewTab() { launch(reuse: false) }

    private func launch(reuse: Bool) {
        let now = ProcessInfo.processInfo.systemUptime
        guard !opening, !reuse || now - lastOpen > 0.8 else { return }
        lastOpen = now
        opening = true
        Task {
            defer { opening = false }
            var destination = reuse ? await focus.destination(for: board) : nil
            if destination == nil {
                destination = await Task.detached { [board] in try? board.destination(reuse: reuse) }.value
            }
            switch destination {
            case .focused: return
            case .open(let address):
                if !NSWorkspace.shared.open(address) { Self.showError() }
            case nil: Self.showError()
            }
        }
    }

    private func item(_ title: String, _ action: Selector? = nil, _ key: String = "") -> NSMenuItem {
        let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
        entry.target = self
        return entry
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        if let value = dock.quota {
            menu.addItem(item("Codex · \(value.cycle)已用 \(value.badge)  ·  剩余 \(100 - value.percent)%"))
            menu.addItem(item(value.reset))
        } else {
            menu.addItem(item(dock.refreshing ? "正在读取 Codex 用量…" : "Codex 用量暂时不可用"))
        }
        menu.addItem(.separator())
        menu.addItem(item(openTitle, #selector(open)))
        menu.addItem(item("在新标签页打开", #selector(openNewTab)))
        menu.addItem(item("刷新 Codex 用量", #selector(refresh)))
        let badge = item("显示百分比", #selector(toggle))
        badge.state = dock.showPercent ? .on : .off
        menu.addItem(badge)
        return menu
    }

    @objc private func toggle() { dock.toggle() }
    @objc private func refresh() { dock.refresh() }
    @objc private func quit() { NSApp.terminate(nil) }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let pending = dock.stop() else { return .terminateNow }
        Task {
            await pending.value
            sender.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }
}
