import Foundation
import UIKit
import CoreBluetooth
import Capacitor

/// Bluetooth LE link to a dive computer. This only moves bytes and knows nothing about any brand: the protocols are in the
/// web app (teric.js for Shearwater, dc/*.js for the rest). The web app scans, connects, is told which services and
/// characteristics the computer offers, and says which of them to use. Packets from the computer go to the web app as
/// "data" events, base64 encoded, with the characteristic they came from; packets for the computer arrive through write().
@objc(SlateBLEPlugin)
public class SlateBLEPlugin: CAPPlugin, CAPBridgedPlugin, CBCentralManagerDelegate, CBPeripheralDelegate {
    public let identifier = "SlateBLEPlugin"
    public let jsName = "SlateBLE"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise)
    ]

    private let shearwater = "fe25c237-0ece-443c-b0aa-e02033e7029d"
    private var central: CBCentralManager?
    private var found: [UUID: CBPeripheral] = [:]
    private var peripheral: CBPeripheral?
    private var chars: [String: CBCharacteristic] = [:]      // every characteristic of the connected computer, by full UUID
    private var writeChar: CBCharacteristic?
    private var scanCall: CAPPluginCall?
    private var connectCall: CAPPluginCall?
    private var openCall: CAPPluginCall?
    private var opening: Set<String> = []
    private var pendingServices = 0
    private var readCalls: [String: [CAPPluginCall]] = [:]
    private var queued: [(data: Data, ch: CBCharacteristic, quick: Bool, call: CAPPluginCall)] = []
    private var awaiting: [CAPPluginCall] = []
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

    /// While a computer is connected the screen stays on. A switch to another app leaves the time iOS gives a background
    /// task, about half a minute, before the download stops; the dives read by then are kept.
    private func stayAwake(_ on: Bool) {
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            if on && self.backgroundTask == .invalid {
                self.backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Dive download") { [weak self] in self?.endBackground() }
            } else if !on {
                self.endBackground()
            }
        }
    }

    private func endBackground() {
        if backgroundTask != .invalid {
            UIApplication.shared.endBackgroundTask(backgroundTask)
            backgroundTask = .invalid
        }
    }

    /// A UUID the way the web app writes it: all 128 bits, lower case.
    private func full(_ id: CBUUID) -> String {
        let s = id.uuidString.lowercased()
        if s.count == 4 { return "0000" + s + "-0000-1000-8000-00805f9b34fb" }
        if s.count == 8 { return s + "-0000-1000-8000-00805f9b34fb" }
        return s
    }

    // MARK: scanning

    @objc func scan(_ call: CAPPluginCall) {
        found = [:]
        scanCall = call
        if central == nil {
            central = CBCentralManager(delegate: self, queue: nil)   // asks for permission the first time
        } else {
            beginScan()
        }
    }

    @objc func stopScan(_ call: CAPPluginCall) {
        central?.stopScan()
        call.resolve()
    }

    private func beginScan() {
        guard let c = central, let call = scanCall else { return }
        scanCall = nil
        switch c.state {
        case .poweredOn:
            c.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
            call.resolve()
        case .unauthorized:
            call.reject("Bluetooth is off for Slate. Turn it on in Settings, under Slate.")
        case .poweredOff:
            call.reject("Bluetooth is turned off. Turn it on and try again.")
        case .unsupported:
            call.reject("This device does not support Bluetooth.")
        default:
            scanCall = call   // still starting up; centralManagerDidUpdateState tries again
        }
    }

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        beginScan()
    }

    public func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        found[peripheral.identifier] = peripheral
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? ""
        let services = ((advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID]) ?? []).map { full($0) }
        notifyListeners("device", data: [
            "id": peripheral.identifier.uuidString,
            "name": name,
            "rssi": RSSI.intValue,
            "services": services,
            "shearwater": services.contains(shearwater)
        ])
    }

    // MARK: connecting

    /// Connects and reads what the computer offers. Resolves with every service and its characteristics; nothing is listened to
    /// until open() says which to use.
    @objc func connect(_ call: CAPPluginCall) {
        guard let c = central, let id = call.getString("id"), let uuid = UUID(uuidString: id), let p = found[uuid] else {
            call.reject("That device is no longer in range. Scan again.")
            return
        }
        c.stopScan()
        connectCall = call
        peripheral = p
        chars = [:]
        writeChar = nil
        p.delegate = self
        c.connect(p, options: nil)
    }

    private func failConnect(_ message: String) {
        connectCall?.reject(message)
        connectCall = nil
        openCall?.reject(message)
        openCall = nil
        if let p = peripheral { central?.cancelPeripheralConnection(p) }
        stayAwake(false)
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        stayAwake(true)
        peripheral.discoverServices(nil)
    }

    public func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        failConnect("Could not connect" + (error.map { ": " + $0.localizedDescription } ?? "."))
    }

    public func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        let wasConnecting = connectCall != nil
        let gone = "The dive computer disconnected."
        connectCall?.reject(gone)
        connectCall = nil
        openCall?.reject(gone)
        openCall = nil
        for c in awaiting { c.reject(gone) }
        for q in queued { q.call.reject(gone) }
        for list in readCalls.values { for c in list { c.reject(gone) } }
        awaiting = []
        queued = []
        readCalls = [:]
        chars = [:]
        writeChar = nil
        self.peripheral = nil
        stayAwake(false)
        if !wasConnecting { notifyListeners("disconnected", data: [:]) }
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        if let error = error { failConnect("Could not read the dive computer: " + error.localizedDescription); return }
        let services = peripheral.services ?? []
        if services.isEmpty { failConnect("The dive computer offers nothing to connect to."); return }
        pendingServices = services.count
        for s in services { peripheral.discoverCharacteristics(nil, for: s) }
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        for ch in service.characteristics ?? [] { chars[full(ch.uuid)] = ch }
        pendingServices -= 1
        guard pendingServices <= 0, let call = connectCall else { return }
        connectCall = nil
        let list: [[String: Any]] = (peripheral.services ?? []).map { s in
            let cs: [[String: Any]] = (s.characteristics ?? []).map { ch in
                var props: [String] = []
                if ch.properties.contains(.read) { props.append("read") }
                if ch.properties.contains(.write) { props.append("write") }
                if ch.properties.contains(.writeWithoutResponse) { props.append("writeNoResponse") }
                if ch.properties.contains(.notify) { props.append("notify") }
                if ch.properties.contains(.indicate) { props.append("indicate") }
                return ["uuid": full(ch.uuid), "props": props]
            }
            return ["uuid": full(s.uuid), "chars": cs]
        }
        call.resolve(["name": peripheral.name ?? "", "id": peripheral.identifier.uuidString, "services": list])
    }

    /// Chooses the channel: the characteristic to write to, and the ones to listen to. With only a service given, the first
    /// writable characteristic in it and the first that notifies are used.
    @objc func open(_ call: CAPPluginCall) {
        guard let p = peripheral else { call.reject("Not connected."); return }
        var write = call.getString("write")?.lowercased()
        var notify = (call.getArray("notify") as? [String])?.map { $0.lowercased() }
        if let wanted = call.getString("service")?.lowercased(), write == nil || notify == nil {
            guard let s = (p.services ?? []).first(where: { full($0.uuid) == wanted }) else {
                call.reject("The dive computer does not offer the expected service.")
                return
            }
            for ch in s.characteristics ?? [] {
                if notify == nil, ch.properties.contains(.notify) || ch.properties.contains(.indicate) { notify = [full(ch.uuid)] }
                if write == nil, ch.properties.contains(.write) || ch.properties.contains(.writeWithoutResponse) { write = full(ch.uuid) }
            }
        }
        guard let w = write, let wc = chars[w], let ns = notify, !ns.isEmpty, ns.allSatisfy({ chars[$0] != nil }) else {
            call.reject("The dive computer does not offer the expected channel.")
            return
        }
        writeChar = wc
        openCall = call
        opening = Set(ns)
        for n in ns { if let ch = chars[n] { p.setNotifyValue(true, for: ch) } }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        if let error = error { failConnect("Could not listen to the dive computer: " + error.localizedDescription); return }
        opening.remove(full(characteristic.uuid))
        guard opening.isEmpty, let call = openCall, let w = writeChar else { return }
        openCall = nil
        call.resolve([
            "write": full(w.uuid),
            "mtu": peripheral.maximumWriteValueLength(for: w.properties.contains(.writeWithoutResponse) ? .withoutResponse : .withResponse)
        ])
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        let id = full(characteristic.uuid)
        if let waiting = readCalls[id], !waiting.isEmpty {   // an answer to read()
            readCalls[id] = Array(waiting.dropFirst())
            if let error = error { waiting[0].reject(error.localizedDescription) } else {
                waiting[0].resolve(["data": (characteristic.value ?? Data()).base64EncodedString()])
            }
            return
        }
        guard error == nil, let value = characteristic.value else { return }
        notifyListeners("data", data: ["data": value.base64EncodedString(), "char": id])
    }

    // MARK: reading and writing

    /// Reads a characteristic's value once.
    @objc func read(_ call: CAPPluginCall) {
        guard let p = peripheral, let id = call.getString("char")?.lowercased(), let ch = chars[id] else { call.reject("Not connected."); return }
        readCalls[id, default: []].append(call)
        p.readValue(for: ch)
    }

    /// Sends one packet: to the characteristic chosen in open(), or to the one named in "char". "response" asks for a
    /// confirmed write where the characteristic offers both kinds.
    @objc func write(_ call: CAPPluginCall) {
        guard peripheral != nil else { call.reject("Not connected."); return }
        guard let text = call.getString("data"), let data = Data(base64Encoded: text) else { call.reject("Nothing to send."); return }
        let named = call.getString("char").flatMap { chars[$0.lowercased()] }
        guard let ch = named ?? writeChar else { call.reject("Not connected."); return }
        let canQuick = ch.properties.contains(.writeWithoutResponse), canSure = ch.properties.contains(.write)
        let quick = canQuick && !((call.getBool("response") ?? false) && canSure)
        queued.append((data, ch, quick, call))
        pump()
    }

    private func pump() {
        guard let p = peripheral else { return }
        while let next = queued.first {
            if next.quick {
                if !awaiting.isEmpty { return }                // keep the order with confirmed writes
                if !p.canSendWriteWithoutResponse { return }   // peripheralIsReady(toSendWriteWithoutResponse:) picks this up again
                p.writeValue(next.data, for: next.ch, type: .withoutResponse)
                queued.removeFirst()
                next.call.resolve()
            } else {
                if !awaiting.isEmpty { return }
                p.writeValue(next.data, for: next.ch, type: .withResponse)
                queued.removeFirst()
                awaiting.append(next.call)
            }
        }
    }

    public func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
        pump()
    }

    public func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard !awaiting.isEmpty else { return }
        let call = awaiting.removeFirst()
        if let error = error { call.reject(error.localizedDescription) } else { call.resolve() }
        pump()
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        if let p = peripheral { central?.cancelPeripheralConnection(p) }
        call.resolve()
    }
}
