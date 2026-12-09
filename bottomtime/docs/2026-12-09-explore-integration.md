# Slate Explore and site matching implementation

User approved integration on 9 December 2026, with the existing app's visual design preserved.

## Design

Keep Map as a Home subpage with a My dives / Explore switch. Reuse the globe/flat renderer, clustered pins, teal accent, segmented controls, cards and bottom sheets. Add Explore entry points to the empty logbook and More; no new primary navigation tab. Explore has destination and name search, results, and source-linked site details. Hide all needs-review records and candidates; label published coordinates as unverified. Bundle the eligible pilot with the iPhone app for offline use; website fetch failures have a retry state.

For existing dives, a Location card opens a site-search sheet ranked using name/aliases and destination context. All choices require explicit confirmation. Store a separate confirmed site association; never overwrite original site text, place or GPS. Explicit user/import GPS takes map precedence. Removing the association restores the prior inferred view. Preserve associations in JSON backups/cloud data, distinguish canonical sites in map grouping and UDDF export, and invalidate associations if the user edits the site/place text.

## Implementation plan

- [x] Build a compact eligible catalog and a dependency-free `sites.js` model for validation, search, ranked suggestions, confirmed associations and export identity. Test ambiguity, accents, coordinates, review exclusions and preservation of original fields with Node's test runner.
- [x] Extend Map/empty state/More and dive details using existing classes and sheets. Reuse map groups with site counts; retain My dives replay behavior. Add error/empty states, source links, confirmation and removal.
- [x] Bundle `sites.js` and `sites.json` in the existing iPhone build script. Verify packaging and persistence/export behavior.
- [x] Inspect the app in-browser at desktop and phone dimensions, light/dark themes, empty logbook and matched dive flows. Run regression tests and an independent review.

## Execution decisions

- Worktree creation was sandbox-blocked; changes stay in the shared checkout, avoiding unrelated modified files.
- No automatic placement is enabled. Trip time alone does not disambiguate a site.
- Catalog coordinates are a separate association snapshot, not a replacement for observed GPS or original logbook labels.
- The existing renderer remains in use; this is discovery and logbook organization, not navigational mapping.

## Verification and handoff

The app bundles 196 eligible references across the six pilot destinations. All unresolved records stay outside the bundle. Rebuild with `python3 bottomtime/tools/build_app_sites.py` after rebuilding/reviewing the pilot.

Nine Node tests cover catalog filtering, accent/alias lookup, contextual suggestions, reversible associations, safe links, map cache invalidation, GPS precedence, avoiding trip-based borrowing of confirmed sites, UDDF same-name identity, and loading retry/concurrency. The five pilot tests pass. Inline JavaScript parses and the iPhone web bundle builds successfully.

Browser checks exercised empty-logbook Explore, destination filtering, an empty search, site/source sheets, a local test dive, name suggestions, explicit confirmation, persistence across reload and removal. Light mode and dark mode were inspected, including a 390-pixel phone viewport and 1280-pixel desktop viewport. No browser console errors were observed. Native iPhone interaction and iCloud sync were not exercised; associations use the existing serialized dive data and save/sync path.

Independent review found a stale pin-label cache when filtering results. A failing regression test reproduced it; invalidating the cache on catalog refresh fixed it and the suite passed.

Ruling: UDDF geography keeps original recorded coordinates; confirmed associations travel in Slate's existing application-data block. This preserves lossless reimport rather than turning a catalog reference into recorded GPS. Sites are keyed by name/place/coordinates/association ID so same-name destinations do not collapse.

Changes remain local and uncommitted in the existing checkout. No deployment or native project synchronization was performed. Richly formatted guide content and further coordinate curation remain separate follow-up work.
