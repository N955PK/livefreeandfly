# Slate for iPhone

The native SwiftUI version of Slate, the dive logbook in `../bottomtime/`. It reads and writes the same logbook
format, so a backup from the web app opens here and a backup from here opens in the web app.

## Open it in Xcode

```
brew install xcodegen      # once
cd slate-ios
xcodegen generate          # makes Slate.xcodeproj from project.yml
open Slate.xcodeproj
```

Signing is Automatic under team `R6P52BJ2K9`, the same as WingRock. Pick a phone or a simulator and press Run.
To use a project you already made in Xcode instead, delete its generated files and drag the `Slate/` folder in
(tick "Create groups"); add `SlateTests/` to a unit test target, and set the deployment target to iOS 17.

## Layout

```
project.yml                     XcodeGen spec
Slate/
  SlateApp.swift                the app and its theme
  Core/                         JSONValue (the logbook's own JSON), Models, Units, LogbookStore (file storage)
  Engine/                       Buhlmann.swift (ZHL-16C, CNS, OTU, gas) and Analysis.swift (a dive's profile worked out)
  UI/                           Root tab bar, Home, Dives, Dive detail, Gear, More
SlateTests/                     engine and model tests; Fixtures/engine.json comes from the web app
tools/make-fixtures.js          runs the web app's engine and writes the fixtures the Swift tests compare against
```

## Keeping it the same as the web app

`tools/make-fixtures.js` runs the web app's real engine on made-up dives and saves the results. `EngineTests`
checks that the Swift engine gives the same ceilings, gradient factors, oxygen clock, residual nitrogen, and gas
numbers. If the web engine changes, run `node tools/make-fixtures.js` and the tests show what moved.

The CI workflow `slate-ios.yml` builds the app and runs these tests on a Mac runner for every change here.

See `PLAN.md` for what is done and what comes next.
