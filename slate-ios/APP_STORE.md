# Submitting Slate to the App Store

What to paste into App Store Connect, and what is already handled in the project. Text here is a draft to edit.

## Before the first upload

- Enroll in the Apple Developer Program.
- In App Store Connect, create the app with bundle ID `org.livefreeandfly.slate`.
- Archive in Xcode (Product, Archive) and upload. TestFlight builds appear a few minutes later.

## Already in the project

- `ios/App/App/PrivacyInfo.xcprivacy`: no tracking; one data type collected (other user content, for web links to dives, not linked to the person); and the one system feature that must be declared (saved settings).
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
- Data type: **User Content, Other User Content.** Used for **App Functionality**. Linked to the user's identity: **No.** Used for tracking: **No.**

The one thing collected is a dive the person chooses to make a web link to: it is saved in Slate's public CloudKit database so the link can show it. Everything else stays as before: no account, no analytics, and iCloud sync keeps the logbook in the person's own iCloud, which only they can read, so it is not data collected by the developer.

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
> Web links: on a dive, the menu, then Share, then Link, then Make a link saves that one dive (without its location or notes) to the app's public CloudKit database and gives a link to a read-only page at livefreeandfly.org/slate/dive/. Links are unlisted: there is no feed, search, profile, or comments. Remove link, deleting the dive, or Delete all data removes it. The page has a "Report this page" link.
>
> The decompression figures are reconstructed after the dive for review only. The app states at first launch and on the More tab that it is not a dive computer or planning tool.

## Web links: CloudKit setup

Web links to dives need Slate's CloudKit container set up once. Until then, Make a link fails with an error and nothing else changes.

1. **Xcode:** App target, Signing & Capabilities, iCloud: tick **CloudKit** next to iCloud Documents, with the container `iCloud.org.livefreeandfly.slate` still ticked. (The entitlements file already lists CloudKit; this makes the provisioning profile match.)
2. **CloudKit Console** (icloud.developer.apple.com), container `iCloud.org.livefreeandfly.slate`, **Development**: Schema, Record Types, new type **Dive** with two fields: `data` (String) and `v` (Int64). Leave its security roles as they are: anyone reads, signed-in users create, only the creator changes or deletes.
3. **Deploy Schema Changes** to Production. TestFlight and App Store builds use Production; builds run from Xcode use Development.
4. **Tokens & Keys:** new **API Token**, sign-in callback "Post message", allowed origin `https://livefreeandfly.org`. Put the token in `TOKEN` near the top of the script in `/slate/dive/index.html`. A web token can only read public records, so it is safe in the page.

The page tries Production first, then Development, so links made from an Xcode build also show.

## Screenshots

Required sizes: 6.9-inch (1320 × 2868) and 6.5-inch (1284 × 2778) iPhone. Good candidates: Home, a dive's Overview, the Deco tab, Trends, and the Map, taken with the sample dives or your own.
