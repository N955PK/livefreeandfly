# Slate on iPhone, iPad, and Mac

**Status** · Proposed roadmap. The shipping target is still portrait iPhone. This plan combines the iPhone interface review with the iPad and desktop rollout. Check off work only after verification.

**First milestone** · Review Home, Tools, Log, and Map together at phone, split iPad, full iPad, and Mac widths. Use the same fictional logbook across all four. Show the current iPhone alongside the proposals so existing behavior stays easy to check.

## One app, five destinations

Keep Home, Log, Map, Tools, and Buddies in that order. Log is the logbook. Trends stays accessible from Home. Settings is a utility, not a sixth destination. Map keeps its prominent globe. Use Map for the page title, sidebar, and accessibility label, replacing the current wide label Explore. Add remains an action outside the five destinations. Preserve the beaver, typography, selectable accent, light and dark themes, interactive slates, profile fingerprints, and offline logbook.

Use one set of routes, content, components, and actions in `app/index.html`. Keep platform services behind native plugins. Adding iPad support should leave iPhone behavior intact except for separately approved improvements. Test iPhone changes independently of the new device targets.

| Shared behavior | Compact window | Wider window |
| --- | --- | --- |
| Navigation | Floating bottom menu. Increase contrast over photos, maps, and colored slates. Keep selection unmistakable on the globe and other tabs. | Collapsible sidebar with the same five destinations. Put Settings at the bottom. |
| Header | Add at the root or Back on details. Center the title. Put global Search and contextual actions on the right. Keep the Settings gear on Home. | Use the same actions in a toolbar. Avoid repeating controls already visible in the sidebar. |
| Search | The header magnifier searches Slate. A field in a list filters that list. Focus on opening, offer Clear, and dismiss the keyboard on Return. | Keep the same scopes. Command F focuses local search when available. Shift Command F opens global search. |
| Return and selection | Back returns to the originating screen and scroll position, including dives opened from a buddy. Reselecting an active root scrolls to the top. | Selecting a row updates its detail pane. Collapsing a pane preserves selection, scroll, filters, and the route back. |
| Input | No simultaneous page swipes and scrolling, map movement, or chart inspection. Keep the keyboard clear of controls and the home indicator clear of gestures. | Support touch, Pencil, mouse, trackpad, and keyboard where available. Hover, right-click, and dragging must have visible tap alternatives. |
| Feedback | Use subtle haptics for meaningful actions. Keep touch targets at least 44 pt and respect Reduce Motion. | Provide visible focus, keyboard traversal, and equivalent confirmation. Anchor popovers to the control and center dialogs in the active window. |

Treat widths as **starting points in CSS pixels**. Measure the current window, including Split View and Stage Manager. Slate already has sidebar and map rules at 860 px. Audit those together before moving the breakpoint.

| Width | Proposed layout |
| --- | --- |
| Below 700 | Compact menu, one content column, and drill-down details. |
| 700 to 999 | Collapsible compact sidebar. Show two columns only where both remain usable. |
| 1,000 to 1,299 | Sidebar and two content panes for lists and details. |
| 1,300 and above | Expanded sidebar and wider charts, maps, and detail panes. Constrain reading width. |

A narrow Mac window can use compact content while retaining menus and keyboard controls. Resize and rotate during editing without losing drafts, map position, or chart inspection. Keep iPhone portrait support. Enable both orientations on iPad.

## Screen decisions and review priorities

The following are design proposals. Review the first four screens together before changing their navigation.

1. **Tools.** Seven full slates put Emergency at the end of a long scroll. Try two rows of three shortcuts for Critters, Conditions, Planner, Gear, Sites, and Cards. Put a clearly visible coral Emergency action immediately below, reachable without scrolling on a typical phone. Keep local emergency calls red. Retain the interactive slates below. On wide screens, fit the same shortcuts above a grid. Test whether duplicating the shortcuts and slates costs too much space before adopting this layout.
2. **Log.** Keep row height and miniature profiles. Add a filter control beside local search for destination, year, buddy, dive type, and equipment. Keep the existing location action reachable. Test sticky month headings, a discreet photo indicator, and long-press or right-click actions for Edit, Share, Duplicate, and Select. Keep selection circles and explicit delete confirmation. A duplicate starts unpublished. On wide screens, keep the list beside the selected dive, support arrow navigation and Shift or Command selection, and accept dropped photos.
3. **Detail pages.** Use the critter page as the reference for heading hierarchy, photo treatment, section spacing, readable paragraphs, and expandable supporting information. Apply the same spacing rules to sites, equipment, buddy profiles, cards, and dive details. Keep warnings visible when explanations are collapsed. Reuse existing controls and avoid adding explanatory subtitles.
4. **Home.** Keep Latest Dive first when dives exist. Preserve onboarding, dismissed prompts, and empty states. Let people reorder the remaining slates. Test a stable space for conditions, gear reminders, and upcoming plans before a dive, surface interval and flight status afterward, and trends or history between trips. Never silently rearrange a custom order. On wider screens, give Latest Dive the leading position in a grid with summary, map, and Trends.
5. **Dive overview.** Keep the depth profile central. Test a photo strip, tappable summary values that open matching plots, compact equipment details, consistent notes, buddies, and sightings, and previous or next dive controls. Preserve legends, decompression bars, full-screen comparisons, and synchronized cursors. Add pointer inspection and wheel or trackpad zoom without accidentally switching dives.
6. **Navigation polish.** Check all five destinations against the shared rules above, including badge visibility, tab contrast, search scope, and return paths. Keep Add and emergency actions easy to find.
7. **Optional Apple features.** Evaluate widgets for the latest dive, totals, and flight status, Live Activities for computer transfers, local Spotlight indexing, and shortcuts for imports, cards, and Conditions. Check device support, data freshness, lock-screen privacy, and permissions first. A Live Activity cannot guarantee a Bluetooth transfer will continue with Slate closed. Keep the foreground warning when needed.

### Other large-screen layouts

| Screen | Wide layout and behavior to preserve |
| --- | --- |
| Map | Fill available space with the map. Replace the pull-up sheet with a collapsible site panel. Closing a site preserves the camera and returns to the destination. |
| Conditions | Put forecast and map beside each other. Share site selection, time, legend, and forecast units across both. |
| Trends | Show related charts together. Keep time ranges and inspection points aligned when comparable. |
| Buddies | Place the buddy list alongside feed or profile details. Preserve request badges, privacy controls, and the return path from shared dives. |
| Critters and Sites | Pair a searchable gallery or list with the selected detail. Keep bookmarks, sources, and offline content accessible. |
| Gear and Cards | Pair equipment lists with service details. Keep certifications and insurance separate. Only certifications appear on the Tools card stack. |
| Planner | Keep editable inputs beside the profile and results. Preserve saved plans and PDF export. |
| Settings | Pair categories and controls. Preserve the same names, grouping, defaults, and privacy choices on every device. |

## Engineering and release order

### 1. Establish the baseline and prove platform support

- [ ] Capture iPhone reference screens with fictional data, including small screens, long names, empty states, and dark mode. Review the four milestone mockups and decide on shortcuts, customization, and sidebar behavior.
- [ ] Evaluate a universal iPhone and iPad target. Audit the current device family, orientations, scene handling, safe areas, launch assets, and resizing. Start with a single resizable window.
- [ ] Prototype Mac Catalyst with the current Capacitor version and Swift plugins. Compare a dedicated macOS shell sharing the same web app if compatibility or native interaction falls short. Record the decision before committing to a Mac distribution route.
- [ ] On physical devices, check iCloud documents, CloudKit, encrypted feed access, notifications, Bluetooth downloads, location, maps, Photos, Files, sharing, and PDF printing. Document unsupported capabilities and offer working alternatives such as file import.

### 2. Protect the logbook before cross-device testing

- [ ] Audit the current iCloud merge of dives, gear, sites, bookmarks, certifications, deletions, and duplicate imports. Verify exactly what happens to profiles, notes, dive photos, insurance images, and saved plans. Preserve existing backups and test migration from an earlier release.
- [ ] Keep private logbook data local and in the owner's iCloud. Verify the same account restores the existing profile, buddy connections, and encrypted feed access. Preserve opt-in sharing and retroactive privacy changes. Check account changes and sign-out for stale data.
- [ ] Propose syncing units, dive preferences, and privacy choices. Keep window layout, system permissions, notification authorization, and offline downloads device-specific. Decide whether custom slate order follows the account before implementing it.
- [ ] Test initial restore, a new empty device, delayed photo downloads, simultaneous edits, offline changes, deletions, reconnection, and foreground refresh. An empty install must never overwrite an existing logbook. Detect conflicting edits and preserve a recoverable copy before resolving them.
- [ ] If data handling changes, update the privacy page, privacy manifest, in-app privacy note, and App Store disclosures together.

### 3. Build shared layouts, then adapt each screen

- [ ] Establish shared spacing, navigation, search, dialogs, and input handling. Consolidate the existing wide CSS rules. Verify the iPhone baseline before introducing approved phone changes.
- [ ] Build Home and Tools together, then Log and dive details, followed by Map and Conditions. Check compact and wide layouts in each change. Complete the remaining screens using the table above.
- [ ] Add Mac menus, Finder imports, photo drops, contextual actions, native printing, and PDF saving. Use Command 1 through 5 for destinations, Command N for a dive, Command I for import, Command E for edit, Command P for print, Command comma for Settings, and Escape to dismiss. Respect native text editing and focused controls.

### 4. Verify and release

- [ ] Run JavaScript syntax checks, the existing unit suite, and the web build. Exercise compact and wide layouts in Playwright with fictional dives and native mocks. Check immediately above and below each layout threshold.
- [ ] Run `npm run sync` from `slate-ios` before Xcode validation. Test iPhone, iPad portrait and landscape, narrow multitasking, and Mac window resizing. Verify VoiceOver, keyboard focus, dark mode, large libraries, offline use, and real device transfers.
- [ ] Walk through one complete trip across devices. Import on iPhone, review and annotate on iPad, export on Mac, and verify the original phone reflects the edits once, including photos. Repeat offline and reconnect.
- [ ] Keep iPhone distribution working. Release an iPad TestFlight beta first, then a Mac beta after compatibility and sync checks pass. Prepare platform icons, launch assets, screenshots, support instructions, privacy answers, and review notes. Keep the proposed Apple rollout free.
- [ ] Revisit optional Apple integrations after the core experience is stable. Defer Windows and browser distribution until there is a separate plan for private data access, offline storage, and native feature gaps.

The earlier estimate of 21 to 38 development days covered the initial platform expansion. Re-estimate after the Mac prototype, sync audit, and iPhone design review. Optional integrations and broader desktop support are outside that estimate.
