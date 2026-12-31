# Slate Dive Log for iPhone | Free launch

Prepared for source version 1.0.8 (build 7). Check the version and last uploaded build in App Store Connect before archiving. The native target is iPhone only, with iOS 15 as its deployment target. The Node package version is unrelated.

## Release gates

1. Resolve [App Review 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content) before enabling social features in production. Reports, hiding, and local blocking exist. No complete prepublication filtering or operator enforcement workflow was evident. Reports identify posts and profiles without decrypted evidence. Test filtering, private reporting, timely review, removal, blocking across the service, and escalation with separate accounts. Publish a monitored support contact. A 24 hour response target is an internal goal. If this cannot be operated, defer social features in a separate tested build and revise all claims.
2. Make all review paths available under [2.1](https://developer.apple.com/app-store/review/guidelines/#app-completeness). Attach a fictional UDDF, arrange approved access for account features and provide any required physical hardware or demonstration. Never give Apple a personal Apple Account password. Get approval before relying on a demo mode instead of an account.
3. Verify safety information, model limitations, emergency contacts, accessibility, and privacy against the archived app. Independently validate the dive planner, exposure estimates, no-fly guidance, units, and imported values. Verify photo, catalog, map, and service permissions. Review [Open-Meteo terms](https://open-meteo.com/en/terms) before launch and again before monetizing.
4. Reconcile app privacy with the signed archive. Resolve any stale browser tests, then test real devices and production CloudKit via TestFlight. Never use private logbooks or real card details in review attachments.

## App Store Connect

Open [My Apps](https://appstoreconnect.apple.com/apps) → **Slate Dive Log** → TestFlight. Keep the existing SKU and bundle ID `org.livefreeandfly.slate`. Verify that the processed build is eligible for App Store distribution and includes the release changes, especially the privacy manifest. If so, select it on the matching App Store version. If a replacement is needed, increment the build number, upload, and retest. Confirm the English (U.S.) listing. Choose Sports, optionally Travel, and Free in Pricing and Availability. Use manual release for the first version. Select only intended storefronts. Complete account agreements, EU trader status, content rights, age rating, and any territorial declarations. Free distribution is covered by the Developer Program license. Paid distribution or in-app purchases require further agreements and setup.

Use the latest supported stable Xcode. [Current upload rules](https://developer.apple.com/news/upcoming-requirements/) require Xcode 26 and the iOS 26 SDK or newer. [Apple lists iOS 27 SDK requirements for April 2027](https://developer.apple.com/app-store/submitting/). Recheck on upload day.

For a replacement build on the Mac, from a clean checkout on main, use Node 22 or later.

```sh
cd slate-ios
npm ci
npm run sync
npm run open
```

Select the App target and team. Check signing, version, unique build number, icon, iCloud, and push. Use a generic iOS device, Product → Archive, then Organizer → Validate App and Distribute App → App Store Connect → Upload. Review the privacy report and processing emails. Test the uploaded build, then select it in the version page. Supply your copyright owner, App Review contact and access information, submit to review, and release manually after approval.

## Listing

### Name

Slate Dive Log

### Subtitle

Scuba, freediving, and maps

### Promotional text

Remember the reef and who was there. Trace a dive with your fingertip, compare profiles with a buddy, and keep your cards handy for the next trip.

### Description

Where did you see that parrotfish? Which reef did you dive with Maya? Slate brings your profiles, notes, photos, and dive sites together in one logbook for iPhone.

Log a dive your way
Download dives from a compatible dive computer over Bluetooth, import a file, or enter the details by hand. Moving from another logbook? The import guide walks you through supported formats, including UDDF.

Follow your profile
Drag along a recorded depth chart to see where you were at each minute. Review temperature, ascent speed, and gas use when your dive data supports them.

Explore your dive map
Find a reef in the site directory or mark your own spot. Look up marine life in the Critter guide and record what you saw.

Dive with buddies
Compare profiles from dives you made together. Choose which dives to post to your buddy feed, share photos and notes, and catch up in the comments.

Look back over time
See how your depth, dive time, and breathing change across trips and years. Keep scuba and freediving logs in the same app.

Get ready for the next trip
Track gear service, save certification cards, and export a backup. Keep dive and medical insurance cards on your device.

You can use the logbook without a buddy profile. iCloud sync is optional. Buddy features require iCloud. Creating a profile makes your name and dive count public. Slate automatically matches dives with buddies using time and, when enabled, location. You control feed details in Settings.

No ads or tracking.

Slate’s planner and decompression estimates do not replace training, proper dive planning, or a dive computer.

### Keywords

diving,computer,bluetooth,gear,certification,reef,fish,buddies,depth,nitrox,uddf,sites,underwater

### Support URL

https://livefreeandfly.org/slate/support.html

### Privacy policy URL

https://livefreeandfly.org/slate/privacy.html

### Marketing URL

https://livefreeandfly.org/slate/

## Explore map checks

On an iPhone, open Explore and zoom in on several catalog destinations in airplane mode, including Monterey, Bonaire, and the Belize cayes. Check roads and pins in both themes. Check that the circular Satellite button is dimmed offline and on the globe. With internet access, zoom in, tap Satellite, and verify pin alignment, Apple attribution, panning, zooming, and fallback to Slate when connectivity drops. Tap Satellite again to switch back to Slate. In airplane mode, open a site inside an area previously downloaded in Google Maps. Verify that the Google Maps button opens the app at the selected coordinates. Check that swiping up from the home indicator opens the app switcher without moving the map, starting a replay, or changing tabs.

Online place search sends typed queries to Apple Maps. Choosing an Apple Maps result opens satellite view in the pin picker. Satellite uses Apple MapKit to request the visible map area and a surrounding margin for panning. Slate draws overlays locally. Verify this optional use against the current privacy answers and review the signed archive before submission. Offline island data is © OpenStreetMap contributors under [ODbL 1.0](https://www.openstreetmap.org/copyright). Rebuild with Python, osmium, and shapely using `app/tools/build_island_maps.py` and osmium-tool. The script lists the required extracts from [OSM France](https://download.openstreetmap.fr/extracts/) and [Geofabrik](https://download.geofabrik.de/).

## Age and privacy

Answer the [age questionnaire](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/) for the final build. Disclose user content, social communication through comments, and shared locations. Review wellness, safety, emergency, and medical topics against the actual content. No ads, open browsing, gambling, or paid random rewards are intended. Apple calculates regional ratings.

Use [Apple’s privacy definitions](https://developer.apple.com/app-store/app-privacy-details/). The source manifest declares collection, linked to the user for App Functionality, no tracking, for the following categories.

* Name and User ID for buddy profiles, search, and relationships.
* Photos or Videos and Other User Content for photos, comments, notes, shared profiles, and other material.
* Precise Location and Coarse Location for shared pins and areas.
* Product Interaction for reactions and activity.

Insurance details and images stay on the device. Slate excludes them from sync, backups, and sharing. Test Tools → Cards → Insurance and the shortcut in Emergency.

Check whether off-device diving activity meets Fitness, whether reports or private service contacts require Customer Support or Email Address, and whether provider retention requires further disclosure. Inspect the actual built SDK reports. The logbook stored solely on the device or in private iCloud is distinct from profile and feed data. Public profile fields include full and display names, optional photo and hometown, identifiers, and total dives. Requests and activity metadata may also be public. Feed payloads are encrypted. Matching can send dive time and location even without a feed post. Check consent, retention, account deletion, and the policy in the app.

The manifest declares CA92.1 for app preferences and C617.1 for container file metadata. Confirm these against [Apple’s required reasons](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons). The plist sets ITSAppUsesNonExemptEncryption to false. Slate uses Apple CryptoKit. Confirm the complete binary uses only exempt encryption before answering [export compliance](https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption/).

## Review notes

Use the following after testing the attachment and arranging the account and hardware access described above. Add the real access instructions in the private review fields.

Slate is an iPhone logbook for scuba and freediving. There is no separate Slate login. Core logging works without iCloud or hardware. Saved sites stay private in the logbook and its backups. They sync through personal iCloud when enabled.

First launch
Tap Get started, read the safety notice, and choose I understand. Choose local storage or sync. If a saved logbook is found, you may keep this iPhone separate. Profile creation, notifications, and location are optional. Choose Explore Slate first to reach Home.

Review without a dive computer
Save Slate-sample.uddf from the review attachment to Files. Tap +, From a file, then Choose file. Import the sample and open Palancar Caves in Log. The three dives are fictional. Drag on the profile, open Trends from Home, and open Map. Tap + then By hand to create an entry. Tools includes certifications and gear. Only the Bluetooth download path requires a compatible physical dive computer. The supported list is under + then From a dive computer.

Buddy features
These require iCloud. On two iPhones with separate test iCloud accounts, create profiles using fictional names. Open Buddies and tap your avatar to find the other profile by name. Send a request and accept it in Activity on the second phone. Visit Buddies on both phones. With both phones online, import the same sample and refresh to test dive matching. Share a dive from its menu and confirm Share to feed. The other phone can read the post and comment. Settings contains Feed privacy. Profile names and counts are public. Feed content is encrypted for the author and their buddies.

Use the menu on another diver’s post to report it, hide it, or block the author from the feed. To delete a buddy profile, open Buddies, tap your avatar, edit the profile, and choose Delete profile. To erase the logbook, use Settings, Storage, Manage, then Delete all data. Use test accounts and test data only.

The planner and reconstructed profiles provide estimates for review and planning. Slate does not control dive hardware or replace dive training or a dive computer. The safety notice is available in Settings under About.

## Group dives: CloudKit setup

Group dives and buddies need Slate's CloudKit container set up once. Until then, they fail with an error and nothing else changes.

1. **Xcode:** App target, Signing & Capabilities, iCloud: tick **CloudKit** next to iCloud Documents, with the container `iCloud.org.livefreeandfly.slate` still ticked. (The entitlements file already lists CloudKit; this makes the provisioning profile match.)
2. **CloudKit Console** (icloud.developer.apple.com), container `iCloud.org.livefreeandfly.slate`, **Development**, Schema, Record Types. Set up these types, verifying these security roles (anyone reads, signed-in users create, only the creator changes or deletes):
   - **Dive:** `data` (String), `v` (Int64), `owner` (String), `start` (Int64).
   - **Diver:** `name`, `username`, `user`, `photo`, and `hometown` (String). `name` holds the display name and, on a second line, the full name, published only so search finds it; the app shows only the first line. Add `diveCount` (Int64) for the public logbook total on every profile. No index is needed for `photo`, `hometown`, or `diveCount`.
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
4. On the Mac run `cd slate-ios && npm run sync`. Build the App target in Xcode. Use two devices on separate iCloud accounts. On both, create profiles and open Buddies → Feed to register keys. Become buddies, then share a fictional dive from its menu. Pull down on the buddy feed to refresh. Verify a third unrelated account cannot decrypt the post even with its record ID.
5. Add a buddy of the poster who is outside the commenter’s buddy list. Refresh on the poster’s and commenter’s devices, then verify the thread, mentions, reactions, and photos. Test turning off Location in Settings, removing a buddy, deleting a post and its dependent activity, signing out, and deleting a profile. Inspect public records for plaintext, including photo metadata. Verify the private FeedSecret record appears only in the private database.
6. Log a dive with a Slate buddy. Confirm that automatic matching respects Feed privacy and no feed post appears without explicit sharing. Select an iCloud photo, interrupt the download, and retry. Share the dive, then edit its notes and photos. Verify the same post updates without losing comments. Hidden fields stay hidden until restored, when their latest values may appear. Verify the feed icon follows the date in the header and the pin in the logbook. Choose Remove from feed from the dive menu and verify the second phone loses the post after refresh while the original logbook keeps the dive.
7. Before TestFlight, select **Deploy Schema Changes** and verify types, indexes, and permissions in **Production**. Repeat the tests there. No web token is needed for the feed.

Each post and each participant’s activity uses a separate encrypted asset. CryptoKit wraps a fresh AES-GCM key for each verified recipient using Curve25519 and HKDF. A separate author copy supports privacy changes. Profile IDs, public keys, activity types, timestamps, and thread relationships remain visible. Changes require the writing devices to refresh. Previously delivered copies cannot be recalled. Confirm the export classification against the complete signed binary.

Before release, set up monitoring of FeedReport in the production public database. Reports contain identifiers only. Verify that moderators can act on reports within 24 hours, remove abusive records, and handle repeat offenders. Review filtering, terms, and support requirements under App Review Guideline 1.2. The app does not provide a staffed moderation service.

## Optional push notifications

1. In Apple Developer, open Certificates, Identifiers & Profiles → Identifiers. Select the App ID matching the App target in Xcode, enable Push Notifications, and save.
2. In Xcode, open the App target → Signing & Capabilities. Check Push Notifications is present for all configurations. If missing, use + Capability to add it. Refresh provisioning profiles if signing is manual. Check the signed build has the APS entitlement for its development or distribution environment.
3. In CloudKit Console, select Slate’s container and public database. Under Schema → Indexes, confirm Link `to` and FeedItem `owner`, `kind`, and `actor` are Queryable.
4. Production only accepts subscriptions that were first created in Development. Run Slate from Xcode (which uses Development), create or use a buddy profile, and allow notifications. Then select **Deploy Schema Changes** in CloudKit Console, even if it shows no changes. Without this, TestFlight builds fail with "attempting to create a subscription in a production container".
5. Run `cd slate-ios && npm run sync` on the Mac and rebuild. On the receiving iPhone, use a buddy profile and allow notifications when iOS asks. If permission was already denied, use iPhone Settings → Notifications → Slate. On a second iPhone with a different iCloud account, send a buddy request. With the first phone locked, check for a generic alert. Accept the request and share a dive. Have the other account comment and react. Check the lock screen for generic activity, then open Buddies → Activity to verify the names and events. Updates to the same activity record can include removals or key changes. Apple may combine alerts.
6. Test denying the first prompt, reopening without a second prompt, enabling notifications in iPhone Settings, foreground activity, and opening a notification. The subscriptions apply across the iCloud account. iOS permissions apply per device. Slate does not run its own token server. Review the privacy questionnaire before release. Read markers and unsent privacy edits stay on the device.

### Silent buddy pairing

The app target also needs **Background Modes → Remote notifications**. This build includes the corresponding Info.plist entry. Silent updates work independently of banner permission. They use the existing FeedItem owner and kind indexes. No new record type is needed.

1. Run this build with two mutual buddies in Development. Open both logbooks online and confirm CloudKit creates the `slate.pair.times.` and `slate.pair.profile.` subscriptions before deploying the schema changes to Production.
2. Log a dive on one phone, then background it. On the other phone, log a dive with the same start time and location. Check the buddy and both depth profiles after reopening. Repeat with visible notifications disabled and verify pairing produces no banner or sound.
3. Check an edit, an offline save followed by reconnecting, and removing a buddy. iOS may delay or suppress background delivery, especially after a force quit. Verify foreground refresh still pairs the dives.

## Screenshots

Upload the eight numbered PNGs at 1320 × 2868 in the large iPhone slot. One accepted large set covers the current target. A second 6.5 inch set is optional. No iPad set is required for device family 1. Compare against TestFlight first. These are screenshots with text overlays, separate from optional app preview videos. [Apple sizes](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) and [product page guidance](https://developer.apple.com/app-store/product-page/).
