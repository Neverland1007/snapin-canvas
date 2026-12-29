import AppKit

// Only the locally signed app carries this machine's launch settings.
// desktop-open.mjs owns startup, scope checks and the team/personal distinction.
private struct Board: Decodable, Sendable {
    let port: Int
    let personal: Bool
    let codexHome: String?
    let codexCLI: String

    static var resources: URL { Bundle.main.resourceURL! }
    static func load() throws -> Board {
        let data = try Data(contentsOf: resources.appendingPathComponent("board.json"))
        return try JSONDecoder().decode(Board.self, from: data)
    }

    func address() throws -> URL {
        let process = Process(), output = Pipe()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["start.sh"]
        process.currentDirectoryURL = Board.resources
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        try process.run()
        let reply = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        let expected = "http://127.0.0.1:\(port)/"
        guard process.terminationStatus == 0, (1...65535).contains(port),
              reply == Data((expected + "\n").utf8), let url = URL(string: expected)
        else { throw CocoaError(.fileReadCorruptFile) }
        return url
    }
}

@main @MainActor
final class SnapinLauncher: NSObject, NSApplicationDelegate {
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
        let check = CommandLine.arguments.contains("--check")
        guard let board = try? Board.load() else {
            if !check { showError() }
            exit(1)
        }
        // Exercise the signed app bundle without opening a browser or reading usage.
        if check {
            guard let address = try? board.address() else { exit(1) }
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

    @objc private func open() {
        let now = ProcessInfo.processInfo.systemUptime
        guard !opening, now - lastOpen > 0.8 else { return }
        lastOpen = now
        opening = true
        Task {
            defer { opening = false }
            let address = await Task.detached { [board] in try? board.address() }.value
            guard let address, NSWorkspace.shared.open(address) else {
                Self.showError()
                return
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
