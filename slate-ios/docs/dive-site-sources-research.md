# Public dive-site source research

Researched 2026-12-09. This is source research and an import recommendation, not an imported catalog or a claim of complete global coverage.

## Recommended source stack

Use OSM as a reproducible global seed, curated government datasets for regional detail, Wikidata for identity enrichment, and Wikivoyage/Commons for licensed descriptions and maps. Keep each upstream record and its license separate from Slate's resolved site identity. Measure coverage after extraction; no verified worldwide count was established here.

| Source | Verified content and access | Rights and quality | Proposed use |
| --- | --- | --- | --- |
| [OpenStreetMap diving tags](https://wiki.openstreetmap.org/wiki/Tag:sport%3Dscuba_diving) | Dive spots can use `scuba_diving:divespot=yes` with a physical feature; `sport=scuba_diving` also appears on shops, clubs and centers. Names, entry and depth fields are documented. | Community geometry, variable completeness. The documentation itself flags some tagging guidance as contentious. | Global seed with explicit classification; exclude service businesses and preserve physical geometry. |
| [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) | Read-only tag/geographic extraction; JSON and geometry available. Regional extracts are another documented route. | Public servers can overload; they are not an unlimited production backend. | Scheduled ingestion into Slate-owned snapshots; regional batches initially, extracts at scale. |
| [OSM license](https://www.openstreetmap.org/copyright) | Downloaded OSM data is ODbL. | Attribution and share-alike obligations apply. OSM's open data does not imply unlimited free map API/tile service. | Publish derived catalog with appropriate attribution/license; select map hosting separately. |
| [Wikivoyage SS Lusitania guide](https://en.wikivoyage.org/wiki/Diving_the_Cape_Peninsula_and_False_Bay/SS_Lusitania) | Named wreck, alias “The Lusi,” explicit Position section, subsidiary features, maps and access explanation. | [Text is CC BY-SA 4.0; images have individual licenses](https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft). | Cape Town is a future rich-content candidate outside the selected pilot. Parse explicit positions, not the generic article/map center. |
| [Wikidata licensing](https://www.wikidata.org/wiki/Wikidata:Licensing) | Structured entities are CC0; site identities can connect to other Wikimedia material. | Dive-site coverage was not measured. Coordinates may identify a larger named feature rather than a dive entry. | Supplement identifiers, aliases and links; do not assume it is a comprehensive site gazetteer. |
| [NPS Biscayne mooring coordinates](https://www.nps.gov/bisc/planyourvisit/mooring-buoy-locations.htm) | Public HTML tables of names, latitude, longitude and depth; related [park map](https://www.nps.gov/bisc/planyourvisit/maps.htm). | These are mooring positions, not necessarily wreck centers. Buoys can be missing/damaged. [NPS-created material generally public domain, with exceptions for third-party content](https://www.nps.gov/aboutus/disclaimer.htm). | Future regional candidate outside the selected pilot; represent multiple moorings under one site rather than duplicate sites. |
| [Florida FWC artificial reefs](https://myfwc.com/fishing/saltwater/artificial-reefs/locate/) | Excel, PDF, shapefile and KML downloads. Deployment records arise from permit reports. | FWC warns materials can move or become buried and some historical coordinates remain unverified. [PDF](https://archive.myfwc.com/archive/Saltwater%20Fishing/Artificial%20Reefs/ardeployments.pdf) includes High/Medium/Low location accuracy. Reuse terms for the exact download still need confirmation. | High-value regional candidate; retain deployment identity and accuracy. A deployment is not automatically a recreational dive site. |
| [Coastal BC Diving Sites](https://catalogue.data.gov.bc.ca/dataset/coastal-bc-diving-sites) | Government catalogue candidate with download/WMS/KML resources. | [Canadian government index](https://search.open.canada.ca/opendata/?frequency=irregular&page=100&sort=metadata_modified+desc&subject=nature_and_environment) confirms legacy circa-2004 data. Direct catalogue failed to load in this research; exact license and fields need direct verification before import. | Historical coverage candidate, not a freshness authority. |
| [Malta coastal and marine infrastructure](https://portal.data.gov.mt/dataset/coastal-and-marine-infrastructure-as-per-sped) | Government dataset explicitly includes dive-site and swimming-zone locations; WFS/WMS; EPSG:4326. | Planning layer, not guaranteed precise recreational entries. Exact license/field inspection remains outstanding. | Regional candidate after geometry and name checks. |

## New open projects: investigate, do not depend on yet

[OpenDiveMap](https://opendivemap.com/about) states ODbL licensing, WGS84 GeoJSON records, version history and structured depth/entry/region metadata. Its [API documentation](https://opendivemap.com/docs) describes unauthenticated `https://api.opendivemap.com/v1/sites`, pagination and history endpoints. The API could not be retrieved by the web tool in this research, so neither row count nor live data quality is established. Its linked [GitHub organization](https://github.com/opendivemap) showed no public repositories. Treat it as a potential upstream/collaboration opportunity after live export and provenance validation. Do not treat documentation sample coordinates as verified site observations.

[OpenDeepMap](https://opendeepmap.com/) claims ODbL data, CC BY/BY-SA media and GeoJSON/vector tiles, but the inspected landing page did not expose a usable download/API. It explicitly mentions conservation-related coordinate fuzzing. Confirm operational data access and record provenance before investing in an adapter.

## Small evidence sample

These examples demonstrate coordinate semantics and useful naming; they are not a production seed release or navigation certification. Decimal conversion does not increase source accuracy.

| Name | Latitude | Longitude | Meaning | Source |
| --- | ---: | ---: | --- | --- |
| SS Lusitania / The Lusi | -34.389583 | 18.490833 | Explicit wreck/drop position east of Bellows Rock; converted from S34°23.375′ E018°29.450′ | [Wikivoyage Position section](https://en.wikivoyage.org/wiki/Diving_the_Cape_Peninsula_and_False_Bay/SS_Lusitania#Position) |
| Alicia 1 (NW) | 25.412733 | -80.127450 | Named mooring, not automatically wreck center | [NPS mooring table](https://www.nps.gov/bisc/planyourvisit/mooring-buoy-locations.htm) |
| Lugano Wreck 1 | 25.444683 | -80.119217 | Named mooring | [NPS mooring table](https://www.nps.gov/bisc/planyourvisit/mooring-buoy-locations.htm) |
| Mandalay Wreck 2 | 25.442283 | -80.121783 | Named mooring | [NPS mooring table](https://www.nps.gov/bisc/planyourvisit/mooring-buoy-locations.htm) |
| Fowey Canyon | 25.597800 | -80.095350 | Named mooring | [NPS mooring table](https://www.nps.gov/bisc/planyourvisit/mooring-buoy-locations.htm) |

The Lusitania page also has a generic page coordinate and a map center that differ from its explicit Position record. This is concrete evidence that scraping the first latitude/longitude on a page can misplace a dive. It distinguishes this Portuguese SS Lusitania from RMS Lusitania off Ireland: identity matching must include geography, not merely normalized name.

## Import and product implications

1. Separate site identity, upstream observations and site features. Store mooring, entry, wreck, attraction, area boundary and approximate label-point distinctly. Preserve source geometry and coordinate string/datum; convert to WGS84 only with known source CRS.
2. Each observation needs upstream ID/URL, retrieval time, upstream revision/date, license, attribution, coordinate role and source-stated accuracy. Keep unknown accuracy unknown. Never infer meter accuracy from decimal digits.
3. Resolve aliases within geography. Preserve original logbook text. Present candidates when a common name or conflicting location prevents a strong match. Nearby moorings/features are not automatically duplicates, and agreement between copied sources is not independent corroboration.
4. Keep descriptions and map assets as separately licensed content. For adaptations, preserve attribution, source revision and modification note. Link out when reuse permission is not established; reformatting does not remove licensing requirements.
5. Validate coordinate ranges/signs, swapped axes, regional outliers, CRS, duplicated source IDs, missing names and area centers. Government origin does not eliminate errors. For example the inspected NPS Ajax U7 latitude is far south of adjacent Ajax U-series rows; flag outliers for review instead of silently “correcting” them.
6. The user-selected pilot covers Monterey, Catalina, Curaçao, Bonaire, Grand Cayman, and Cozumel. Audit OSM and region-specific sources for each, with per-destination coverage and rights checks. Biscayne moorings and Cape Town Wikivoyage guides remain examples of coordinate semantics and enrichment, outside the pilot. Audit a manually checked sample before promising precise matching or publishing counts.

## Unresolved checks before implementation

- Extract and count actual OSM dive-site candidates by region; quantify missing names, service-business contamination and geometries.
- Fetch OpenDiveMap's live paginated API and verify ownership/provenance and actual geographic coverage.
- Inspect download metadata and exact redistribution licenses for FWC, BC and Malta.
- Establish the intended license for Slate's public catalog and compatible contribution terms; keep private logbooks outside the public data export.
- Confirm Wikimedia extraction endpoints/revision handling and per-map media licenses before caching assets.
- Define a benchmark of representative user logbook names and independently checked site positions to measure match precision and coverage separately.
