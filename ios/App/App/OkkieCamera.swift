import Foundation
import Network
import UIKit
import WebKit
import Capacitor

// OKKIE. AutoScore — IP-camera rechtstreeks in de iPhone-app (zie docs/autoscore/IPHONE.md).
//
// De telefoon haalt het beeld zelf bij de camera op (RTSP over TCP, H.264) en geeft het via een kleine webserver op
// 127.0.0.1 door aan de webview, met precies hetzelfde protocol als de camerabrug op een computer
// (tools/camerabrug/brug.mjs). De JavaScript-kant (js/autoscore/bridge-client.js) decodeert met WebCodecs en de
// herkenning blijft ongewijzigd. Geen laptop, geen extra kastje, geen cloud. Beelden blijven op de telefoon en worden
// nergens bewaard.
//
// Zuinig: er loopt alleen een camerastroom zolang AutoScore kijkt (de webview vraagt hem op); naar de achtergrond =
// stroom dicht. Een trage webview krijgt geen achterstand: dan worden beelden tot het volgende sleutelbeeld overgeslagen.
// Veilig: de webserver luistert alleen op 127.0.0.1, vraagt een toegangscode per start en verbindt alleen met
// adressen in het thuisnetwerk.

// MARK: - Plugin (window.Capacitor.Plugins.OkkieCamera)

@objc(OkkieCameraPlugin)
public class OkkieCameraPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OkkieCameraPlugin"
    public let jsName = "OkkieCamera"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "probe", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
    ]

    private var server: OkkieLoopbackServer?
    private var observers: [NSObjectProtocol] = []

    public override func load() {
        let nc = NotificationCenter.default
        observers.append(nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.server?.suspend()
        })
        observers.append(nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.server?.resume()
        })
    }

    deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }

    @objc func info(_ call: CAPPluginCall) {
        // TestFlight-builds hebben een sandbox-bon; App Store-builds niet. Alleen gebruikt om het AutoScore-schuifje
        // tijdens de interne proef direct te tonen (AutoScore blijft uit).
        let testflight = Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt"
        call.resolve(["available": true, "version": OkkieLoopbackServer.version, "testflight": testflight])
    }

    @objc func start(_ call: CAPPluginCall) {
        let host = (call.getString("host") ?? "").trimmingCharacters(in: .whitespaces)
        guard OkkieNet.isAllowedCamera(host) else {
            call.reject("Vul het adres van de camera in je thuisnetwerk in (bijvoorbeeld 192.168.1.40).")
            return
        }
        let port = UInt16(clamping: call.getInt("port") ?? 8554)
        // Zelfde camera: dezelfde server houden (zelfde adres en code). Na de achtergrond luistert hij zo nodig opnieuw.
        if let s = server, s.camera == host, s.rtspPort == port {
            s.ensureListening { ok in
                if ok { call.resolve(["url": s.url, "code": s.code]) }
                else { call.reject("De camera kon niet opnieuw worden gestart in de app.") }
            }
            return
        }
        server?.stop()
        let s = OkkieLoopbackServer(camera: host, rtspPort: port)
        server = s
        s.start { error in
            if let error = error { call.reject("De camera kon niet worden gestart in de app: \(error)") }
            else { call.resolve(["url": s.url, "code": s.code]) }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        server?.stop()
        server = nil
        call.resolve()
    }

    @objc func probe(_ call: CAPPluginCall) {
        let host = (call.getString("host") ?? "").trimmingCharacters(in: .whitespaces)
        guard OkkieNet.isAllowedCamera(host) else { call.reject("Geen adres in het thuisnetwerk."); return }
        let port = UInt16(clamping: call.getInt("port") ?? 8554)
        OkkieNet.probe(host: host, port: port, timeout: 4.0, queue: DispatchQueue(label: "nl.denckh.okkie.camera.probe")) { r in
            var out: [String: Any] = ["ok": r.ok, "ms": r.ms]
            if let reason = r.reason { out["reason"] = reason }
            call.resolve(out)
        }
    }

    // Zoekt in het eigen wifi-netwerk (/24) naar apparaten die op de RTSP-poort antwoorden. Eerste keer: iOS vraagt
    // toestemming voor het lokale netwerk.
    @objc func scan(_ call: CAPPluginCall) {
        let port = UInt16(clamping: call.getInt("port") ?? 8554)
        guard let own = OkkieNet.wifiAddress() else { call.reject("Geen wifi-verbinding gevonden."); return }
        OkkieNet.scan(own: own, port: port) { found in
            call.resolve(["subnet": own.split(separator: ".").prefix(3).joined(separator: ".") + ".0/24",
                          "cameras": found.map { ["host": $0.host, "ms": $0.ms] as [String: Any] }])
        }
    }
}

// MARK: - Netwerk (adresregels, bereikbaarheid, zoeken)

enum OkkieNet {
    /// Alleen adressen in het thuisnetwerk (10/8, 172.16/12, 192.168/16): de app is geen doorgeefluik naar internet.
    /// In een Debug-build ook 127.0.0.1 (zelftest in de simulator met de nep-camera).
    static func isAllowedCamera(_ ip: String) -> Bool {
        let p = ip.split(separator: ".", omittingEmptySubsequences: false).compactMap { UInt8($0) }
        guard p.count == 4, ip.split(separator: ".").count == 4 else { return false }
        if p[0] == 10 { return true }
        if p[0] == 172 && (16...31).contains(p[1]) { return true }
        if p[0] == 192 && p[1] == 168 { return true }
        #if DEBUG
        if ip == "127.0.0.1" { return true }
        #endif
        return false
    }

    struct ProbeResult { let ok: Bool; let ms: Int; let reason: String? }

    /// TCP-verbinding en een OPTIONS-verzoek: antwoordt hier een RTSP-camera?
    static func probe(host: String, port: UInt16, timeout: TimeInterval, queue: DispatchQueue, done: @escaping (ProbeResult) -> Void) {
        guard let p = NWEndpoint.Port(rawValue: port) else { done(ProbeResult(ok: false, ms: 0, reason: "ongeldige poort")); return }
        let start = Date()
        let conn = NWConnection(host: NWEndpoint.Host(host), port: p, using: .tcp)
        var finished = false
        let finish: (Bool, String?) -> Void = { ok, reason in
            if finished { return }
            finished = true
            conn.cancel()
            done(ProbeResult(ok: ok, ms: Int(Date().timeIntervalSince(start) * 1000), reason: reason))
        }
        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                let req = "OPTIONS rtsp://\(host):\(port)/main_ch RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: OKKIE-app\r\n\r\n"
                conn.send(content: req.data(using: .utf8), completion: .contentProcessed { _ in })
                conn.receive(minimumIncompleteLength: 1, maximumLength: 2048) { data, _, _, _ in
                    let text = data.flatMap { String(data: $0, encoding: .isoLatin1) } ?? ""
                    if text.hasPrefix("RTSP/1.0 200") { finish(true, nil) }
                    else if text.hasPrefix("RTSP/1.0") { finish(false, "camera antwoordt, maar weigert") }
                    else { finish(false, "camera sloot meteen (laat de camera dit toestel toe?)") }
                }
            case .failed(let e):
                finish(false, "\(e)".contains("refused") ? "weigert" : "onbereikbaar")
            case .waiting:
                finish(false, "onbereikbaar")
            default: break
            }
        }
        conn.start(queue: queue)
        queue.asyncAfter(deadline: .now() + timeout) { finish(false, "geen antwoord") }
    }

    /// Eigen IPv4-adres op wifi (en0).
    static func wifiAddress() -> String? {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }
        var found: String?
        for ptr in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let ifa = ptr.pointee
            guard let sa = ifa.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) else { continue }
            let name = String(cString: ifa.ifa_name)
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(sa, socklen_t(sa.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
                let ip = String(cString: host)
                if name == "en0" { return ip }
                #if DEBUG
                if found == nil && isAllowedCamera(ip) && ip != "127.0.0.1" { found = ip }   // simulator: netwerk van de Mac
                #endif
            }
        }
        return found
    }

    /// Alle adressen .1–.254 van het eigen /24-netwerk, maximaal 32 tegelijk, elk 0,8 s.
    static func scan(own: String, port: UInt16, done: @escaping ([(host: String, ms: Int)]) -> Void) {
        let parts = own.split(separator: ".")
        guard parts.count == 4 else { done([]); return }
        let prefix = parts.prefix(3).joined(separator: ".")
        var todo = (1...254).map { "\(prefix).\($0)" }.filter { $0 != own }
        let q = DispatchQueue(label: "nl.denckh.okkie.camera.scan")
        var active = 0
        var found: [(host: String, ms: Int)] = []
        func next() {
            while active < 32, let host = todo.popLast() {
                active += 1
                probe(host: host, port: port, timeout: 0.8, queue: q) { r in
                    active -= 1
                    if r.ok || r.reason == "camera antwoordt, maar weigert" { found.append((host: host, ms: r.ms)) }
                    if todo.isEmpty && active == 0 {
                        let sorted = found.sorted { $0.host.compare($1.host, options: .numeric) == .orderedAscending }
                        DispatchQueue.main.async { done(sorted) }
                    } else { next() }
                }
            }
        }
        q.async { next() }
    }
}

// MARK: - RTSP-sessie (H.264, RTP interleaved over TCP)
// Vertaling van tools/camerabrug/rtsp.cjs: zelfde volgorde van verzoeken, zelfde depacketiseren (enkel, STAP-A, FU-A),
// zelfde tijden. Levert per beeld één toegangseenheid in Annex B. Stuurt een camera SPS/PPS alleen in de SDP
// (sprop-parameter-sets), dan worden die vóór elk sleutelbeeld gezet: de decoder in de webview heeft ze nodig.

final class OkkieRtspSession {
    private static let connectTimeout: TimeInterval = 4
    private static let answerTimeout: TimeInterval = 5
    private static let stallTimeout: TimeInterval = 8
    private static let keepAlive: TimeInterval = 20
    private static let maxUnit = 4 * 1024 * 1024

    let host: String, port: UInt16, path: String
    private let q: DispatchQueue
    private let onUnit: (Data, UInt32, Bool) -> Void
    private let onEnd: (String) -> Void

    private var conn: NWConnection?
    private var buf: [UInt8] = []
    private var rd = 0
    private var cseq = 0
    private var waiting: (cseq: Int, method: String, done: ([String: String], String) -> Void)?
    private var paramSets: [[UInt8]] = []   // SPS/PPS uit de SDP
    private var playing = false
    private var session: String?
    private var ended = false
    private var answerTimer: DispatchWorkItem?
    private var stallTimer: DispatchWorkItem?
    private var connectTimer: DispatchWorkItem?
    private var aliveTimer: DispatchSourceTimer?
    // Beeld in opbouw
    private var parts: [UInt8] = []
    private var unitTime: UInt32?
    private var key = false
    private var hasSps = false
    private var hasIdr = false
    private var fu: [UInt8]?

    private var base: String { "rtsp://\(host):\(port)/\(path)" }

    init(host: String, port: UInt16, path: String, queue: DispatchQueue, onUnit: @escaping (Data, UInt32, Bool) -> Void, onEnd: @escaping (String) -> Void) {
        self.host = host; self.port = port; self.path = path; self.q = queue; self.onUnit = onUnit; self.onEnd = onEnd
    }

    func start() {
        guard let p = NWEndpoint.Port(rawValue: port) else { end("ongeldige poort"); return }
        let params = NWParameters.tcp
        if let tcp = params.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options { tcp.noDelay = true }
        let c = NWConnection(host: NWEndpoint.Host(host), port: p, using: params)
        conn = c
        c.stateUpdateHandler = { [weak self] state in
            guard let self = self else { return }
            switch state {
            case .ready:
                self.connectTimer?.cancel()
                self.receive()
                self.send("OPTIONS", "") { _, _ in
                    self.send("DESCRIBE", "Accept: application/sdp\r\n") { _, sdp in
                        self.paramSets = Self.spropSets(sdp)
                        self.send("SETUP", "Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n") { headers, _ in
                            self.session = headers["session"].map { String($0.split(separator: ";").first ?? "") }
                            let extra = (self.session?.isEmpty == false) ? "Session: \(self.session!)\r\nRange: npt=0.000-\r\n" : ""
                            self.send("PLAY", extra) { _, _ in
                                self.playing = true
                                self.resetStall()
                                self.startKeepAlive()
                            }
                        }
                    }
                }
            case .failed(let e): self.end("\(e)".contains("refused") ? "weigert" : "onbereikbaar")
            case .waiting: self.end("onbereikbaar")
            case .cancelled: self.end("verbinding gesloten")
            default: break
            }
        }
        let t = DispatchWorkItem { [weak self] in self?.end("geen antwoord") }
        connectTimer = t
        q.asyncAfter(deadline: .now() + Self.connectTimeout, execute: t)
        c.start(queue: q)
    }

    func stop() { q.async { self.end("gestopt") } }

    private func end(_ reason: String) {
        if ended { return }
        ended = true
        answerTimer?.cancel(); stallTimer?.cancel(); connectTimer?.cancel(); aliveTimer?.cancel()
        if let c = conn {
            if playing, let s = session, !s.isEmpty {
                cseq += 1
                c.send(content: "TEARDOWN \(base) RTSP/1.0\r\nCSeq: \(cseq)\r\nSession: \(s)\r\n\r\n".data(using: .utf8), completion: .contentProcessed { _ in c.cancel() })
            } else { c.cancel() }
        }
        conn = nil
        onEnd(reason)
    }

    /// sprop-parameter-sets=<base64 SPS>,<base64 PPS> uit de SDP van DESCRIBE.
    static func spropSets(_ sdp: String) -> [[UInt8]] {
        guard let r = sdp.range(of: "sprop-parameter-sets=") else { return [] }
        let value = sdp[r.upperBound...].prefix { $0 != ";" && $0 != "\r" && $0 != "\n" && $0 != " " }
        return value.split(separator: ",").compactMap { part -> [UInt8]? in
            var b64 = String(part)
            while b64.count % 4 != 0 { b64 += "=" }
            guard let d = Data(base64Encoded: b64), !d.isEmpty else { return nil }
            return [UInt8](d)
        }
    }

    private func send(_ method: String, _ extra: String, _ done: @escaping ([String: String], String) -> Void) {
        guard let c = conn, !ended else { return }
        cseq += 1
        waiting = (cseq: cseq, method: method, done: done)
        let text = "\(method) \(base) RTSP/1.0\r\nCSeq: \(cseq)\r\nUser-Agent: OKKIE-app\r\n\(extra)\r\n"
        c.send(content: text.data(using: .utf8), completion: .contentProcessed { _ in })
        answerTimer?.cancel()
        let t = DispatchWorkItem { [weak self] in self?.end("geen antwoord op \(method)") }
        answerTimer = t
        q.asyncAfter(deadline: .now() + Self.answerTimeout, execute: t)
    }

    private func startKeepAlive() {
        let t = DispatchSource.makeTimerSource(queue: q)
        t.schedule(deadline: .now() + Self.keepAlive, repeating: Self.keepAlive)
        t.setEventHandler { [weak self] in
            guard let self = self, let c = self.conn, !self.ended else { return }
            self.cseq += 1
            let s = (self.session?.isEmpty == false) ? "Session: \(self.session!)\r\n" : ""
            c.send(content: "GET_PARAMETER \(self.base) RTSP/1.0\r\nCSeq: \(self.cseq)\r\n\(s)\r\n".data(using: .utf8), completion: .contentProcessed { _ in })
        }
        t.resume()
        aliveTimer = t
    }

    private func resetStall() {
        stallTimer?.cancel()
        let t = DispatchWorkItem { [weak self] in self?.end("geen beeld") }
        stallTimer = t
        q.asyncAfter(deadline: .now() + Self.stallTimeout, execute: t)
    }

    private func receive() {
        conn?.receive(minimumIncompleteLength: 1, maximumLength: 256 * 1024) { [weak self] data, _, complete, error in
            guard let self = self, !self.ended else { return }
            if let d = data, !d.isEmpty { self.feed(d) }
            if complete || error != nil { self.end("verbinding gesloten") } else { self.receive() }
        }
    }

    private func feed(_ d: Data) {
        buf.append(contentsOf: d)
        while rd < buf.count && !ended {
            if buf[rd] == 0x24 {                                   // '$' kanaal lengte(2) RTP
                guard buf.count - rd >= 4 else { break }
                let len = Int(buf[rd + 2]) << 8 | Int(buf[rd + 3])
                guard buf.count - rd >= 4 + len else { break }
                let channel = buf[rd + 1]
                if channel == 0 && playing { resetStall(); rtp(rd + 4, rd + 4 + len) }
                rd += 4 + len
                continue
            }
            // RTSP-antwoord: kop tot \r\n\r\n, eventueel met inhoud (SDP).
            let limit = min(buf.count, rd + 8192)
            var headerEnd = -1
            var i = rd
            while i + 3 < limit {
                if buf[i] == 13 && buf[i + 1] == 10 && buf[i + 2] == 13 && buf[i + 3] == 10 { headerEnd = i; break }
                i += 1
            }
            if headerEnd < 0 {
                if buf.count - rd > 8192 { end("ongeldig antwoord") }
                break
            }
            let head = String(decoding: buf[rd..<headerEnd], as: UTF8.self)
            var bodyLen = 0
            for line in head.components(separatedBy: "\r\n") where line.lowercased().hasPrefix("content-length:") {
                bodyLen = Int(line.dropFirst("content-length:".count).trimmingCharacters(in: .whitespaces)) ?? 0
            }
            guard buf.count >= headerEnd + 4 + bodyLen else { break }
            let body = bodyLen > 0 ? String(decoding: buf[(headerEnd + 4)..<(headerEnd + 4 + bodyLen)], as: UTF8.self) : ""
            rd = headerEnd + 4 + bodyLen
            if head.hasPrefix("RTSP/1.0") { answer(head, body) }
        }
        // Gelezen deel weggooien (niet bij elk pakket: dat kost onnodig kopiëren).
        if rd > 0 && (rd >= buf.count || rd > 256 * 1024) { buf.removeFirst(rd); rd = 0 }
    }

    private func answer(_ head: String, _ body: String) {
        let lines = head.components(separatedBy: "\r\n")
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            if let idx = line.firstIndex(of: ":") {
                headers[line[..<idx].trimmingCharacters(in: .whitespaces).lowercased()] = line[line.index(after: idx)...].trimmingCharacters(in: .whitespaces)
            }
        }
        guard let w = waiting, Int(headers["cseq"] ?? "") == w.cseq else { return }   // antwoord op GET_PARAMETER
        answerTimer?.cancel()
        waiting = nil
        let words = (lines.first ?? "").split(separator: " ")
        let status = words.count > 1 ? String(words[1]) : "?"
        guard status == "200" else { end("\(w.method) geweigerd (\(status))"); return }
        w.done(headers, body)
    }

    private func rtp(_ from: Int, _ to: Int) {
        guard to - from >= 12, buf[from] >> 6 == 2 else { return }
        let cc = Int(buf[from] & 0x0f), ext = buf[from] & 0x10 != 0, pad = buf[from] & 0x20 != 0, marker = buf[from + 1] & 0x80 != 0
        let t0: UInt32 = UInt32(buf[from + 4]) << 24
        let t1: UInt32 = UInt32(buf[from + 5]) << 16
        let t2: UInt32 = UInt32(buf[from + 6]) << 8
        let time: UInt32 = t0 | t1 | t2 | UInt32(buf[from + 7])
        var o = from + 12 + cc * 4
        var e = to
        if ext {
            guard e >= o + 4 else { return }
            o += 4 + (Int(buf[o + 2]) << 8 | Int(buf[o + 3])) * 4
        }
        if pad { e -= Int(buf[e - 1]) }
        guard o < e else { return }
        if let t = unitTime, t != time { finishUnit() }
        unitTime = time
        let type = buf[o] & 0x1f
        if type >= 1 && type <= 23 {
            nal(o, e)
        } else if type == 24 {                                     // STAP-A: meerdere kleine NAL's
            var i = o + 1
            while i + 2 <= e {
                let n = Int(buf[i]) << 8 | Int(buf[i + 1]); i += 2
                if i + n > e { break }
                nal(i, i + n); i += n
            }
        } else if type == 28 && e - o > 2 {                        // FU-A: één NAL in stukken
            let begin = buf[o + 1] & 0x80 != 0, last = buf[o + 1] & 0x40 != 0
            if begin { fu = [(buf[o] & 0xe0) | (buf[o + 1] & 0x1f)]; fu!.append(contentsOf: buf[(o + 2)..<e]) }
            else if fu != nil { fu!.append(contentsOf: buf[(o + 2)..<e]) }
            if last, let whole = fu { appendNal(whole); fu = nil }
        }
        if marker { finishUnit() }
    }

    private func nal(_ from: Int, _ to: Int) { appendNal(Array(buf[from..<to])) }

    private func appendNal(_ data: [UInt8]) {
        guard let first = data.first else { return }
        let type = first & 0x1f
        if type == 5 || type == 7 { key = true }
        if type == 7 { hasSps = true }
        if type == 5 { hasIdr = true }
        if parts.count + data.count + 4 > Self.maxUnit { parts.removeAll(keepingCapacity: true); fu = nil; return }
        parts.append(contentsOf: [0, 0, 0, 1])
        parts.append(contentsOf: data)
    }

    private func finishUnit() {
        if !parts.isEmpty, let t = unitTime {
            if hasIdr && !hasSps && !paramSets.isEmpty {
                var unit: [UInt8] = []
                for ps in paramSets { unit.append(contentsOf: [0, 0, 0, 1]); unit.append(contentsOf: ps) }
                unit.append(contentsOf: parts)
                onUnit(Data(unit), t, true)
            } else {
                onUnit(Data(parts), t, key)
            }
        }
        parts.removeAll(keepingCapacity: true); key = false; hasSps = false; hasIdr = false; unitTime = nil
    }
}

// MARK: - Webserver op 127.0.0.1 (protocol van de camerabrug)
//   GET /brug/status?code=…            → { ok, versie, camera: { bereikbaar, ms, reden }, stromen }
//   GET /brug/stroom?s=main|sub&code=… → per beeld 12 bytes kop (lengte, duur ms, vlaggen; bit 0 = sleutelbeeld) + H.264

final class OkkieLoopbackServer {
    static let version = "app-0.1.0"
    private static let paths = ["main": "main_ch", "sub": "sub_ch"]
    private static let origins: Set<String> = ["capacitor://localhost"]
    private static let maxStreams = 2
    private static let maxBacklog = 2 * 1024 * 1024

    let camera: String
    let rtspPort: UInt16
    let code: String
    private(set) var port: UInt16 = 0
    var url: String { "http://127.0.0.1:\(port)" }
    var isReady: Bool { q.sync { listener?.state == .ready } }

    private let q = DispatchQueue(label: "nl.denckh.okkie.camera", qos: .userInitiated)
    private var listener: NWListener?
    private var streams: [ObjectIdentifier: StreamLink] = [:]
    private var order: [ObjectIdentifier] = []
    private var stopped = false

    private final class StreamLink {
        let conn: NWConnection
        var rtsp: OkkieRtspSession?
        var backlog = 0
        var started = false
        var lastTime: UInt32?
        init(conn: NWConnection) { self.conn = conn }
    }

    init(camera: String, rtspPort: UInt16) {
        self.camera = camera
        self.rtspPort = rtspPort
        let abc = Array("abcdefghjkmnpqrstuvwxyz23456789")
        self.code = String((0..<16).map { _ in abc.randomElement()! })
    }

    func start(_ done: @escaping (Error?) -> Void) {
        q.async { self.listen(port: 0, done: done) }
    }

    private func listen(port: UInt16, done: ((Error?) -> Void)?) {
        do {
            let params = NWParameters.tcp
            params.allowLocalEndpointReuse = true
            params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: port == 0 ? .any : NWEndpoint.Port(rawValue: port)!)
            let l = try NWListener(using: params)
            var reported = false
            l.stateUpdateHandler = { [weak self] state in
                guard let self = self else { return }
                switch state {
                case .ready:
                    self.port = l.port?.rawValue ?? self.port
                    if !reported { reported = true; DispatchQueue.main.async { done?(nil) } }
                case .failed(let e), .waiting(let e):           // .waiting: poort bezet of netwerk (nog) niet klaar
                    l.cancel()
                    if self.listener === l { self.listener = nil }
                    if !reported { reported = true; DispatchQueue.main.async { done?(e) } }
                case .cancelled:
                    if !reported { reported = true; DispatchQueue.main.async { done?(NWError.posix(.ECANCELED)) } }
                default: break
                }
            }
            l.newConnectionHandler = { [weak self] c in self?.accept(c) }
            l.start(queue: q)
            listener = l
        } catch {
            DispatchQueue.main.async { done?(error) }
        }
    }

    /// Luistert de server (nog)? Zo niet, opnieuw op dezelfde poort; lukt dat niet, op een nieuwe poort.
    func ensureListening(_ done: @escaping (Bool) -> Void) {
        q.async {
            if self.listener?.state == .ready { DispatchQueue.main.async { done(true) }; return }
            self.stopped = false
            self.listener?.cancel()
            self.listener = nil
            self.listen(port: self.port) { error in
                guard error != nil else { done(true); return }
                self.q.async { self.listen(port: 0) { e in done(e == nil) } }
            }
        }
    }

    /// Naar de achtergrond: alle camerastromen dicht (accu) en de webserver uit. iOS schort de app toch op.
    func suspend() {
        q.async {
            self.closeStreams()
            self.listener?.cancel()
            self.listener = nil
        }
    }

    /// Terug op de voorgrond: webserver weer op dezelfde poort; de webview verbindt zelf opnieuw.
    func resume() {
        q.async {
            guard !self.stopped, self.listener == nil, self.port != 0 else { return }
            self.listen(port: self.port, done: nil)
        }
    }

    func stop() {
        q.async {
            self.stopped = true
            self.closeStreams()
            self.listener?.cancel()
            self.listener = nil
        }
    }

    private func closeStreams() {
        for (_, s) in streams { s.rtsp?.stop(); s.conn.cancel() }
        streams.removeAll(); order.removeAll()
    }

    private func accept(_ c: NWConnection) {
        c.start(queue: q)
        readRequest(c, buffer: Data())
    }

    private func readRequest(_ c: NWConnection, buffer: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, complete, error in
            guard let self = self else { return }
            var b = buffer
            if let d = data { b.append(d) }
            if let range = b.range(of: Data("\r\n\r\n".utf8)) {
                self.handle(c, head: String(decoding: b[..<range.lowerBound], as: UTF8.self))
            } else if complete || error != nil || b.count > 8192 {
                c.cancel()
            } else {
                self.readRequest(c, buffer: b)
            }
        }
    }

    private func handle(_ c: NWConnection, head: String) {
        let lines = head.components(separatedBy: "\r\n")
        let req = lines.first?.split(separator: " ") ?? []
        guard req.count >= 2 else { c.cancel(); return }
        let method = String(req[0]), target = String(req[1])
        var origin: String?
        for line in lines.dropFirst() where line.lowercased().hasPrefix("origin:") {
            origin = line.dropFirst("origin:".count).trimmingCharacters(in: .whitespaces)
        }
        let comps = URLComponents(string: "http://127.0.0.1" + target)
        let query = Dictionary((comps?.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
        var cors = ""
        if let o = origin, Self.origins.contains(o) {
            cors = "Access-Control-Allow-Origin: \(o)\r\nVary: Origin\r\nAccess-Control-Allow-Headers: X-Okkie-Code\r\nAccess-Control-Allow-Methods: GET, OPTIONS\r\n"
        }
        if method == "OPTIONS" { respond(c, "204 No Content", cors, nil); return }
        guard method == "GET" else { respond(c, "405 Method Not Allowed", cors, nil); return }
        let path = comps?.path ?? ""
        guard path.hasPrefix("/brug/") else { respond(c, "404 Not Found", cors, nil); return }
        guard query["code"] == code else {
            respond(c, "401 Unauthorized", cors, json(["ok": false, "reden": "Verkeerde of ontbrekende toegangscode."]))
            return
        }
        if path == "/brug/status" {
            OkkieNet.probe(host: camera, port: rtspPort, timeout: 4, queue: q) { [weak self] r in
                guard let self = self else { return }
                var cam: [String: Any] = ["bereikbaar": r.ok, "ms": r.ms]
                if let reason = r.reason { cam["reden"] = reason } else { cam["reden"] = NSNull() }
                self.respond(c, "200 OK", cors, self.json(["ok": true, "versie": Self.version, "camera": cam, "stromen": self.streams.count]))
            }
            return
        }
        if path == "/brug/stroom" { stream(c, cors: cors, which: query["s"] ?? "main"); return }
        respond(c, "404 Not Found", cors, json(["ok": false]))
    }

    private func json(_ obj: [String: Any]) -> Data {
        (try? JSONSerialization.data(withJSONObject: obj)) ?? Data("{}".utf8)
    }

    private func respond(_ c: NWConnection, _ status: String, _ cors: String, _ body: Data?) {
        var head = "HTTP/1.1 \(status)\r\n\(cors)Cache-Control: no-store\r\nConnection: close\r\n"
        if let b = body { head += "Content-Type: application/json\r\nContent-Length: \(b.count)\r\n" } else { head += "Content-Length: 0\r\n" }
        var out = Data((head + "\r\n").utf8)
        if let b = body { out.append(b) }
        c.send(content: out, isComplete: true, completion: .contentProcessed { _ in c.cancel() })
    }

    private func stream(_ c: NWConnection, cors: String, which: String) {
        if streams.count >= Self.maxStreams, let oldest = order.first, let s = streams[oldest] {
            s.rtsp?.stop(); s.conn.cancel(); streams[oldest] = nil; order.removeFirst()
        }
        let link = StreamLink(conn: c)
        let id = ObjectIdentifier(link)
        streams[id] = link; order.append(id)
        let head = "HTTP/1.1 200 OK\r\n\(cors)Content-Type: application/octet-stream\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n"
        c.send(content: Data(head.utf8), completion: .contentProcessed { _ in })
        let close: () -> Void = { [weak self] in
            guard let self = self, self.streams[id] != nil else { return }
            link.rtsp?.stop(); c.cancel()
            self.streams[id] = nil; self.order.removeAll { $0 == id }
        }
        // De webview sluit de verbinding (stoppen, herladen): camerastroom ook dicht.
        c.stateUpdateHandler = { state in
            switch state { case .failed, .cancelled: close(); default: break }
        }
        c.receive(minimumIncompleteLength: 1, maximumLength: 1024) { _, _, complete, error in if complete || error != nil { close() } }
        let rtsp = OkkieRtspSession(host: camera, port: rtspPort, path: Self.paths[which] ?? "main_ch", queue: q, onUnit: { [weak link] data, time, isKey in
            guard let link = link else { return }
            if !link.started && !isKey { return }                  // pas beginnen bij een sleutelbeeld (met SPS/PPS)
            if link.backlog > Self.maxBacklog { link.started = false; return }   // webview loopt achter: overslaan
            link.started = true
            var dur: UInt32 = 0
            if let prev = link.lastTime { dur = (time &- prev) / 90; if dur > 2000 { dur = 0 } }
            link.lastTime = time
            var hdr = [UInt8](repeating: 0, count: 12)
            let len = UInt32(data.count)
            hdr[0] = UInt8(len >> 24); hdr[1] = UInt8(len >> 16 & 0xff); hdr[2] = UInt8(len >> 8 & 0xff); hdr[3] = UInt8(len & 0xff)
            hdr[4] = UInt8(dur >> 24); hdr[5] = UInt8(dur >> 16 & 0xff); hdr[6] = UInt8(dur >> 8 & 0xff); hdr[7] = UInt8(dur & 0xff)
            hdr[11] = isKey ? 1 : 0
            var out = Data(hdr); out.append(data)
            let size = out.count
            link.backlog += size
            link.conn.send(content: out, completion: .contentProcessed { _ in link.backlog -= size })
        }, onEnd: { _ in close() })
        link.rtsp = rtsp
        rtsp.start()
    }
}

#if DEBUG
// MARK: - Zelftest in de simulator (alleen Debug, alleen met startargument)
//   -OKKIECameraSelftest 127.0.0.1:8554 [-OKKIECameraSelftestSec 80]
// Start na het laden van de app js/autoscore/selftest.js: echte plugin, echte RTSP-verbinding met de nep-camera
// (tools/camerabrug/nepcamera.cjs), echte herkenning. Uitslag als consoleregel "OKKIE-CAMERA-SELFTEST {json}"
// (tools/ios/camera-selftest.sh). Nooit in Release: tools/ios/check-release.sh controleert dat.
enum CameraSelftest {
    static func install(into configuration: WKWebViewConfiguration) {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-OKKIECameraSelftest"), i + 1 < args.count else { return }
        let target = args[i + 1].split(separator: ":")
        guard target.count == 2, let port = Int(target[1]) else { return }
        var seconds = 80
        if let j = args.firstIndex(of: "-OKKIECameraSelftestSec"), j + 1 < args.count, let s = Int(args[j + 1]) { seconds = s }
        let cfg = "{host:'\(target[0].filter { $0.isNumber || $0 == "." })',port:\(port),seconds:\(seconds)}"
        let source = """
        (function () {
          if (window.top !== window || !/^\\/(index\\.html)?$/.test(location.pathname)) return;
          window.__okkieCameraSelftest = \(cfg);
          var go = function () {
            import(new URL('js/autoscore/selftest.js', location.href).href).then(function (m) { return m.run(window.__okkieCameraSelftest); })
              .catch(function (e) { console.log('OKKIE-CAMERA-SELFTEST ' + JSON.stringify({ ok: false, fout: String(e && e.message || e) })); });
          };
          if (document.readyState === 'complete') go(); else addEventListener('load', go);
        })();
        """
        configuration.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    }
}
#endif
