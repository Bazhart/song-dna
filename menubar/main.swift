// Song DNA menu-bar app: a native macOS wrapper that floats the widget above every other window.
// Click the menu-bar icon to show/hide it. Right-click for options. No dependencies, no Dock icon.
import Cocoa
import WebKit

let port = 8888
let base = "http://127.0.0.1:\(port)"
let projectDir = (Bundle.main.object(forInfoDictionaryKey: "SongDNAProjectDir") as? String)
    ?? (CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath)

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, NSWindowDelegate {
    var item: NSStatusItem!
    var panel: NSPanel!
    var web: WKWebView!
    var serverProc: Process?
    var onTop = true
    var timer: Timer?
    var retries = 0
    var autoFit = true          // window height follows the content until you resize it by hand

    func applicationDidFinishLaunching(_ n: Notification) {
        NSApp.setActivationPolicy(.accessory)
        startServerIfNeeded()
        setupPanel()
        setupStatusItem()
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.refreshTitle() }
        refreshTitle()
        showPanel()
    }

    func applicationWillTerminate(_ n: Notification) { serverProc?.terminate() }

    // MARK: server (started by this app only if nothing is listening yet)
    func serverIsUp() -> Bool {
        var up = false
        let sem = DispatchSemaphore(value: 0)
        var req = URLRequest(url: URL(string: base + "/api/status")!); req.timeoutInterval = 1
        URLSession.shared.dataTask(with: req) { _, resp, _ in up = (resp as? HTTPURLResponse)?.statusCode == 200; sem.signal() }.resume()
        _ = sem.wait(timeout: .now() + 1.5)
        return up
    }

    func startServerIfNeeded() {
        if serverIsUp() { return }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-lc", "cd '\(projectDir)' && exec node server.js"]
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        do { try p.run(); serverProc = p } catch { NSLog("could not start server: \(error)") }
    }

    // MARK: floating panel
    func setupPanel() {
        let cfg = WKWebViewConfiguration()
        cfg.mediaTypesRequiringUserActionForPlayback = []   // hover-to-hear previews
        cfg.userContentController.add(self, name: "drag")  // page header asks the window to start moving
        cfg.userContentController.add(self, name: "size")  // page reports its content height
        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")

        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 400, height: 680),
                        styleMask: [.titled, .closable, .resizable, .utilityWindow],   // real titlebar strip = a native drag handle
                        backing: .buffered, defer: false)
        panel.title = "Song DNA"
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.delegate = self
        panel.titleVisibility = .hidden
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.backgroundColor = NSColor(calibratedRed: 0.05, green: 0.05, blue: 0.06, alpha: 1)
        panel.minSize = NSSize(width: 300, height: 220)
        panel.contentView = web
        panel.setFrameAutosaveName("SongDNAPanel")
        if !panel.setFrameUsingName("SongDNAPanel") { panel.center() }
        if panel.frame.width < 340 { var f = panel.frame; f.size.width = 400; panel.setFrame(f, display: false) }
        load()
    }

    func load() { web.load(URLRequest(url: URL(string: base + "/?widget=1")!)) }

    func showPanel() {
        panel.level = onTop ? .floating : .normal
        panel.orderFrontRegardless()
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    func togglePanel() { panel.isVisible ? panel.orderOut(nil) : showPanel() }

    // MARK: menu-bar item
    func setupStatusItem() {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let b = item.button {
            b.image = NSImage(systemSymbolName: "waveform", accessibilityDescription: "Song DNA")
            b.imagePosition = .imageLeft
            b.target = self
            b.action = #selector(clicked(_:))
            b.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
    }

    @objc func clicked(_ sender: NSStatusBarButton) {
        if NSApp.currentEvent?.type == .rightMouseUp { showMenu() } else { togglePanel() }
    }

    func showMenu() {
        let m = NSMenu()
        let top = NSMenuItem(title: "Always on top", action: #selector(toggleOnTop), keyEquivalent: "")
        top.state = onTop ? .on : .off; top.target = self; m.addItem(top)
        let fit = NSMenuItem(title: "Auto-fit height", action: #selector(toggleAutoFit), keyEquivalent: "")
        fit.state = autoFit ? .on : .off; fit.target = self; m.addItem(fit)
        let reload = NSMenuItem(title: "Reload", action: #selector(reloadPage), keyEquivalent: "r"); reload.target = self; m.addItem(reload)
        let br = NSMenuItem(title: "Open full view in browser", action: #selector(openBrowser), keyEquivalent: ""); br.target = self; m.addItem(br)
        m.addItem(.separator())
        let q = NSMenuItem(title: "Quit Song DNA", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"); m.addItem(q)
        item.menu = m
        item.button?.performClick(nil)
        item.menu = nil
    }

    @objc func toggleOnTop() { onTop.toggle(); panel.level = onTop ? .floating : .normal }
    @objc func reloadPage() { load() }
    @objc func toggleAutoFit() {
        autoFit.toggle()
        if autoFit { web.evaluateJavaScript("window.__reportSize && window.__reportSize(true)") }
    }

    // MARK: drag + smart sizing
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        switch message.name {
        case "drag":
            if let ev = NSApp.currentEvent { panel.performDrag(with: ev) }
        case "size":
            if let h = (message.body as? NSNumber)?.doubleValue { fit(CGFloat(h)) }
        default: break
        }
    }

    // Grow/shrink the panel to the page's content height, capped to the screen; the top edge stays put.
    func fit(_ contentH: CGFloat) {
        guard autoFit else { return }
        let vis = (panel.screen ?? NSScreen.main ?? NSScreen.screens[0]).visibleFrame
        var f = panel.frame
        let want = panel.frameRect(forContentRect: NSRect(x: 0, y: 0, width: f.width, height: contentH)).height
        let newH = min(max(want, 260), vis.height - 20)
        if abs(newH - f.height) < 3 { return }
        f.origin.y += f.height - newH
        f.size.height = newH
        if f.minY < vis.minY { f.origin.y = vis.minY }
        if f.maxY > vis.maxY { f.origin.y = vis.maxY - f.height }
        panel.setFrame(f, display: true, animate: panel.isVisible)
    }

    // Resizing by hand means "I want this size": stop auto-fitting (turn it back on from the right-click menu)
    func windowWillStartLiveResize(_ notification: Notification) { autoFit = false }

    @objc func openBrowser() { NSWorkspace.shared.open(URL(string: base + "/")!) }

    // Show "Song, Artist" next to the icon while something is playing
    func refreshTitle() {
        var req = URLRequest(url: URL(string: base + "/api/now")!); req.timeoutInterval = 4
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            var text = ""
            if let d = data, let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
               (j["playing"] as? Bool) == true, let t = j["title"] as? String {
                let a = (j["artists"] as? [String])?.first ?? ""
                text = " " + (a.isEmpty ? t : "\(t) – \(a)")
                if text.count > 34 { text = String(text.prefix(33)) + "…" }
            }
            DispatchQueue.main.async { self?.item.button?.title = text }
        }.resume()
    }

    // MARK: web view delegates
    func webView(_ w: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError e: Error) {
        retries += 1
        if retries < 20 { DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.load() } }  // server still starting
    }
    func webView(_ w: WKWebView, didFinish nav: WKNavigation!) { retries = 0; NSLog("SongDNA panel loaded") }

    func webView(_ w: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let host = action.request.url?.host ?? ""
        if action.navigationType == .linkActivated, host != "127.0.0.1", !host.hasSuffix("spotify.com"), let u = action.request.url {
            NSWorkspace.shared.open(u); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url { NSWorkspace.shared.open(u) }   // target=_blank links and "Full view" open in the default browser
        return nil
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
