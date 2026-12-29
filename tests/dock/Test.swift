import Foundation

@main struct Test {
    static func run(_ value: String) throws -> Quota {
        setenv("FIXTURE", value, 1)
        defer {
            let pid = Int32((try! String(contentsOfFile: "fake.pid", encoding: .utf8)).trimmingCharacters(in:.whitespacesAndNewlines))!
            precondition(kill(pid, 0) < 0 && errno == ESRCH)
        }
        return try QuotaReader.probe(URL(fileURLWithPath: FileManager.default.currentDirectoryPath + "/Fake.sh"), timeout: value == "timeout" ? 0.55 : 2, home: "/fixture/codex")
    }
    static func main() throws {
        let q = try run(#"{"rateLimitsByLimitId":{"codex":{"primary":{"usedPercent":8,"windowDurationMins":300},"secondary":{"usedPercent":45.5,"windowDurationMins":10080,"resetsAt":1800000000}}},"rateLimits":{"primary":{"usedPercent":15}}}"#)
        precondition(q.usedPercent == 45.5 && q.windowMinutes == 10080 && q.resetsAt?.timeIntervalSince1970 == 1800000000)
        let fallback = try run(#"{"rateLimits":{"primary":{"usedPercent":12,"windowDurationMins":300}}}"#)
        precondition(fallback.windowMinutes == 300 && fallback.resetsAt == nil)
        let weeklyOnly = try run(#"{"rateLimitsByLimitId":{"codex":{"limitId":"codex","primary":{"usedPercent":0,"windowDurationMins":10080},"secondary":null}}}"#)
        precondition(weeklyOnly.usedPercent == 0)
        for fixture in ["error","empty","{}",#"{"rateLimits":{"primary":{"usedPercent":300}}}"#,#"{"rateLimits":{"limitId":"spark","primary":{"usedPercent":7}}}"#] {
            do { _ = try run(fixture); fatalError() }
            catch QuotaReader.Failure.unavailable { }
        }
        let start = Date()
        do { _ = try run("timeout"); fatalError() }
        catch QuotaReader.Failure.timedOut { precondition(Date().timeIntervalSince(start) < 2) }
        print("PASS 9 isolated RPC tests: weekly, short, fallback, errors, bounds, timeout and child cleanup")
    }
}
