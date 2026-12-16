import CloudKit
import Capacitor

/// Slate's public CloudKit database: web links to single dives, the diver profiles buddies find each other by, and the
/// links between buddies. Anyone can read a record; only the iCloud account that made one can change or remove it.
/// The person's iCloud account is their Slate account: there is no sign-up and no password. The web app decides what
/// goes in each record; this side only moves fields, and says which account made each record it reads.
@objc(SlatePublishPlugin)
public class SlatePublishPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SlatePublishPlugin"
    public let jsName = "SlatePublish"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "me", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateDiveCount", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lookup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "query", returnType: CAPPluginReturnPromise),
        // the first version's names, kept so an older web app still works
        CAPPluginMethod(name: "publish", returnType: CAPPluginReturnPromise)
    ]

    private lazy var container = CKContainer(identifier: "iCloud.org.livefreeandfly.slate")
    private var db: CKDatabase { container.publicCloudDatabase }
    /// This iCloud account's id in Slate's container, once known. CloudKit names the account that made a record by a
    /// placeholder when it is the person's own, so reads swap that for this.
    private var myId: String?

    private func withMe(_ call: CAPPluginCall, _ next: @escaping (String) -> Void) {
        if let id = myId { next(id); return }
        container.fetchUserRecordID { rid, err in
            if let rid = rid { self.myId = rid.recordName; next(rid.recordName) }
            else { call.reject(Self.message(err ?? CKError(.notAuthenticated)), "account") }
        }
    }

    /// The iCloud account's id: the same on every device signed in to it, and only within Slate.
    @objc func me(_ call: CAPPluginCall) {
        withMe(call) { id in call.resolve(["user": id]) }
    }

    /// Saves the record `name` of `type` with `fields`. With `create`, only if no record has that name yet: a name in
    /// use rejects with the code "taken". Otherwise it replaces the earlier copy, which must be this account's own.
    @objc func save(_ call: CAPPluginCall) {
        guard let type = call.getString("type"), let name = call.getString("name"), !name.isEmpty else {
            call.reject("Nothing to save.")
            return
        }
        let record = CKRecord(recordType: type, recordID: CKRecord.ID(recordName: name))
        for (k, v) in call.getObject("fields") ?? [:] { record[k] = Self.value(v) }
        let create = call.getBool("create") ?? false
        let op = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
        op.savePolicy = create ? .ifServerRecordUnchanged : .allKeys
        op.qualityOfService = .userInitiated
        op.modifyRecordsResultBlock = { result in
            switch result {
            case .success: call.resolve(["name": name])
            case .failure(let e):
                if create, Self.codes(e).contains(.serverRecordChanged) { call.reject("That name is taken.", "taken"); return }
                call.reject(Self.message(e))
            }
        }
        db.add(op)
    }

    /// Update only an existing profile. Saving the fetched revision protects concurrent edits and deletion.
    @objc func updateDiveCount(_ call: CAPPluginCall) {
        guard let username = call.getString("username"), let user = call.getString("user"),
              let count = call.getInt("count"), count >= 0 else {
            call.reject("Invalid dive count")
            return
        }
        db.fetch(withRecordID: CKRecord.ID(recordName: "u." + username)) { record, error in
            if let error = error { call.reject(Self.message(error)); return }
            guard let record = record, record.recordType == "Diver",
                  record["user"] as? String == user, record["username"] as? String == username else {
                call.reject("Profile unavailable")
                return
            }
            if (record["diveCount"] as? NSNumber)?.intValue == count { call.resolve(); return }
            record["diveCount"] = NSNumber(value: count)
            self.db.save(record) { _, error in
                if let error = error { call.reject(Self.message(error)) }
                else { call.resolve() }
            }
        }
    }

    /// Removes the records in `names` (or the one in `id`). A record already gone counts as removed.
    @objc func remove(_ call: CAPPluginCall) {
        var names = (call.getArray("names") as? [String]) ?? []
        if let id = call.getString("id") { names.append(id) }
        names = names.filter { !$0.isEmpty }
        if names.isEmpty { call.resolve(); return }
        let op = CKModifyRecordsOperation(recordsToSave: nil, recordIDsToDelete: names.map { CKRecord.ID(recordName: $0) })
        op.qualityOfService = .userInitiated
        op.modifyRecordsResultBlock = { result in
            switch result {
            case .success: call.resolve()
            case .failure(let e):
                if Self.codes(e).allSatisfy({ $0 == .unknownItem }) { call.resolve(); return }
                call.reject(Self.message(e))
            }
        }
        db.add(op)
    }

    /// The records in `names` that exist, each with its fields and the account that made it.
    @objc func lookup(_ call: CAPPluginCall) {
        let names = ((call.getArray("names") as? [String]) ?? []).filter { !$0.isEmpty }
        if names.isEmpty { call.resolve(["records": []]); return }
        withMe(call) { me in
            var found: [[String: Any]] = []
            let op = CKFetchRecordsOperation(recordIDs: names.map { CKRecord.ID(recordName: $0) })
            op.qualityOfService = .userInitiated
            op.perRecordResultBlock = { _, result in
                if case .success(let r) = result { found.append(Self.json(r, me)) }
            }
            op.fetchRecordsResultBlock = { result in
                switch result {
                case .success: call.resolve(["records": found])
                case .failure(let e):
                    if Self.codes(e).allSatisfy({ $0 == .unknownItem }) { call.resolve(["records": found]); return }
                    call.reject(Self.message(e))
                }
            }
            self.db.add(op)
        }
    }

    /// Records of `type` matching every one of `filters`, each {f: field, op: "==" | "!=" | ">=" | "<=" | "<" | ">" |
    /// "in" | "begins" | "contains" | "text", v: value}, at most `limit` of them (100 at most), sorted by `sort` when given.
    @objc func query(_ call: CAPPluginCall) {
        guard let type = call.getString("type") else { call.reject("Nothing to look for."); return }
        var parts: [String] = []
        var args: [Any] = []
        for case let f as [String: Any] in (call.getArray("filters") ?? []) {
            guard let field = f["f"] as? String, let op = f["op"] as? String, let v = f["v"] else { continue }
            switch op {
            case "==", "!=", ">=", "<=", "<", ">": parts.append("%K \(op) %@")
            case "in": parts.append("%K IN %@")
            case "text":
                // CloudKit token search uses the Searchable index, independent of name capitalization.
                parts.append("self CONTAINS %@")
                args.append(v)
                continue
            case "begins": parts.append("%K BEGINSWITH %@")
            case "contains": parts.append("ANY %K = %@")
            default: continue
            }
            args.append(field)
            args.append(Self.value(v) ?? NSNull())
        }
        let predicate = parts.isEmpty ? NSPredicate(value: true) : NSPredicate(format: parts.joined(separator: " AND "), argumentArray: args)
        let q = CKQuery(recordType: type, predicate: predicate)
        if let s = call.getString("sort") { q.sortDescriptors = [NSSortDescriptor(key: s, ascending: !(call.getBool("descending") ?? false))] }
        withMe(call) { me in
            var found: [[String: Any]] = []
            let op = CKQueryOperation(query: q)
            op.resultsLimit = min(max(call.getInt("limit") ?? 50, 1), 100)
            op.qualityOfService = .userInitiated
            op.recordMatchedBlock = { _, result in
                if case .success(let r) = result { found.append(Self.json(r, me)) }
            }
            op.queryResultBlock = { result in
                switch result {
                case .success: call.resolve(["records": found])
                case .failure(let e): call.reject(Self.message(e))
                }
            }
            self.db.add(op)
        }
    }

    /// The first version's publish: one dive's text under `id`.
    @objc func publish(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let data = call.getString("data") else { call.reject("Nothing to publish."); return }
        let record = CKRecord(recordType: "Dive", recordID: CKRecord.ID(recordName: id))
        record["data"] = data as NSString
        record["v"] = NSNumber(value: 1)
        let op = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
        op.savePolicy = .allKeys
        op.modifyRecordsResultBlock = { result in
            switch result {
            case .success: call.resolve(["id": id])
            case .failure(let e): call.reject(Self.message(e))
            }
        }
        db.add(op)
    }

    // MARK: - fields both ways

    private static func value(_ v: Any) -> CKRecordValue? {
        switch v {
        case let s as String: return s as NSString
        case let n as NSNumber: return n
        case let a as [String]: return a as NSArray
        case let a as [NSNumber]: return a as NSArray
        case let a as [Any]: return a.compactMap { $0 as? String } as NSArray
        default: return nil
        }
    }

    private static func json(_ r: CKRecord, _ me: String) -> [String: Any] {
        var fields: [String: Any] = [:]
        for k in r.allKeys() {
            switch r[k] {
            case let s as String: fields[k] = s
            case let n as NSNumber: fields[k] = n
            case let a as [String]: fields[k] = a
            case let a as [NSNumber]: fields[k] = a
            default: break
            }
        }
        var by = r.creatorUserRecordID?.recordName ?? ""
        if by == CKCurrentUserDefaultName { by = me }
        return ["name": r.recordID.recordName, "type": r.recordType, "fields": fields, "creator": by,
                "modified": (r.modificationDate ?? Date()).timeIntervalSince1970 * 1000]
    }

    // MARK: - errors

    private static func codes(_ e: Error) -> [CKError.Code] {
        guard let ck = e as? CKError else { return [] }
        if ck.code == .partialFailure, let each = ck.partialErrorsByItemID?.values {
            return each.compactMap { ($0 as? CKError)?.code }
        }
        return [ck.code]
    }

    private static func message(_ e: Error) -> String {
        guard let ck = e as? CKError else { return e.localizedDescription }
        let code = codes(e).first ?? ck.code
        switch code {
        case .notAuthenticated: return "Sign in to iCloud in Settings to use this."
        case .networkUnavailable, .networkFailure: return "No internet connection."
        case .quotaExceeded: return "Slate's iCloud space is full right now. Try again later."
        case .serviceUnavailable, .requestRateLimited, .zoneBusy: return "iCloud is busy. Try again in a moment."
        case .permissionFailure: return "That was made from another iCloud account."
        default: return ck.localizedDescription
        }
    }
}
