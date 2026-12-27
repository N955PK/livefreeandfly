import UIKit
import UserNotifications
import CloudKit
import CryptoKit
import Capacitor

/// Public buddy records and encrypted feed assets. Private feed keys stay in
/// the user's private CloudKit database and never cross the web bridge.
@objc(SlatePublishPlugin)
public class SlatePublishPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SlatePublishPlugin"
    public let jsName = "SlatePublish"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "watchPairing", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pairingDone", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alerts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "me", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateDiveCount", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lookup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "query", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "feedKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "feedIndex", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "feedWrite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "feedRead", returnType: CAPPluginReturnPromise)
    ]

    private lazy var container = CKContainer(identifier: "iCloud.org.livefreeandfly.slate")
    private var db: CKDatabase { container.publicCloudDatabase }
    /// This iCloud account's id in Slate's container. CloudKit names the account that made a record by a
    /// placeholder when it is the person's own, so reads swap that for this.

    private func withMe(_ call: CAPPluginCall, _ next: @escaping (String) -> Void) {
        container.fetchUserRecordID { rid, err in
            if let rid = rid { next(rid.recordName) }
            else { call.reject(Self.message(err ?? CKError(.notAuthenticated)), "account") }
        }
    }

    /// The iCloud account's id: the same on every device signed in to it, and only within Slate.
    @objc func me(_ call: CAPPluginCall) {
        withMe(call) { id in call.resolve(["user": id]) }
    }

    private static weak var bridgeInstance: SlatePublishPlugin?
    private static var pendingOpen = false

    override public func load() {
        Self.bridgeInstance = self
        for id in Self.pairCallbacks.keys {
            notifyListeners("pairing", data: ["id": id], retainUntilConsumed: true)
        }
        if Self.pendingOpen { Self.deliverAlert(open: true) }
    }

    static func deliverAlert(open: Bool) {
        guard let plugin = bridgeInstance else {
            if open { pendingOpen = true }
            return
        }
        pendingOpen = false
        plugin.notifyListeners("activity", data: ["open": open], retainUntilConsumed: true)
    }

    // Silent changes to encrypted matching records are independent of visible alert permission.
    static let pairPrefix = "slate.pair."
    private static var pairCallbacks: [String: (UIBackgroundFetchResult) -> Void] = [:]

    static func wakePairing(_ completion: @escaping (UIBackgroundFetchResult) -> Void) {
        let id = UUID().uuidString
        pairCallbacks[id] = completion
        bridgeInstance?.notifyListeners("pairing", data: ["id": id], retainUntilConsumed: true)
        // A suspended web view may not run. Finish within the iOS budget and retry on foreground.
        DispatchQueue.main.asyncAfter(deadline: .now() + 22) {
            pairCallbacks.removeValue(forKey: id)?(.noData)
        }
    }

    @objc func pairingDone(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        let ok = call.getBool("ok") == true
        DispatchQueue.main.async {
            Self.pairCallbacks.removeValue(forKey: id)?(ok ? .newData : .noData)
            call.resolve()
        }
    }

    @objc func watchPairing(_ call: CAPPluginCall) {
        guard let user = call.getString("user"), let buddies = call.getArray("buddies") as? [String] else {
            call.reject("Missing buddy list")
            return
        }
        Task {
            do {
                guard try await container.userRecordID().recordName == user else { throw FeedError.account }
                if !buddies.isEmpty {
                    await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
                }
                let existing = Set(try await db.allSubscriptions().map { $0.subscriptionID }
                    .filter { $0.hasPrefix(Self.pairPrefix) })
                var wanted = Set<String>()
                var additions: [CKSubscription] = []
                for buddy in Set(buddies) {
                    for kind in ["times", "profile"] {
                        let id = Self.pairPrefix + kind + "." + buddy
                        wanted.insert(id)
                        guard !existing.contains(id) else { continue }
                        let rule = CKQuerySubscription(recordType: "FeedItem",
                            predicate: NSPredicate(format: "owner == %@ AND kind == %@", buddy, kind),
                            subscriptionID: id, options: [.firesOnRecordCreation, .firesOnRecordUpdate])
                        let info = CKSubscription.NotificationInfo()
                        info.shouldSendContentAvailable = true
                        info.desiredKeys = []
                        rule.notificationInfo = info
                        additions.append(rule)
                    }
                }
                let dropped = Array(existing.subtracting(wanted))
                if !additions.isEmpty || !dropped.isEmpty {
                    let results = try await db.modifySubscriptions(saving: additions, deleting: dropped)
                    for result in results.saveResults.values { _ = try result.get() }
                    for result in results.deleteResults.values { _ = try result.get() }
                }
                call.resolve()
            } catch {
                call.reject(Self.message(error))
            }
        }
    }

    // Subscriptions belong to the current iCloud account. The notification
    // contains no names, locations, comment text, or encrypted assets.
    @objc func alerts(_ call: CAPPluginCall) {
        let enable = call.getBool("enabled") == true
        let launch = call.getBool("launch") == true
        let userID = call.getString("user")
        let profileID = call.getString("profile")
        Task {
            do {
                if enable {
                    let center = UNUserNotificationCenter.current()
                    let settings = await center.notificationSettings()
                    var allowed = settings.authorizationStatus == .authorized
                    if launch && settings.authorizationStatus == .notDetermined {
                        allowed = try await center.requestAuthorization(options: [.alert, .sound])
                    }
                    // A denial on this phone must not unsubscribe another device.
                    guard allowed else { call.resolve(["enabled": false]); return }
                    await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
                }
                guard let user = userID, let profile = profileID else {
                    call.resolve(["enabled": false])
                    return
                }
                guard try await container.userRecordID().recordName == user else { throw FeedError.account }
                let requests = "slate.buddies.requests"
                let activity = "slate.buddies.activity"
                let dives = "slate.buddies.dives"
                let sent = "slate.buddies.sent"
                let ids = [requests, activity, dives, sent]
                let existing = Set(try await db.allSubscriptions().map { $0.subscriptionID })
                if enable {
                    if ids.allSatisfy(existing.contains) { call.resolve(["enabled": true]); return }
                    let record = try await db.record(for: CKRecord.ID(recordName: "u." + profile))
                    guard record.recordType == "Diver", Self.json(record, user)["creator"] as? String == user else {
                        throw FeedError.account
                    }
                    let rules = [
                        CKQuerySubscription(recordType: "Link",
                            predicate: NSPredicate(format: "%K == %@", "to", profile),
                            subscriptionID: requests, options: [.firesOnRecordCreation]),
                        CKQuerySubscription(recordType: "FeedItem",
                            predicate: NSPredicate(format: "owner == %@ AND kind == %@ AND actor != %@", profile, "activity", profile),
                            subscriptionID: activity, options: [.firesOnRecordCreation, .firesOnRecordUpdate]),
                        CKQuerySubscription(recordType: "BuddyDive",
                            predicate: NSPredicate(format: "to == %@ AND kind == %@", profile, "request"),
                            subscriptionID: dives, options: [.firesOnRecordCreation]),
                        CKQuerySubscription(recordType: "FeedItem",
                            predicate: NSPredicate(format: "owner == %@ AND kind == %@ AND actor != %@", profile, "dives", profile),
                            subscriptionID: sent, options: [.firesOnRecordCreation])
                    ]
                    var added: [String] = []
                    do {
                        for rule in rules where !existing.contains(rule.subscriptionID) {
                            let info = CKSubscription.NotificationInfo()
                            info.alertBody = [requests: "New buddy request in Slate", dives: "A buddy wants to add you to a dive", sent: "A buddy sent you dives in Slate"][rule.subscriptionID] ?? "New activity on your Slate post"
                            info.soundName = "default"
                            rule.notificationInfo = info
                            _ = try await db.save(rule)
                            added.append(rule.subscriptionID)
                        }
                    } catch {
                        for id in added { _ = try? await db.deleteSubscription(withID: id) }
                        throw error
                    }
                } else {
                    for id in ids where existing.contains(id) {
                        _ = try await db.deleteSubscription(withID: id)
                    }
                }
                call.resolve(["enabled": enable])
            } catch {
                call.reject(Self.message(error))
            }
        }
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

    // A single Curve25519 private key per iCloud account. It never goes over the
    // Capacitor bridge. Publish only the public half. Re-fetch the account before
    // each feed operation, including after an account switch in a running app.
    private typealias FeedKey = Curve25519.KeyAgreement.PrivateKey
    private var cachedKey: (String, FeedKey)?
    private struct Envelope: Codable {
        let ephemeral: Data
        let keys: [String: Data]
        let body: Data
        let archive: Data?
    }
    private enum FeedError: LocalizedError {
        case account, invalid, stale
        var errorDescription: String? {
            switch self {
            case .account: return "Check your iCloud account"
            case .invalid: return "Could not open this Slate"
            case .stale: return "The feed changed. Refresh and try again"
            }
        }
    }
    private func feedIdentity(_ call: CAPPluginCall) async throws -> (String, FeedKey) {
        let account = try await container.userRecordID().recordName
        guard account == call.getString("user") else { throw FeedError.account }
        if let cached = cachedKey, cached.0 == account { return cached }
        let store = container.privateCloudDatabase
        let id = CKRecord.ID(recordName: "slate-feed-v1")
        let record: CKRecord
        do { record = try await store.record(for: id) }
        catch let e as CKError where e.code == .unknownItem {
            let fresh = CKRecord(recordType: "FeedSecret", recordID: id)
            fresh["secret"] = FeedKey().rawRepresentation as NSData
            do { record = try await store.save(fresh) }
            catch let conflict as CKError where conflict.code == .serverRecordChanged {
                record = try await store.record(for: id)
            }
        }
        guard let bytes = record["secret"] as? Data else { throw FeedError.invalid }
        let result = (account, try FeedKey(rawRepresentation: bytes))
        cachedKey = result
        return result
    }
    private func feedCall(_ call: CAPPluginCall, work: @escaping (String, FeedKey) async throws -> [String: Any]) {
        Task { @MainActor in
            do {
                let (account, key) = try await self.feedIdentity(call)
                let result = try await work(account, key)
                call.resolve(result)
            } catch { call.reject(Self.message(error)) }
        }
    }
    @objc func feedKey(_ call: CAPPluginCall) {
        feedCall(call) { _, key in ["key": key.publicKey.rawRepresentation.base64EncodedString()] }
    }

    // Paginate metadata only. Never fetch every photo in a buddy's logbook to
    // find their newest Slates. Only the creator can change a FeedItem.
    @objc func feedIndex(_ call: CAPPluginCall) {
        feedCall(call) { account, _ in
            guard let owner = call.getString("owner") else { throw FeedError.invalid }
            let field = call.getBool("byActor") == true ? "actor" : "owner"
            let query = CKQuery(recordType: "FeedItem", predicate: NSPredicate(format: "%K == %@", field, owner))
            let keys = ["owner", "actor", "kind", "thread"]
            var page = try await self.db.records(matching: query, desiredKeys: keys)
            var rows = [[String: Any]]()
            while true {
                for (_, result) in page.matchResults {
                    let record = try result.get()
                    var row = Self.json(record, account)
                    row["modified"] = (record.modificationDate ?? Date()).timeIntervalSince1970 * 1000
                    row["created"] = (record.creationDate ?? Date()).timeIntervalSince1970 * 1000
                    row["revision"] = record.recordChangeTag ?? ""
                    rows.append(row)
                }
                guard let cursor = page.queryCursor else { break }
                page = try await self.db.records(continuingMatchFrom: cursor, desiredKeys: keys)
            }
            return ["records": rows]
        }
    }
    private static func wrapKey(_ key: FeedKey, _ peer: Data, _ context: Data) throws -> SymmetricKey {
        let other = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: peer)
        let secret = try key.sharedSecretFromKeyAgreement(with: other)
        return secret.hkdfDerivedSymmetricKey(using: SHA256.self, salt: context,
            sharedInfo: Data("slate-feed-key-v1".utf8), outputByteCount: 32)
    }
    private static func context(_ record: CKRecord) throws -> Data {
        var parts = ["slate-feed-v1", record.recordID.recordName]
        for field in ["owner", "actor", "kind", "thread"] {
            guard let value = record[field] as? String else { throw FeedError.invalid }
            parts.append(value)
        }
        return try JSONEncoder().encode(parts)
    }
    private static func backupKey(_ key: FeedKey, _ context: Data) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: key.rawRepresentation),
            salt: context, info: Data("slate-feed-owner-v1".utf8), outputByteCount: 32)
    }
    @objc func feedWrite(_ call: CAPPluginCall) {
        feedCall(call) { account, key in
            guard let name = call.getString("name"), name.hasPrefix("sf."),
                  let body = call.getString("body"), let peers = call.getArray("keys") as? [String],
                  let thread = call.getString("thread") else { throw FeedError.invalid }
            let id = CKRecord.ID(recordName: name)
            let record: CKRecord
            if let revision = call.getString("revision") {
                record = try await self.db.record(for: id)
                guard record.recordType == "FeedItem", record.recordChangeTag == revision,
                      Self.json(record, account)["creator"] as? String == account else { throw FeedError.stale }
            } else { record = CKRecord(recordType: "FeedItem", recordID: id) }
            for field in ["owner", "actor", "kind", "thread"] {
                guard let value = call.getString(field) else { throw FeedError.invalid }
                record[field] = value as NSString
            }
            if thread != name {
                record["post"] = CKRecord.Reference(recordID: CKRecord.ID(recordName: thread), action: .deleteSelf)
            }
            let aad = try Self.context(record)
            let session = SymmetricKey(size: .bits256)
            let raw = session.withUnsafeBytes { Data($0) }
            let ephemeral = FeedKey()
            var wrapped = [String: Data]()
            for peer in Set(peers + [key.publicKey.rawRepresentation.base64EncodedString()]) {
                guard let bytes = Data(base64Encoded: peer) else { throw FeedError.invalid }
                let kek = try Self.wrapKey(ephemeral, bytes, aad)
                wrapped[peer] = try AES.GCM.seal(raw, using: kek, authenticating: aad).combined
            }
            let sealed = try AES.GCM.seal(Data(body.utf8), using: session, authenticating: aad)
            guard let cipher = sealed.combined else { throw FeedError.invalid }
            var archive: Data?
            if let original = call.getString("archive") {
                archive = try AES.GCM.seal(Data(original.utf8), using: Self.backupKey(key, aad), authenticating: aad).combined
            }
            let envelope = Envelope(ephemeral: ephemeral.publicKey.rawRepresentation, keys: wrapped,
                                    body: cipher, archive: archive)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: url) }
            let encoder = PropertyListEncoder()
            encoder.outputFormat = .binary
            try encoder.encode(envelope).write(to: url, options: .atomic)
            record["payload"] = CKAsset(fileURL: url)
            let saved = try await self.db.save(record)
            return ["revision": saved.recordChangeTag ?? "", "created": (saved.creationDate ?? Date()).timeIntervalSince1970 * 1000]
        }
    }
    @objc func feedRead(_ call: CAPPluginCall) {
        feedCall(call) { account, key in
            guard let name = call.getString("name") else { throw FeedError.invalid }
            let record = try await self.db.record(for: CKRecord.ID(recordName: name))
            guard record.recordType == "FeedItem",
                  let url = (record["payload"] as? CKAsset)?.fileURL else { throw FeedError.invalid }
            let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
            guard let size = attrs[.size] as? NSNumber, size.intValue <= 24000000 else { throw FeedError.invalid }
            let box = try PropertyListDecoder().decode(Envelope.self, from: Data(contentsOf: url))
            let mine = key.publicKey.rawRepresentation.base64EncodedString()
            guard let wrapped = box.keys[mine] else { return ["locked": true] }
            let aad = try Self.context(record)
            let kek = try Self.wrapKey(key, box.ephemeral, aad)
            let raw = try AES.GCM.open(AES.GCM.SealedBox(combined: wrapped), using: kek, authenticating: aad)
            let content = try AES.GCM.open(AES.GCM.SealedBox(combined: box.body),
                                           using: SymmetricKey(data: raw), authenticating: aad)
            var row = Self.json(record, account)
            row["revision"] = record.recordChangeTag ?? ""
            row["created"] = (record.creationDate ?? Date()).timeIntervalSince1970 * 1000
            row["body"] = String(decoding: content, as: UTF8.self)
            if row["creator"] as? String == account { row["keys"] = Array(box.keys.keys) }
            if row["creator"] as? String == account, let original = box.archive {
                let clear = try AES.GCM.open(AES.GCM.SealedBox(combined: original),
                                              using: Self.backupKey(key, aad), authenticating: aad)
                row["archive"] = String(decoding: clear, as: UTF8.self)
            }
            return row
        }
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
