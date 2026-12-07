# Slate for iPhone: the plan

Goal: the whole of Slate as a native SwiftUI app, using Apple's own controls (tab bar, navigation, lists, forms,
sheets, menus, Swift Charts, MapKit), not a web page in a shell.

## Done
- Project, XcodeGen spec, and a Mac CI build that runs the tests.
- Logbook model that keeps every field the web app saves, so nothing is lost either way.
- Storage in the app's own folder; import and export of the web app's backup file.
- Decompression engine (ZHL-16C with gradient factors), oxygen clock, gas, residual nitrogen between dives, tested
  against the web app's numbers.
- Tab bar (Home, Dives, Add, Gear, More), dive list with search, dive detail with depth profile, gear list,
  units, theme, gradient factors.

## Next, in order
1. Dive detail in full: tabs (Overview, Deco, Gas, Rates, Details), extra metric charts, tissue chart, scrubbing.
2. Home: latest dive, insights, trends, "Your diving" tabs (Depths, Months, Locations), backup reminder.
3. Add and edit: dive form, gear form with service intervals and status (Overdue, Due soon, OK), suit ranges.
4. Gear: status meters, jump sections, default tag, past-dive backfill.
5. Importers: Subsurface XML, UDDF, CSV, Shearwater and Suunto exports.
6. Map: MapKit with the dives as pins.
7. Cloud sync with the same Supabase project and Google sign-in (native), same merge rules as the web app.
8. Accent colors, the app icon, launch screen, wordmark font.
9. Bluetooth download from the Teric (needs the device to test).
10. TestFlight, then the App Store: privacy policy and the "not for planning dives" statement.

## What cannot be checked from here
The code is written in a Linux container with no Swift compiler. The Mac CI run is the compiler and test runner.
Anything about how it looks and feels, and anything with Bluetooth, has to be tried on a phone.
