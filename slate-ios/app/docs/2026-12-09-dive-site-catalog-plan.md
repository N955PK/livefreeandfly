# Slate public dive-site catalog: research and proposed plan

Research date: 9 December 2026. Phase-1 pilot executed; see [pilot deliverable](../data/dive-sites/pilot/README.md). No app import or product integration has been performed. Source-specific research and coordinate examples are in [the companion research note](../../slate-ios/docs/dive-site-sources-research.md).

## Recommendation

Build a downloadable, versioned, openly licensed catalog of dive-site identities and locations, used by Slate for both private logbook matching and public destination exploration. Seed it with OpenStreetMap, add vetted regional sources, and enrich it with independently attributed guides and map links. Keep the public catalog separate from private dive records. Public availability is not evidence of permission to republish a database, text, or artwork.

Treat completeness as a measurable, ongoing curation effort, not a property of the first import. Measure regional coverage, coordinate quality, aliases, matching quality, and guide coverage separately. Do not promise an exhaustive worldwide list or surveyed accuracy.

## Existing app and implications

- `bottomtime/index.html` is the shared web implementation; `slate-ios` wraps it with Capacitor. The work should primarily land in `bottomtime`, then be bundled for iPhone.
- `GAZ` is a destination gazetteer. `siteGeo()` prefers supplied coordinates, then uses regex matches against site/place names. For example, generic “blue hole” matches Lighthouse Reef, Belize, without requiring Belize context.
- `mapData()` borrows a located dive's position within six days. That can support an approximate trip view, but cannot establish the precise site of another dive.
- Groups currently use labels and coordinates rounded to two decimal places. Use canonical site IDs for identity; screen-space clustering should be independent of identity.
- `viewMap()` currently requires logged dives. Explore must work for someone with an empty logbook.
- UDDF export currently groups sites by name. Catalog IDs and geographic context must distinguish unrelated sites with identical names, while keeping old imports and exports compatible.
- The existing map uses Natural Earth coastlines and a custom globe/flat renderer. Start by reusing it for discovery; assess detailed shoreline/road rendering separately before promising navigation-grade local maps.
- Turbo Snow already adapts provider data into a common model (`avcanForecast()`), renders consistent sections with source and issue/expiry information (`drawAvalanche()`), and saves offline bundles. Reuse that architectural pattern for dive guides, with per-source content permissions.

## Source shortlist

| Source | Value | Proposed treatment |
|---|---|---|
| [OpenStreetMap diving tags](https://wiki.openstreetmap.org/wiki/Tag:sport%3Dscuba_diving) and [license](https://www.openstreetmap.org/copyright) | Global community map; structured names, coordinates, tags, stable source IDs | Primary seed. ODbL attribution/share-alike obligations; classify actual dive sites separately from shops, schools, and clubs. Preserve original geometries. |
| [Wikidata data access](https://www.wikidata.org/wiki/Wikidata:Data_access) | CC0 structured entities, aliases, coordinates, language labels | Supplement identities and aliases; do not assume a complete dive-site catalog or treat every wreck as a dive site. |
| [Wikivoyage Cape Peninsula/False Bay](https://en.wikivoyage.org/wiki/Diving_the_Cape_Peninsula_and_False_Bay/Dive_sites) | Particularly rich site descriptions, positions, local aliases, access notes, and underwater maps | Future enrichment candidate outside the selected pilot. Keep CC BY-SA text with attribution, revision and adaptation notices; inspect each media file's license separately. |
| [NPS Biscayne mooring buoys](https://www.nps.gov/bisc/planyourvisit/mooring-buoy-locations.htm) | Named reef/wreck moorings and coordinates | Future regional source outside the selected pilot. Model each buoy as an access/mooring point associated with a site; check source datum and government/third-party credits. |
| [Florida FWC artificial reefs](https://myfwc.com/fishing/saltwater/artificial-reefs/locate/) | Downloadable deployment records and positional quality information | Regional supplement after terms review. Deployments are not automatically distinct recreational dive sites; filter and group deliberately. |
| [OpenDiveMap](https://opendivemap.com/) and [API docs](https://opendivemap.com/docs) | Advertises 3,123 sites in 59 countries, ODbL, GeoJSON, typed fields and edit history | Promising candidate only. Counts are publisher claims, not measured coverage. Live export was not verified; linked GitHub organization had no public repositories during research. Test availability, pagination, provenance and overlap before adopting. |
| [STINAPA Bonaire](https://stinapabonaire.org/rules-and-regulations/diving/) and [park map](https://stinapabonaire.org/wp-content/uploads/2019/01/STINAPA-BNMP-A3-folder-11-12-18-Internet-compressed.pdf) | Local official site names/numbers, park context, access information | Link to official map and current notices. The older map is not evidence of current access or closure status. Verify permission before reproducing map artwork. |
| [ScubaTerra API](https://www.scubaterra.com/developers) | Advertises 13,000+ sites, structured details and aliases | Optional commercial comparison, not the open foundation. Published production pricing is $1,000/year and cache refresh/discard interval is 30 days; API access does not establish redistribution rights. |
| [The Dive API](https://thediveapi.com/) | Advertises 17,000 sites with text/GPS search | Optional evaluation. No open redistribution grant established in this research. |
| [PADI dive-site pages](https://www.padi.com/dive-site/united-states-of-america-usa/spiegel-grove/), local operators and directories | Useful guides, local naming, drawings and explanations | Source links and potential permission partnerships, not default bulk imports. |

[OpenDeepMap](https://opendeepmap.com/) advertises ODbL data but this research found a descriptive landing page, not a verified downloadable dataset. [Diving World Map](https://divingworldmap.com/en/faq) says its locations are OSM-derived: importing it as well as OSM would not constitute independent corroboration. Diveboard and dive.site were considered, but a current full-catalog open redistribution grant was not established. Exclude them from the initial import until that is resolved.

Restrictions are concrete: [DiveGrade's API rules](https://divegrade.com/developers) prohibit bulk copying and building another site database. [Divers Guide](https://www.divers-guide.com/en/news/distribution-of-our-dive-maps-is-illegal) explicitly objects to redistribution of its maps and other content without permission. Reformatting a page does not itself supply permission.

## Approaches considered

1. **Open catalog plus regional curation — recommended.** Downloadable, inspectable and usable offline. Requires deliberate deduplication, attribution and ongoing corrections.
2. **Commercial API first.** Could provide breadth sooner, but creates ongoing dependence and may prevent open exports or permanent offline copies. Assess only as a separately licensed supplement.
3. **Hand-curated destinations only.** Strong regional detail, but slow global expansion and limited long-tail logbook matching. Use this method to improve priority regions within option 1.

These are proposed choices, not user-approved decisions.

## What “precise” should mean

Keep identity, coordinate semantics and confidence separate. A site may have an underwater feature position, area polygon, shore entry, boat mooring, and parking location. Store them as related features, not competing coordinates for one generic pin. Preserve source coordinate strings, CRS/datum, transformation method, stated uncertainty and source date. Never infer accuracy from decimal places, average conflicting locations, or silently convert an area centroid into an exact dive position.

A useful observed conflict: PADI's Spiegel Grove page publishes `25.04000, -80.18000`; the [NOAA 2014 mooring list](https://nmsfloridakeys.blob.core.windows.net/floridakeys-prod/media/archive/mbuoy/mooringbuoy20140228.pdf) lists Spiegel Grove Wreck at `25°03.995′, 80°18.806′` (north/west in this region). Those describe different source records and require review; neither is validated merely by having many digits. The NOAA list is historical and itself cautions that positions may be inaccurate. Do not use this comparison as a current corrected position.

Suggested display states: source position, locally reviewed, approximate area, conflicting sources. A location can be confidently matched by name while its exact position remains uncertain.

## Catalog structure

- **Site:** stable Slate ID, canonical/local name, language-tagged aliases, country/region/destination, feature type, parent area, related source IDs, lifecycle state and redirects after merges.
- **Locations:** separate typed point/area features; coordinates, source datum, uncertainty when known, publication/retrieval dates and evidence.
- **Assertions:** per-field source URL/ID, source revision, license, attribution, retrieved date, review state. Keep alternative values when sources conflict.
- **Guides:** concise overview, access, entry/exit, underwater layout, depth context, typical conditions, restrictions and external maps; field-level evidence and freshness.
- **Media:** original page and asset URLs, creator, license/version, allowed uses, caption and source date. Link-only is a valid state.
- **Private dive association:** original entered name and original coordinates, chosen site ID, match method/status and catalog version. User edits win; public catalog updates never silently overwrite private observations.

Proposed data packaging: source manifests and raw snapshots where permitted; reproducible normalization; versioned GeoJSON/CSV exports; a compact global names/coordinates index and downloadable regional detail packs for Slate. Choose the combined database license after checking compatibility of the actual inputs; ODbL is the likely core license if OSM-derived. Keep separately licensed narrative/media assets explicit. Do not assume ODbL data requires relicensing unrelated app code or private logs.

## Logbook matching

1. Preserve original imported names and coordinates. Respect explicit prior selections.
2. Match normalized names and known aliases within geographic context; preserve original spelling for display. Normalize accents, punctuation, whitespace and common abbreviations without discarding distinguishing numbers or directional words.
3. Use country/destination, supplied GPS and independently established trip context to rank candidates. A nearby dive in time is context, not proof of the same site.
4. Offer fuzzy matches as suggestions. “Blue Hole,” “Aquarium” or “Shark Point” without geography must remain ambiguous.
5. Initially require confirmation for proposed associations; enable automatic placement only for a tested high-confidence tier. Show alternatives and support undo and batch review by trip.
6. Keep the old gazetteer as an explicitly approximate fallback. Do not publish those inferred positions as catalog facts.

## Destination exploration and guides

Add Explore alongside My Dives. Support destination/site search, clustered pins, shore/boat and reef/wreck filters where supported, saved sites, and offline regional packs. Pins must distinguish sites, entry points and approximate areas. Missing metadata should remain unknown rather than becoming guessed filter values.

Proposed card content order: site name and local aliases; destination and location quality; map and entry/feature markers; overview; access and entry/exit; underwater layout; source maps/guides; dated restrictions/notices; attribution and correction action. This follows Turbo Snow's normalized sections and visible provenance, without assuming dive guides are live forecasts.

For openly licensed guides, adapt into Slate's typography and section structure, retaining qualifications and credit. For other guides, provide well-labeled original links until permission is obtained. Keep maps legible with zoom and captions. Never invent a site map from a name, infer bathymetry from a sketch, or remove qualifiers from access/current guidance. Save static guides offline where allowed; show dated notices as stale rather than as current authorization to dive.

## Execution phases and review gates

### 1. Source audit and pilot dataset

The user-selected pilot destinations are Monterey, Catalina, Curaçao, Bonaire, Grand Cayman, and Cozumel. Treat each as a separate coverage area and include all six in the first reviewable release.

Create source manifests with actual license text/URLs, attribution, export method, coverage and refresh policy. Audit OSM coverage in each destination, then investigate regional park/government sources, openly licensed guides, and local map links. Use STINAPA as an existing Bonaire reference; source coverage and reuse rights for the other destinations still need region-specific verification. Attempt OpenDiveMap export and measure overlap before deciding whether it adds value. NPS/FWC and Cape Town Wikivoyage remain useful research examples and future expansion candidates, not pilot destinations.

Deliver a reviewable CSV/GeoJSON of roughly 200–500 eligible records across the six destinations, source inventory, conflict queue and coverage report broken down by destination. This is a total target, not a per-destination quota; report source gaps explicitly rather than filling them with unverified positions. Count actual accepted sites, related buoys and excluded records separately. Every accepted coordinate must have provenance and declared semantics or an explicit unknown status. Do not inflate the count with shops, duplicate imports or every deployment object.

### 2. Reproducible catalog and validation

Implement adapters and normalization with deterministic IDs/source crosswalks. Validate coordinate range/order, CRS conversion, duplicate identities, same-name distant sites, nearby distinct sites, deleted/merged records, and source independence. Treat land positions as review signals since shore entries and quarries are legitimate. Publish tagged releases, attribution, downloadable exports and documented corrections. Large imports should run outside the app; do not make public Overpass endpoints a live per-user dependency.

### 3. Private logbook integration

Build local matching and a trip review interface; migrate associations non-destructively; update map grouping and UDDF identity handling. Create a labeled evaluation set covering aliases, accents, ambiguous names, missing geography, adjacent sites, conflicting coordinates and repeated imports. Report precision and recall separately. Proposed release gate for automatic matches: at least 99% precision on a representative held-out set, with sample size reported and zero automatic placements for known ambiguous fixtures. If not met, ship suggestions only.

### 4. Explore and offline packs

Enable exploration with no logged dives; clustered sites and detail cards; regional downloads and clear missing/offline states. Measure startup, search latency, memory and pack size on a real iPhone. Confirm that catalog updates, interrupted downloads and removals cannot erase personal logs. Retain the existing globe unless the pilot demonstrates a concrete need for another renderer; separately license any detailed basemap or tiles.

### 5. Rich guides and public contributions

Adapt 20–30 clearly licensed guides/maps first and review them against originals for attribution, lost caveats and correct site association. Add corrections with evidence, review queues and version history. Require explicit opt-in for public contributions; private logbooks never become public source data automatically. Expand region by region using a published coverage dashboard and reproducible releases. Schedule refresh jobs only during implementation after their cadence and hosting are agreed.

## Decisions remaining before implementation

The main decision is whether the catalog itself must be openly redistributable, or whether free-to-browse content inside Slate is sufficient. This proposal interprets “go-to open source” as an openly redistributable catalog and recommends that route. The pilot destinations are confirmed: Monterey, Catalina, Curaçao, Bonaire, Grand Cayman, and Cozumel. Whether to contribute corrections upstream to OSM as well as maintaining Slate's own richer site model remains open. No provider outreach, purchases, scheduled jobs, imports or product changes were made during this research.
