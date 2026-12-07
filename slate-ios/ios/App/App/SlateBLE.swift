import Foundation
import CoreBluetooth
import Capacitor

/// Bluetooth LE link to a Shearwater dive computer. This only moves bytes; the Shearwater protocol itself is in the web app
/// (teric.js). Packets from the watch go to the web app as "data" events, base64 encoded; packets for the watch arrive through write().
@objc(SlateBLEPlugin)
public class SlateBLEPlugin: CAPPlugin, CAPBridgedPlugin, CBCentralManagerDelegate, CBPeripheralDelegate {
    public let identifier = "SlateBLEPlugin"
    public let jsName = "SlateBLE"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise)
    ]

    private let serviceID = CBUUID(string: "fe25c237-0ece-443c-b0aa-e02033e7029d")
    private var central: CBCentralManager?
    private var found: [UUID: CBPeripheral] = [:]
    private var peripheral: CBPeripheral?
    private var writeChar: CBCharacteristic?
    private var notifyChar: CBCharacteristic?
    private var scanCall: CAPPluginCall?
    private var connectCall: CAPPluginCall?
    private var queued: [(data: Data, call: CAPPluginCall)] = []
    private var awaiting: [CAPPluginCall] = []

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
        let services = (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID]) ?? []
        notifyListeners("device", data: [
            "id": peripheral.identifier.uuidString,
            "name": name,
            "rssi": RSSI.intValue,
            "shearwater": services.contains(serviceID)
        ])
    }

    // MARK: connecting

    @objc func connect(_ call: CAPPluginCall) {
        guard let c = central, let id = call.getString("id"), let uuid = UUID(uuidString: id), let p = found[uuid] else {
            call.reject("That device is no longer in range. Scan again.")
            return
        }
        c.stopScan()
        connectCall = call
        peripheral = p
        p.delegate = self
        c.connect(p, options: nil)
    }

    private func failConnect(_ message: String) {
        connectCall?.reject(message)
        connectCall = nil
        if let p = peripheral { central?.cancelPeripheralConnection(p) }
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices(nil)
    }

    public func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        failConnect("Could not connect" + (error.map { ": " + $0.localizedDescription } ?? "."))
    }

    public func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        let wasConnecting = connectCall != nil
        connectCall?.reject("The dive computer disconnected.")
        connectCall = nil
        for c in awaiting { c.reject("The dive computer disconnected.") }
        for q in queued { q.call.reject("The dive computer disconnected.") }
        awaiting = []
        queued = []
        writeChar = nil
        notifyChar = nil
        self.peripheral = nil
        if !wasConnecting { notifyListeners("disconnected", data: [:]) }
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        if let error = error { failConnect("Could not read the dive computer: " + error.localizedDescription); return }
        let services = peripheral.services ?? []
        guard let s = services.first(where: { $0.uuid == serviceID }) else {
            failConnect("That is not a Shearwater dive computer. Services seen: " + services.map { $0.uuid.uuidString }.joined(separator: ", "))
            return
        }
        peripheral.discoverCharacteristics(nil, for: s)
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        if let error = error { failConnect("Could not read the dive computer: " + error.localizedDescription); return }
        for ch in service.characteristics ?? [] {
            if notifyChar == nil, ch.properties.contains(.notify) || ch.properties.contains(.indicate) { notifyChar = ch }
            if writeChar == nil, ch.properties.contains(.write) || ch.properties.contains(.writeWithoutResponse) { writeChar = ch }
        }
        guard let n = notifyChar, writeChar != nil else {
            failConnect("The dive computer does not offer the expected channel.")
            return
        }
        peripheral.setNotifyValue(true, for: n)
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        if let error = error { failConnect("Could not listen to the dive computer: " + error.localizedDescription); return }
        guard characteristic.isNotifying, let call = connectCall else { return }
        connectCall = nil
        call.resolve(["name": peripheral.name ?? "", "id": peripheral.identifier.uuidString])
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, let value = characteristic.value else { return }
        notifyListeners("data", data: ["data": value.base64EncodedString()])
    }

    // MARK: writing

    @objc func write(_ call: CAPPluginCall) {
        guard peripheral != nil, writeChar != nil else { call.reject("Not connected."); return }
        guard let text = call.getString("data"), let data = Data(base64Encoded: text) else { call.reject("Nothing to send."); return }
        queued.append((data, call))
        pump()
    }

    private func pump() {
        guard let p = peripheral, let ch = writeChar else { return }
        let quick = ch.properties.contains(.writeWithoutResponse)
        while let next = queued.first {
            if quick {
                if !p.canSendWriteWithoutResponse { return }   // peripheralIsReady(toSendWriteWithoutResponse:) picks this up again
                p.writeValue(next.data, for: ch, type: .withoutResponse)
                queued.removeFirst()
                next.call.resolve()
            } else {
                if !awaiting.isEmpty { return }
                p.writeValue(next.data, for: ch, type: .withResponse)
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
