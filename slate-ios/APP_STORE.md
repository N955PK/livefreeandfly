# Submitting Slate to the App Store

What to paste into App Store Connect, and what is already handled in the project. Text here is a draft to edit.

## Before the first upload

- Enroll in the Apple Developer Program.
- In App Store Connect, create the app with bundle ID `org.livefreeandfly.slate`.
- Archive in Xcode (Product, Archive) and upload. TestFlight builds appear a few minutes later.

## Already in the project

- `ios/App/App/PrivacyInfo.xcprivacy`: no tracking; seven data types for buddy and feed features; and the one system feature that must be declared (saved settings).
- `Info.plist`: the Bluetooth permission text, and the answer that the app uses no encryption that needs an export filing.
- A one-time notice at first launch, repeated on the More tab under About, that Slate is a logbook and not a dive computer or planner.
- "Try it with sample dives" on the empty logbook, so the app can be reviewed without a dive computer or a file.

## Listing

- **Name:** Slate: Dive Logbook (plain "Slate" is likely taken)
- **Subtitle:** Log, review, and learn from dives
- **Category:** Sports. Secondary: Health & Fitness.
- **Privacy policy URL:** https://livefreeandfly.org/slate/privacy.html
- **Support URL:** https://livefreeandfly.org/slate/support.html
- **Age rating:** answer "None" to every content question.
- **Price:** Free.

**Description**

Slate is a dive logbook that stays on your phone.

Download dives from your dive computer over Bluetooth, or import files from Shearwater, Subsurface, Garmin, and any app that writes UDDF. Slate rebuilds each dive from its depth profile: ceiling, gradient factors, tissue loading, oxygen exposure, breathing rate, and ascent speed, all on charts you can drag a finger along.

- Bluetooth download from Shearwater and many other dive computers
- Depth profile with deco, gas, and rate charts for every dive
- Trends across your whole logbook: depth, time, breathing rate, and temperature
- A map of everywhere you have dived
- Gear list with service reminders
- iCloud sync, so your iPhone and iPad show the same logbook
- No account, no ads, no tracking: your logbook stays on your devices and in your own iCloud

Slate is a logbook, not a dive computer or a dive planner. The decompression figures it shows are estimates rebuilt after a dive for review and learning. Never use Slate to plan a dive, to decide when to ascend, or in place of your dive computer, your tables, or your training.

**Keywords**

scuba,dive log,logbook,diving,dive computer,Shearwater,deco,gradient factor,freediving,UDDF,Subsurface

## App privacy questionnaire

- Do you or your third-party partners collect data from this app? **Yes.**
- **Contact Info, Name:** App Functionality. Linked: **Yes.** Tracking: **No.** (The name on a buddy profile.)
- **Identifiers, User ID:** App Functionality. Linked: **Yes.** Tracking: **No.** (The stable profile ID and the app-scoped iCloud user ID.)
- **User Content, Photos or Videos:** App Functionality. Linked: **Yes.** Tracking: **No.** (Optional profile and feed photos.)
- **User Content, Other User Content:** App Functionality. Linked: **Yes.** Tracking: **No.** (Shared depth profiles, buddy connections, optional hometown text, public dive totals, notes, and comments.)

- **Location** includes Precise Location and Coarse Location for the optional feed map. Both are linked to the user for App Functionality without tracking.
- **Usage Data** includes Product Interaction for reactions and thread activity. It is linked to the user for App Functionality without tracking.

Review these answers in App Store Connect before submission. CloudKit stores public profile and relationship data, feed metadata, and encrypted feed content. There is still no analytics, and iCloud sync keeps the logbook in the person's own iCloud, which only they can read, so that is not data collected by the developer.

## Notes for the reviewer

Paste into App Review Information, Notes:

> Slate is a dive logbook. All data stays on the device; there is no account or sign-in.
>
> To see the app with content: on the first screen, tap "Try it with sample dives". This loads six sample dives so every screen (dive detail, Deco, Gas, and Rates tabs, Trends, and Map) can be reviewed.
>
> Bluetooth is used only to download dive logs from a dive computer (More, Import, From computer). It needs a physical dive computer, so it cannot be exercised in review; it is not required for any other feature. Dives can also be imported from a file (More, Import, From file) or logged by hand.
>
> iCloud sync (More, Export) is off until the user turns it on. It keeps the logbook as one file in the app's iCloud container so the user's other devices show the same dives. No server of ours is involved.
>
> Buddy dives: open a dive with a recorded depth profile, choose Add a buddy, and send a request. The request stores the profile IDs and start time in public CloudKit. Slate automatically matches the recipient’s dive within 15 minutes when there is a unique match. The recipient sees the request on the matching dive or under Dive requests in Buddies. After acceptance, each app shares its depth profile when it next checks dive requests. Both profiles appear on the existing depth chart. Declining does not share either depth profile.
>
> On first launch, acknowledge the safety notice. Slate checks iCloud for your existing profile and shows its name if found. Otherwise choose Create profile or Skip for now. Open Buddies at any time to complete setup or access your profile.

> Buddies: Open the Buddies tab. The person's iCloud account is their account; they choose a name that can be changed without losing connections, have a public dive count that updates automatically, can crop a profile photo and add a hometown in Edit, and find buddies by name. People with the same name have separate profiles. Open Buddies → Activity to review requests, comments, and reactions. Tap Feed posts on your profile to see your own posts. Slate asks for notification permission on first launch. Manage alerts in iPhone Settings → Notifications → Slate. Feed shows posts from the diver and their buddies. Open a dive menu to preview and share it. Tap Comment to view the thread. More → Settings → Feed privacy controls existing and future posts. A request can be dismissed, and a buddy removed. "Report a profile" under More, About, reports a profile. Edit, then Delete profile, deletes the account and its buddy links in the app.
>
> The decompression figures are reconstructed after the dive for review only. The app states at first launch and on the More tab that it is not a dive computer or planning tool.

## Group dives: CloudKit setup

Group dives and buddies need Slate's CloudKit container set up once. Until then, they fail with an error and nothing else changes.

1. **Xcode:** App target, Signing & Capabilities, iCloud: tick **CloudKit** next to iCloud Documents, with the container `iCloud.org.livefreeandfly.slate` still ticked. (The entitlements file already lists CloudKit; this makes the provisioning profile match.)
2. **CloudKit Console** (icloud.developer.apple.com), container `iCloud.org.livefreeandfly.slate`, **Development**, Schema, Record Types. Set up these types, leaving their security roles as they are (anyone reads, signed-in users create, only the creator changes or deletes):
   - **Dive:** `data` (String), `v` (Int64), `owner` (String), `start` (Int64).
   - **Diver:** `name`, `username`, `user`, `photo`, and `hometown` (String). Add `diveCount` (Int64) for the public logbook total on every profile. No index is needed for `photo`, `hometown`, or `diveCount`.
   - **Link:** `from` (String), `to` (String).
   - **BuddyDive:** `kind`, `from`, `to`, `state`, and `data` (String), and `start` (Int64).

   In Schema → Indexes → Diver, add a **Searchable** index on `name` for name search. Keep the existing `username` field, records, and indexes. It stores a permanent profile ID. Existing profiles retain their original key and new ones get a random key. No data migration is needed.

   Then Schema, Indexes, and add **Queryable** for: `recordName` on all four; Dive `owner` and `start` (and **Sortable** on `start`); Diver `username` and `user`; Link `from` and `to`; BuddyDive `kind`, `from`, and `to`, plus **Sortable** on BuddyDive `start`.
3. **Deploy Schema Changes** to Production. TestFlight and App Store builds use Production; builds run from Xcode use Development.

## Buddy feed setup

1. Finish the buddy setup above. Open [CloudKit Console](https://icloud.developer.apple.com/), select **iCloud.org.livefreeandfly.slate**, and choose **Development**. Under **Schema → Record Types**, add the following types. Match capitalization exactly.
2. Under **Schema → Indexes**, select each type and add each listed field as **Queryable**. The feed needs no additional Sortable or Searchable indexes.

| Record type | Fields | Queryable fields |
| --- | --- | --- |
| FeedItem | owner, actor, thread, kind (String), post (Reference), payload (Asset) | recordName, owner, actor, kind |
| FeedKey | key (String) | recordName |
| FeedSecret | secret (Bytes) | recordName |
| FeedReport | post, profile (String) | recordName, post, profile |

3. Check **Security Roles** for each type before testing. For FeedItem and FeedKey allow public read, signed in create, and creator only write. Remove public database permissions for FeedSecret. The app uses only the private database for this type. For FeedReport allow signed in create and creator read, with no general read or write access. Check that a second account cannot fetch the first account’s reports or modify its posts.
4. On the Mac run `cd slate-ios && npm run sync`. Build the App target in Xcode. Use two devices on separate iCloud accounts. On both, create profiles and open Buddies → Feed to register keys. Become buddies, then share a fictional dive from its menu. Refresh by tapping Feed again. Verify a third unrelated account cannot decrypt the post even with its record ID.
5. Add a buddy of the poster who is outside the commenter’s buddy list. Refresh on the poster’s and commenter’s devices, then verify the thread, mentions, reactions, and photos. Test turning off Location in More → Settings, removing a buddy, deleting a post and its dependent activity, signing out, and deleting a profile. Inspect public records for plaintext, including photo metadata. Verify the private FeedSecret record appears only in the private database.
6. Log a dive with a Slate buddy. Verify this alone sends no request or post. Select an iCloud photo, interrupt the download, and retry. Share the dive, then edit its notes and photos. Verify the same post updates without losing comments. Hidden fields stay hidden until restored, when their latest values may appear. Verify the feed icon follows the date in the header and the pin in the logbook. Choose Remove from feed from the dive menu and verify the second phone loses the post after refresh while the original logbook keeps the dive.
7. Before TestFlight, select **Deploy Schema Changes** and verify types, indexes, and permissions in **Production**. Repeat the tests there. No web token is needed for the feed.

Each post and each participant’s activity uses a separate encrypted asset. CryptoKit wraps a fresh AES-GCM key for each verified recipient using Curve25519 and HKDF. A separate author copy supports privacy changes. Profile IDs, public keys, activity types, timestamps, and thread relationships remain visible. Changes require the writing devices to refresh. Previously delivered copies cannot be recalled. Review export compliance for this use of system cryptography.

Before release, set up monitoring of FeedReport in the production public database. Reports contain identifiers only. Verify that moderators can act on reports within 24 hours, remove abusive records, and handle repeat offenders. Review filtering, terms, and support requirements under App Review Guideline 1.2. The app does not provide a staffed moderation service.

## Optional push notifications

1. In Apple Developer, open Certificates, Identifiers & Profiles → Identifiers. Select the App ID matching the App target in Xcode, enable Push Notifications, and save.
2. In Xcode, open the App target → Signing & Capabilities. Check Push Notifications is present for all configurations. If missing, use + Capability to add it. Refresh provisioning profiles if signing is manual. Check the signed build has the APS entitlement for its development or distribution environment.
3. In CloudKit Console, select Slate’s container and public database. Under Schema → Indexes, confirm Link `to` and FeedItem `owner`, `kind`, and `actor` are Queryable. Deploy the indexes to Production before TestFlight. Slate creates the subscriptions for the signed-in account when alerts are enabled.
4. Run `cd slate-ios && npm run sync` on the Mac and rebuild. On the receiving iPhone, allow notifications at first launch. If permission was already decided, use iPhone Settings → Notifications → Slate. On a second iPhone with a different iCloud account, send a buddy request. With the first phone locked, check for a generic alert. Accept the request and share a dive. Have the other account comment and react. Check the lock screen for generic activity, then open Buddies → Activity to verify the names and events. Updates to the same activity record can include removals or key changes. Apple may combine alerts.
5. Test denying the first prompt, reopening without a second prompt, enabling notifications in iPhone Settings, foreground activity, and opening a notification. The subscriptions apply across the iCloud account. iOS permissions apply per device. Slate does not run its own token server. Review the privacy questionnaire before release. Read markers and unsent privacy edits stay on the device.

## Screenshots

Required sizes: 6.9-inch (1320 × 2868) and 6.5-inch (1284 × 2778) iPhone. Good candidates: Home, a dive's Overview, the Deco tab, Trends, and the Map, taken with the sample dives or your own.
