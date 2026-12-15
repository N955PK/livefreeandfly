import CloudKit
import Capacitor

/// Web links to single dives. A dive the person chooses to share is saved as one record in Slate's public CloudKit
/// database, which the page at livefreeandfly.org/slate/dive/ reads. Only the record's creator can change or remove
/// it; anyone with the link can read it. The web app decides what goes in it: this side only moves the text.
@objc(SlatePublishPlugin)
public class SlatePublishPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SlatePublishPlugin"
    public let jsName = "SlatePublish"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "publish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    private static let recordType = "Dive"
    private lazy var db = CKContainer(identifier: "iCloud.org.livefreeandfly.slate").publicCloudDatabase

    /// Saves, or replaces, the record named `id` with `data`.
    @objc func publish(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty, let data = call.getString("data") else {
            call.reject("Nothing to publish.")
            return
        }
        let record = CKRecord(recordType: Self.recordType, recordID: CKRecord.ID(recordName: id))
        record["data"] = data as NSString
        record["v"] = NSNumber(value: 1)
        let op = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
        op.savePolicy = .allKeys   // replaces the earlier copy without fetching it first
        op.qualityOfService = .userInitiated
        op.modifyRecordsResultBlock = { result in
            switch result {
            case .success: call.resolve(["id": id])
            case .failure(let e): call.reject(Self.message(e))
            }
        }
        db.add(op)
    }

    /// Removes the record named `id`. A record that is already gone counts as removed.
    @objc func remove(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty else {
            call.reject("Nothing to remove.")
            return
        }
        let op = CKModifyRecordsOperation(recordsToSave: nil, recordIDsToDelete: [CKRecord.ID(recordName: id)])
        op.qualityOfService = .userInitiated
        op.modifyRecordsResultBlock = { result in
            switch result {
            case .success: call.resolve()
            case .failure(let e):
                if let ck = e as? CKError, ck.code == .unknownItem { call.resolve(); return }
                if let ck = e as? CKError, ck.code == .partialFailure,
                   let each = ck.partialErrorsByItemID?.values,
                   each.allSatisfy({ ($0 as? CKError)?.code == .unknownItem }) { call.resolve(); return }
                call.reject(Self.message(e))
            }
        }
        db.add(op)
    }

    private static func message(_ e: Error) -> String {
        guard let ck = e as? CKError else { return e.localizedDescription }
        switch ck.code {
        case .notAuthenticated: return "Sign in to iCloud in Settings to make a link."
        case .networkUnavailable, .networkFailure: return "No internet connection."
        case .quotaExceeded: return "Slate's web space is full right now. Try again later."
        case .serviceUnavailable, .requestRateLimited, .zoneBusy: return "iCloud is busy. Try again in a moment."
        case .permissionFailure: return "This link was made from another iCloud account."
        default: return ck.localizedDescription
        }
    }
}
