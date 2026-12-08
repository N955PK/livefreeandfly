# Slate for iPhone

The web app in `../bottomtime/` (the design you know) inside a native iPhone shell, using Capacitor. The web app stays
the one source of truth: there is no second copy of the design to keep in step.

## Open it in Xcode (on a Mac)

```
git pull
cd slate-ios
npm install
npm run sync            # copies ../bottomtime into the app and updates the Xcode project
npm run open            # opens ios/App/App.xcworkspace or App.xcodeproj in Xcode
```

Pick your phone or a simulator and press Run. Every time the web app changes, run `npm run sync` again before running in Xcode.

After the first run from Xcode, one command updates the phone: `npm run phone` gets the latest code, rebuilds, installs it on
the connected iPhone, and opens it.

If you already made an empty project in Xcode and want to use it, it is easier to use this one: it already has the
icon, launch screen, portrait-only iPhone settings, and the Swift package set up. Delete the empty one.

## Signing with your own account

No team is saved in the project, so each Mac uses its own. The simplest way:

1. Xcode, Settings, Accounts: add your Apple ID (your Personal Team appears).
2. Run `bash scripts/set-team.sh YOURTEAMID`. The ten-character Team ID is shown in Xcode under Signing & Capabilities
   once you pick the team once, or in the Accounts list. It is saved only on this Mac (`ios/signing.local.xcconfig`).

Or just open the project, choose your Personal Team under Signing & Capabilities, and Xcode fills it in (that edits
`project.pbxproj`; do not commit that change). A free Personal Team installs on your own phone and lasts seven days
before it needs to be run again; the paid Developer Program gives year-long installs and TestFlight.

## What is here

```
package.json, capacitor.config.json     Capacitor settings (app id org.livefreeandfly.slate)
scripts/build-web.sh                    copies the web app and the bundled libraries into www/
ios/App/                                the Xcode project (iPhone only, portrait only, iOS 15 and later)
```

`www/` and `node_modules/` are made on your machine and not committed.

## Where it stands

- The app, icon, launch screen, and portrait iPhone settings are in place.
- Dives are kept in the app's own web storage, which iOS keeps for an installed app far more reliably than in Safari.
- The sign-in library and the database reader for Shearwater `.db` files ship inside the app, so both work offline.

## Not done yet

1. **Google sign-in and cloud sync.** Google's sign-in comes back to a web address, which an app does not own. It
   needs a return address for the app (`org.livefreeandfly.slate://`) added to the Supabase project's allowed
   redirects, and the Capacitor Browser and App plugins wired in.
2. **A saved copy outside web storage**, so a logbook survives even if iOS clears the app's web data.
3. **Share sheet and Files** for exports and backups, and **automatic backup** to a folder picked once (iCloud Drive, for one).
4. **Bluetooth download from the Teric** (needs the device to test).
5. TestFlight, then the App Store: privacy policy and the "not for planning dives" statement.

The CI workflow `.github/workflows/slate-ios.yml` builds this on a Mac runner for every change.

## Dive computers (Bluetooth)

More > Data > Dive computer downloads new dives over Bluetooth LE. `ios/App/App/SlateBLE.swift` only moves bytes and knows no
brand; the protocols and log formats are in the web app:

- `bottomtime/teric.js`: Shearwater (Teric, Perdix, Perdix AI, Perdix 2, Petrel 2, Petrel 3, Peregrine, Tern, NERD 2).
- `bottomtime/dc/core.js`: what every other reader shares, and the interface a reader is written to.
- `bottomtime/dc/*.js`, one file per family: Suunto (EON Steel, EON Core, D5), Scubapro (G2, G3, Aladin, Luna 2.0),
  Aqualung, Oceanic, and Sherwood (two readers), Mares, Heinrichs Weikamp OSTC, Ratio, Cressi, Divesoft, Deepblu,
  McLean, Oceans, Deep Six and its relatives, Halcyon, and Seac.

The protocols were worked out with libdivecomputer as the reference. Each reader has a test in `bottomtime/tools/dctest/`
that runs it against a simulated computer (`node bottomtime/tools/dctest/<name>.test.js`). None has yet been run against a
real computer: the first download from each brand may need adjustment, and the dialog's Details and Copy details show the
packet log for that. The Bluetooth service and characteristic choices in particular are not in libdivecomputer and are the
likeliest thing to need correcting.
