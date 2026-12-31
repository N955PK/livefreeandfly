# Slate: handoff for the next AI

Slate is a dive logbook for iPhone. This file covers how the app is built, the rules for working on it, what was
just built, and what comes next. Read it before changing anything.

## The project

- **Repository:** `N955PK/livefreeandfly`. The site is served by GitHub Pages at `livefreeandfly.org`.
- **The app:** one web app in `slate-ios/app/index.html`, with HTML, CSS, and JS all in that file. It also uses
  `sites.js`, `sites.json`, `teric.js`, and the files in `vendor/`.
- **The iPhone shell:** Capacitor, in `slate-ios/ios/App/App/`. The native plugins are Swift files:
  - `SlateInbox`: opening files, the share sheet, and the theme.
  - `SlateBLE`: dive computers over Bluetooth.
  - `SlateCloud`: iCloud sync of the logbook.
  - `SlateWhere`: the phone's location.
  - `SlatePublish`: Slate's public CloudKit database.

  Every plugin is registered in `SlateViewController.capacitorDidLoad`, which is in `SlateInbox.swift`. A new
  Swift file also needs four entries in `ios/App/App.xcodeproj/project.pbxproj`: a file reference, a build file, the
  group, and the Sources phase. Give it IDs that aren't already used in that file.
- **Public pages:** `/slate/` holds the landing page, `privacy.html`, `support.html`, and `dive/` (the public dive page).
  The App Store links to `/slate/`, `privacy.html`, and `support.html`, so they must stay live.
- **Storage key:** the logbook is saved in `localStorage` under `tidemark-v1`, and IndexedDB is used when available.
  The state object is `S`, with `S.dives`, `S.gear`, `S.sites`, and `S.settings`.
- **Building on a Mac:** `cd slate-ios && npm run sync`, then build in Xcode. Remind the owner to run `npm run sync`
  after any change to the web app.
- **Store submission:** `slate-ios/APP_STORE.md` has the listing, the privacy questionnaire, the reviewer notes, and
  the CloudKit setup.

## How to work

- **Git:**
  - Commit, then push straight to main every time:
    `git fetch -q origin main && git merge -q --no-edit origin/main && git push -q origin HEAD:main`.
  - Other people push to main too, so always merge. Never force-push or rewrite history.
  - Stage only the paths you changed by name (never `git add -A`).
  - Don't open a pull request unless asked.
- **Test, then push.** Read the results before pushing.
  - **Syntax:** from `slate-ios/app`, run
    `python3 -c "import re;s=open('index.html').read();open('/tmp/chk.js','w').write(re.findall(r'<script>([\s\S]*?)</script>',s)[-1])" && node --check /tmp/chk.js`
  - **Unit tests:** `node --test tools/sites.test.cjs`, where 20 tests pass.
  - **In a browser:** check UI changes with Playwright. Route a fake origin to the `app/` folder, then seed `localStorage`
    under `tidemark-v1` with **made-up** dives.
  - **Native features in the browser:** mock `window.Capacitor` with an init script, with
    `isNativePlatform: () => true` and `registerPlugin(name)` returning a fake plugin. Do this before the page
    loads. A hash change alone doesn't reload the page, so the mock won't apply.
  - **Swift:** there is no Swift compiler here, so say plainly that Swift changes are untested.
- **Privacy:**
  - Never commit the owner's real dive data.
  - Screenshots and examples use made-up data only.
  - Never send the owner's personal details to outside services.
  - Use `support@livefreeandfly.org` for support and email reports. Keep `support.html` live for the App Store.
- **Be careful, not fast.** Check every claim. Don't change more than was asked. Show screenshots of UI changes.
- **Plan large changes first:** for anything large, write a task list, and ask before choices that are the owner's to make.

## Design rules

These came from the owner's feedback during the build. Follow them unless the owner says otherwise.

**Writing**
- Use American spelling and the Oxford comma.
- Titles are plain words, like "Buddies", "Web link", or "Group dive". No jargon, no AI-sounding names, and no subtitles.
- No hint text, no walls of text, and no explaining the UI on screen. One short line is fine only when it carries
  real information, such as what a web link makes public.
- Toasts are short and have no final period. Buttons are verbs: "Make a link", "Share link", "Remove link", "Accept".
- In conversation, "green" means the accent color: `--accent`, `#087A75` in light mode and `#35D6C4` in dark mode.
- Dark mode must always work. Large-text mode can be ignored.

**Layout and behavior**
- **Consistency and minimalism come first.** Reuse the components that exist:
  - `.card`, `.opt` rows, `.gsec` sections with `h2.gh.eyebrow`, and `.btn`, `.btn.sm`, `.btn.primary`, and `.btn.danger`.
  - `.btn.sm` buttons in `.opt` rows are all 132px wide on purpose.
  - Pop-ups use `openPop`, dialogs use `tericDlg`, sheets use `openSheet`, and confirmations use `confirmBox`.
- **Pages and the header:** new pages follow the Glossary page. Register them in `route()`, `LEVEL`, `PAGETITLE`,
  `parentOf`, and the back button in `pageBar`. A searchable page puts its search in the pinned `logbar`, at the same
  size as other headers.
- **Help and explanations:** explanations belong in a `?` on the graph they explain. Use `helpQ(title, text)`, or the
  metric's `hint`. Don't add a `?` to tab menus or totals.
- **Help pop-ups:** a graph's `?` opens its explanation just below it. If the explanation won't fit above the tab bar,
  it opens from the bottom instead, and the page never scrolls to make room.
- **Animations:** the Trends profiles animate only when you arrive at Trends (not when you come back from a dive) or
  when you pick a year. Nothing animates again just because the page is drawn again.
- **Colors:**
  - Danger and emergency use coral, `var(--coral)`.
  - The emergency call button for where you are is red (`#C8372D`) and obvious.
- **Icons:** icons in buttons stay where they are now; an attempt to realign them was undone at the owner's request.
- **Storage:** storage is managed from one Manage button, which holds Delete all data.
- **Site sheet:** tapping a dive's title shows the site's information only, with no rename or change.
- **Splash screens:** in Turbo Snow and cabin, the splash is the page's own background color at the very top, so the
  status bar never changes color, and then it fades into the brand color.

**Privacy (part of the product)**
- The logbook stays on the device and in the person's own iCloud. Anything public is opt-in, one item at a time.
- A dive's web link never includes the site's location, notes, buddies, photos, or gear.
- Ask for permissions in context, when the person uses the feature, not at launch.
- Whenever data handling changes, update `slate/privacy.html`, `PrivacyInfo.xcprivacy`, the privacy note on the More
  page, and `APP_STORE.md`.

## What was just built (not yet run on a device)

**Phase 1: web links to dives.**
- **In the app:** on a dive, open the menu, then Share, then **Link**. Make a link saves the dive to Slate's public
  CloudKit database as a `Dive` record, named with a random 14-character id.
- **The page:** `livefreeandfly.org/slate/dive/#<id>` reads the record through CloudKit Web Services.
- **The code:** `pubJson`, `pubSave`, `pubDrop`, `pubShow`, and `pubHash` in `index.html`. The dive keeps
  `d.pub = {id, h, with}`.
- **Keeping it current:** the record is updated when its link is next opened after an edit.
- **Removal:** it's deleted when the link is removed, the dive is deleted, or all data is deleted. Undoing a deleted
  dive brings the dive back without its link.

**Phase 2: accounts, buddies, and group dives.**
- **Accounts:** the person's iCloud account is their Slate account, with no sign-up. A profile is a `Diver` record
  named `u.<username>`, with fields `name`, `username`, and `user` (the app-scoped iCloud id). `name` is the display name with the full name
  on a second line, kept only so search finds it and never shown. It's kept locally in
  `S.settings.me`.
- **Buddies:**
  - A request is a `Link` record named `b.<from>.<to>`. Two people are buddies once each has a link to the other.
  - The list is kept in `S.settings.buddies`, and dismissed requests in `S.settings.budNo`.
  - Each record notes which account made it. A link or dive counts only if that account is the one behind the
    username it names.
- **Group dives:**
  - A published dive's record carries `owner` and `start`: the dive's local clock time as minutes, from `startMin`.
  - The Web link dialog offers buddies' dives that started within 15 minutes of yours. Joining adds them to `d.pub.with`
    and puts the buddy on the dive.
  - The dive's Overview has a Group dive card (`grpCard` and `grpFill`) with every profile together, and the web
    page draws them too.
- **The plugin:** `SlatePublish` has `me`, `save` (where `create: true` fails with the code `taken`), `remove`,
  `lookup`, and `query`. It also has `publish`, kept for older versions of the web app.

## Next steps, in order

1. **Turn it on and test on devices.** The owner has to do this.
   - In Xcode, tick CloudKit under Signing & Capabilities, then iCloud.
   - In the CloudKit Console:
     - Create the `Dive`, `Diver`, and `Link` record types.
     - Mark the indexes Queryable as listed in `APP_STORE.md`.
     - Deploy the schema to Production.
   - Create an API token and put it in `TOKEN` in `slate/dive/index.html`.
   - Run `npm run sync`, then test with two iPhones on different iCloud accounts: make profiles, add each other, log
     the same dive, publish it on both, join it, and open the web page.
   - Fix whatever real CloudKit turns up. The plugin's error messages, the creator check, and the query predicates are
     the most likely trouble spots.
   - Also test `SlateWhere` (location) on a device. It has never been run.
2. **Update the App Store privacy answers** to Name, User ID, and Other User Content, as `APP_STORE.md` says.
3. **Phase 3: site conditions.** Recent visibility, temperature, current, and what people saw, reported by divers and
   shown on each site's page. It needs a new record type and moderation: report, hide, and the 24-hour rule in
   App Store guideline 1.2. Plan it and ask the owner before building.
4. **Phase 4, only if wanted: a feed.** Buddies' new published dives, then likes or comments, then push notifications
   (APNs, plus a small server function or CloudKit subscriptions). Each step adds moderation work. Don't add depth or
   air leaderboards, because they push people into unsafe diving.
5. **Smaller items:**
   - Open `livefreeandfly.org/slate/dive/` links in the app, using universal links. That needs Associated Domains and
     an `apple-app-site-association` file. The Team ID is in `project.pbxproj`.
   - A link preview image for each dive. GitHub Pages can't generate one per dive, so it needs a server or a static
     image.
   - The owner never answered whether to mention location on the welcome screen.

## Other projects in the same repository

- **cabin** (`/cabin/`): a house-sharing app on Supabase. Its logo is a house with two twisting wisps of smoke (design
  "B5"), and that same smoke is drawn in `house-mark.svg`, the header, the splash, and the icons.
- **Turbo Snow** (`/snow/`): ski forecasts. It runs inside cabin, and its back button uses cabin's `house-mark.svg`.
