import AppKit
import ApplicationServices
import Foundation

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &result) == .success else {
        return nil
    }
    return result
}

func element(_ value: CFTypeRef?) -> AXUIElement? {
    guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func sessionID(_ value: CFTypeRef?) -> String? {
    let url = (value as? URL) ?? (value as? String).flatMap(URL.init(string:))
    guard let url, url.scheme == "app", url.host == "localhost" else { return nil }
    let parts = url.pathComponents
    guard parts.count == 3, parts[1] == "epitaxy" else { return nil }
    let id = parts[2]
    guard id.range(of: "^local_[0-9a-fA-F-]+$", options: .regularExpression) != nil else {
        return nil
    }
    return id
}

if CommandLine.arguments.contains("--codex-pid") {
    if let codex = NSRunningApplication.runningApplications(withBundleIdentifier: "com.openai.codex").first {
        print(codex.processIdentifier)
    }
    exit(0)
}

if CommandLine.arguments.contains("--foreground-agent") {
    switch NSWorkspace.shared.frontmostApplication?.bundleIdentifier {
    case "com.openai.codex": print("codex")
    case "com.anthropic.claudefordesktop": print("claude")
    case "com.deepseek.dsh": print("dsh")
    case "com.workbuddy.workbuddy-ai", "com.tencent.workbuddy.mac": print("workbuddy")
    default: break
    }
    exit(0)
}
guard AXIsProcessTrusted() else {
    print("permission")
    exit(0)
}
let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "com.anthropic.claudefordesktop")
guard let claude = apps.first(where: { $0.bundleURL?.path == "/Applications/Claude.app" }) else {
    print("closed")
    exit(0)
}
let app = AXUIElementCreateApplication(claude.processIdentifier)
AXUIElementSetMessagingTimeout(app, 1.0)
guard let window = element(attribute(app, kAXFocusedWindowAttribute))
        ?? element(attribute(app, kAXMainWindowAttribute)) else {
    print("no-window")
    exit(0)
}

// Prefer the web area containing keyboard focus when a split view shows two sessions.
var focus = element(attribute(app, kAXFocusedUIElementAttribute))
for _ in 0..<24 {
    guard let current = focus else { break }
    if let id = sessionID(attribute(current, kAXURLAttribute)) {
        print(id)
        exit(0)
    }
    focus = element(attribute(current, kAXParentAttribute))
}

var pending = [window]
var ids = Set<String>()
var visited = 0
while let current = pending.popLast(), visited < 150 {
    visited += 1
    if let id = sessionID(attribute(current, kAXURLAttribute)) { ids.insert(id) }
    // The main web area's URL is sufficient. Do not enumerate conversation content.
    if (attribute(current, kAXRoleAttribute) as? String) == "AXWebArea" { continue }
    if let children = attribute(current, kAXChildrenAttribute) as? [AXUIElement] {
        pending.append(contentsOf: children)
    }
}
print(ids.count == 1 ? ids.first! : (ids.isEmpty ? "no-session" : "ambiguous"))
