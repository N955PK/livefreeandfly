# Slate Dive-site Pilot Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to execute these data tasks inline. User authorized execution on 2026-12-09.

**Goal:** Compile the Monterey, Catalina, Curaçao, Bonaire, Grand Cayman and Cozumel pilot as reviewable CSV/GeoJSON with evidence and coverage gaps.

**Architecture:** Retrieve public source snapshots, retain provenance, normalize factual records and separate unresolved rights/identity records from eligible open data. Produce a deterministic offline build and a validation report. This executes phase 1 of the approved proposal; app integration follows pilot review.

**Tech Stack:** Python standard library, JSON, CSV, GeoJSON, public HTTP sources.

**Spec:** `2026-12-09-dive-site-catalog-plan.md`.

## Constraints and review focus

- Include all six selected destinations; target 200–500 total only where evidence supports it.
- Never invent positions, infer accuracy from decimal precision, or merge nearby sites automatically.
- Preserve original names, coordinate semantics, unknown uncertainty, source IDs/URLs and rights status.
- Keep copied commercial descriptions/media out of the open release; distinguish publisher license claims from unresolved upstream rights.
- Do not change private logs or ship the catalog into the app during the data review milestone.
- Validate axis order/ranges, duplicate IDs, geographic assignment, attribution, complete pagination, and candidate versus eligible counts.

## Tasks

- [x] Retrieve regional source records and record request URLs, retrieval dates, checksums and failures. Files: `bottomtime/data/dive-sites/pilot/sources.json`, source snapshots and region bounds.
- [x] Normalize factual site records into `sites.geojson` and `sites.csv`; keep unresolved records in `candidates.geojson` and `candidates.csv`. Implement `bottomtime/tools/build_dive_site_pilot.py` only as needed for reproducibility. Retain aliases only where sourced.
- [x] Produce a separate review queue and region-specific source-map links. Avoid asserting live access/closure conditions from historical guides.
- [x] Run deterministic rebuild and validation; document counts, provenance gaps, coordinate quality, next work and exact commands in the pilot README.

## Execution ledger

- Main Overpass host returned a permanent environment ban; no further requests made to that host. Kumi and Private.coffee query services returned database runtime errors. Official OSM bbox requests exceeded the node limit; no data extracted from those responses.
- OpenDiveMap API works through direct HTTP, despite prior web-tool failure. Its regional records inspected so far identify SSI as upstream. User subsequently directed reliance on OpenDiveMap’s published ODbL license with direct credit; those factual records are included without SSI permission as a prerequisite. Descriptions and media remain excluded.
- No app feature work is included in this phase, so existing product files and unrelated user changes remain untouched.

- Completed pilot: 289 main records, 96 candidates, 30 excluded; see `../data/dive-sites/pilot/README.md`. Five Grand Cayman coordinate conflicts quarantined after checking the official map. Independent review prompted stronger proximity handling and explicit datum assumptions in CSV/GeoJSON. No commits, app imports or public publishing performed.
