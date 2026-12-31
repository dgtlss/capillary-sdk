// Run after ./capillary package examples/plain on a Mac with a graphical session.
// swift tests/plain_benchmark.swift [sample count]
import Foundation
import CoreGraphics

let release = URL(fileURLWithPath: "examples/plain/.capillary/release")
let app = release.appendingPathComponent("Measure.app")
let exe = app.appendingPathComponent("Contents/MacOS/Measure")
let count = CommandLine.arguments.dropFirst().first.flatMap(Int.init) ?? 7
precondition(count > 0)

func output(_ command: String, _ arguments: [String]) throws -> String {
    let process = Process(), pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: command)
    process.arguments = arguments
    process.standardOutput = pipe
    try process.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    precondition(process.terminationStatus == 0)
    return String(decoding: data, as: UTF8.self)
}

func visible(_ pid: pid_t) -> Bool {
    let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
    let windows = info as? [[String:Any]] ?? []
    return windows.contains {
        $0[kCGWindowOwnerPID as String] as? Int32 == pid && $0[kCGWindowLayer as String] as? Int == 0
    }
}

func launch(inspect: Bool) throws -> (Double, Int) {
    let process = Process()
    process.executableURL = exe
    let start = DispatchTime.now()
    try process.run()
    defer {
        if process.isRunning { process.terminate() }
        process.waitUntilExit()
    }
    let id = String(process.processIdentifier)
    while !visible(process.processIdentifier) {
        precondition(process.isRunning && DispatchTime.now() < start + .seconds(10), "No visible window")
        usleep(1_000)
    }
    let ms = Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1e6
    usleep(500_000)
    let rss = try output("/bin/ps", ["-o", "rss=", "-p", id])
    if inspect {
        let images = try output("/usr/bin/vmmap", ["-w", id])
        precondition(!images.contains("/WebKit.framework") && !images.contains("/JavaScriptCore.framework"),
                     "A browser framework was mapped at launch")
        print(images.split(separator: "\n").first { $0.hasPrefix("Physical footprint:") } ?? "")
    }
    return (ms, Int(rss.trimmingCharacters(in: .whitespacesAndNewlines))!)
}

func bytes(_ file: URL) throws -> Int {
    try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
}

let files = FileManager.default.enumerator(at: app, includingPropertiesForKeys: [.isRegularFileKey])!
let installed = try files.compactMap { $0 as? URL }.reduce(0) { total, url in
    try total + (url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true ? bytes(url) : 0)
}
let zip = try FileManager.default.contentsOfDirectory(at: release, includingPropertiesForKeys: nil)
    .first { $0.pathExtension == "zip" }!
print("Bytes (executable, installed, archive)", try bytes(exe), installed, try bytes(zip))
print("Warmup (ms, RSS KiB)", try launch(inspect: true))
var samples = [(Double, Int)]()
for _ in 0..<count {
    samples.append(try launch(inspect: false))
    print(samples.last!)
}
func median(_ numbers: [Double]) -> Double {
    let sorted = numbers.sorted()
    return (sorted[(count-1)/2] + sorted[count/2]) / 2
}
print("Median time to first on-screen window (ms)", median(samples.map { $0.0 }))
print("Median RSS 500 ms later (MiB)", median(samples.map { Double($0.1) / 1024 }))
