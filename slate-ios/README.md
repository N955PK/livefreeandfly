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

Pick your phone or a simulator and press Run. Signing is Automatic under team `R6P52BJ2K9`, the same as WingRock.
Every time the web app changes, run `npm run sync` again before running in Xcode.

If you already made an empty project in Xcode and want to use it, it is easier to use this one: it already has the
icon, launch screen, portrait-only iPhone settings, and the Swift package set up. Delete the empty one.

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
3. **Share sheet and Files** for exports and backups.
4. **Bluetooth download from the Teric** (needs the device to test).
5. TestFlight, then the App Store: privacy policy and the "not for planning dives" statement.

The CI workflow `.github/workflows/slate-ios.yml` builds this on a Mac runner for every change.
