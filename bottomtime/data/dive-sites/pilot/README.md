# Slate six-destination dive-site pilot

Compiled 9 December 2026. Phase-1 data review deliverable; not yet imported into the app.

**289 main source records**, **96 review candidates**, **30 excluded records**. These are not verified unique-site counts. Some main records still have identity overlaps to review; inspect `review_status` and `review_ids`. No position is field-verified, and automatic logbook placement is disabled for every record.

| Destination | Main records | Candidates | Excluded |
|---|---:|---:|---:|
| Monterey | 4 | 1 | 2 |
| Catalina | 4 | 0 | 0 |
| Curaçao | 66 | 12 | 9 |
| Bonaire | 104 | 55 | 0 |
| Grand Cayman | 62 | 9 | 0 |
| Cozumel | 49 | 19 | 19 |
| Total | 289 | 96 | 30 |

**California coverage is preliminary.** Monterey includes Rock Ridge, Shale Island, Strawberry Fields and Local’s Ledge. Catalina includes Avalon Dive Park, Johnson’s Rocks, White Rocks and Long Point. Missing sites are coverage gaps, not evidence that a site does not exist.

## Deliverables

- [sites.csv](sites.csv) and [sites.geojson](sites.geojson): names, coordinates, aliases, source links, coordinate roles and review status. GeoJSON carries additional provenance.
- [candidates.csv](candidates.csv) and [candidates.geojson](candidates.geojson): possible duplicate identities, competing coordinates and generic features held for review.
- [excluded.csv](excluded.csv): businesses, unnamed/excluded upstream features and mainland results outside Cozumel's scope.
- [review-queue.json](review-queue.json): 111 review items; a record may appear in several tasks.
- [resources.json](resources.json): regional map/explanation links, including STINAPA, Cayman DoE and OpenDiveSites. No map artwork is bundled.
- [sources.json](sources.json): URLs, publisher/license evidence, original-response hashes, snapshot hashes and transformations.
- [coverage.json](coverage.json): machine-readable counts.
- [california.json](california.json): individually transcribed facts and original coordinate strings.
- [../dive-sites.csv](../dive-sites.csv): the editable master list of every site and destination the app shows.
- [released.json](released.json): held records released into the app on 2026-12-09 because a Wikipedia/Wikivoyage/Wikidata coordinate places them at the same feature (a plausibility check, not independent verification).
- [wikimedia.json](wikimedia.json): individually transcribed names and published coordinates from Wikipedia/Wikivoyage, each with its captured revision link. Facts only; article text, maps and media are link-only.
- [spot-checks.json](spot-checks.json): five targeted Grand Cayman discrepancies against the official January 2023 mooring map.
- `raw/`: regional factual snapshots used by the build. OpenDiveMap narrative/media were removed; these are documented projections, not byte-identical full responses.

## Sources and license

The main catalog contains 254 OpenDiveMap records, 28 OSM records from Scuba Guide's OSM extract, and seven individually transcribed California references.

The database compilation is offered under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Credit **OpenDiveMap contributors**, **© OpenStreetMap contributors**, **Scuba Guide** for the extract, and the individual factual references. This license does not license linked articles, drawings or photographs.

- [OpenDiveMap](https://opendivemap.com/about) publishes its database as ODbL. Per user direction, this pilot relies on that license and credits OpenDiveMap directly. Upstream tags are retained for traceability; SSI permission is not an inclusion prerequisite. Descriptions and media are omitted.
- [Scuba Guide's OSM download](https://scuba.guide/spots) is explicitly ODbL and retains OSM IDs, versions, timestamps and tags. Its snapshot dates to 16 November 2026. Its “duplicate” flag can mean a duplicate of its own editorial article; that alone does not exclude a record from Slate.
- California Diving News supplied individual coordinate facts. Its articles remain all rights reserved. Only factual names/positions and original links were transcribed; no source article license is asserted and no prose/artwork was copied.
- OpenDiveSites' API reports CC BY-NC-SA 4.0. Its material is link-only in this pilot, not adapted or included in the database.

No source guarantees completeness, surveyed precision or current access conditions.

## Coordinate interpretation

GeoJSON uses `[longitude, latitude]`; CSV has separate columns. Unknown accuracy stays null/empty. A `source_site_point` has an unconfirmed physical role. OSM ways/relations in the extract are representative points, not original boundaries. Long Point's position is an **anchorage**. Local’s Ledge's second high point is retained in `additional_positions`, not counted as a second site.

The seven California references do not state their datum. Numeric positions are **assumed WGS84 for preview**, without transformation or a precision guarantee. Both exports preserve `datum_assumption=WGS84_assumed_not_transformed`, the original coordinate string and `published_datum_unconfirmed`. Generic GeoJSON viewers will ignore those flags and plot the values; verify the datum before precision-dependent use.

The Cozumel query rectangle included Playa del Carmen. The build uses a documented island/reef envelope to exclude mainland results; this is not a legal or marine-park boundary. Repeated names such as Palancar Gardens and Santa Rosa Wall retain competing positions as candidates rather than being averaged.

Bonnie’s Arch, North West Point, Orange Canyon, Easy Street and Wild Hammer differ substantially from same-named moorings in the [official January 2023 west-side map](https://doe.ky/wp-content/uploads/2023/01/Grand-Cayman-WEST.pdf). These records are candidates with reference positions and measured separation. Moorings are not silently substituted for underwater features. This targeted check is not a random accuracy sample.

Nearby/similarly named records generate review tasks. Extra OSM records within 80 m of another record are held as candidates, not merged: distinct features can be close together. Fuzzy names route review only. Source-based IDs remain stable. No private logs were read or changed.

## Rebuild and validation

From the repository root, using Python 3 with no third-party packages:

```sh
python3 bottomtime/tools/build_dive_site_pilot.py
python3 bottomtime/tools/test_dive_site_pilot.py
```

The build checks snapshot hashes, complete pagination, unique IDs, finite coordinate ranges, attribution and all-six-region inclusion. Five regression tests cover coordinate conversion, name distinctions/cleanup, mainland exclusion, distance calculation, and quarantining known conflicts with datum metadata retained in CSV. The build is deterministic from the checked-in snapshots. Refresh URLs are recorded in the manifest; refreshing requires repeating the source/count/conflict checks.

Public Overpass services were unavailable during collection; the OSM source is therefore an indirect older extract. California coverage, coordinate conflicts and likely duplicate identities need further curation. Slate’s Explore and matching integration now bundles only the `published_unverified` references, preserves original logbook entries and requires confirmation for every association. The bundle is built from the editable `bottomtime/data/dive-sites/dive-sites.csv` (edit rows, add rows, or put `yes` in `remove`); rebuild it with `python3 bottomtime/tools/build_app_sites.py`, which also appends any new pilot records to the CSV; run `node --test bottomtime/tools/sites.test.cjs` for integration checks. Rich guide formatting remains a later milestone.
