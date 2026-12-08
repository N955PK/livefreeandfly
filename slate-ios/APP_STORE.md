# Submitting Slate to the App Store

What to paste into App Store Connect, and what is already handled in the project. Text here is a draft to edit.

## Before the first upload

- Enroll in the Apple Developer Program.
- In App Store Connect, create the app with bundle ID `org.livefreeandfly.slate`.
- Archive in Xcode (Product, Archive) and upload. TestFlight builds appear a few minutes later.

## Already in the project

- `ios/App/App/PrivacyInfo.xcprivacy`: no tracking, no data collected, and the one system feature that must be declared (saved settings).
- `Info.plist`: the Bluetooth permission text, and the answer that the app uses no encryption that needs an export filing.
- A one-time notice at first launch, repeated in Settings under Help, that Slate is a logbook and not a dive computer or planner.
- "Try it with sample dives" on the empty logbook, so the app can be reviewed without a dive computer or a file.

## Listing

- **Name:** Slate: Dive Logbook (plain "Slate" is likely taken)
- **Subtitle:** Log, review, and learn from dives
- **Category:** Sports. Secondary: Health & Fitness.
- **Privacy policy URL:** https://livefreeandfly.org/bottomtime/privacy.html
- **Support URL:** https://livefreeandfly.org/bottomtime/support.html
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
- Automatic backup to a folder you choose, such as iCloud Drive
- No account, no ads, no tracking: your logbook stays on your devices and in your own iCloud

Slate is a logbook, not a dive computer or a dive planner. The decompression figures it shows are estimates rebuilt after a dive for review and learning. Never use Slate to plan a dive, to decide when to ascend, or in place of your dive computer, your tables, or your training.

**Keywords**

scuba,dive log,logbook,diving,dive computer,Shearwater,deco,gradient factor,freediving,UDDF,Subsurface

## App privacy questionnaire

- Do you or your third-party partners collect data from this app? **No.**

That gives the "Data Not Collected" label: the app has no account, no server, and no network calls of its own. iCloud sync keeps the logbook in the person's own iCloud, which only they can read, so it is not data collected by the developer.

## Notes for the reviewer

Paste into App Review Information, Notes:

> Slate is a dive logbook. All data stays on the device; there is no account or sign-in.
>
> To see the app with content: on the first screen, tap "Try it with sample dives". This loads six sample dives so every screen (dive detail, Deco, Gas, and Rates tabs, Trends, and Map) can be reviewed.
>
> Bluetooth is used only to download dive logs from a dive computer (Settings, Import, From computer). It needs a physical dive computer, so it cannot be exercised in review; it is not required for any other feature. Dives can also be imported from a file (Settings, Import, From file) or logged by hand.
>
> iCloud sync (Settings, Export) is off until the user turns it on. It keeps the logbook as one file in the app's iCloud container so the user's other devices show the same dives. No server of ours is involved.
>
> Automatic backup (Settings, Export) writes a backup file to a folder the user picks in the Files picker, such as iCloud Drive.
>
> The decompression figures are reconstructed after the dive for review only. The app states at first launch and in Settings that it is not a dive computer or planning tool.

## Screenshots

Required sizes: 6.9-inch (1320 × 2868) and 6.5-inch (1284 × 2778) iPhone. Good candidates: Home, a dive's Overview, the Deco tab, Trends, and the Map, taken with the sample dives or your own.
