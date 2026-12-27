# Adding dive sites to Slate

A guide for people and AI agents. Paths are relative to `slate-ios/app/`.

## The one file you edit

`data/dive-sites/dive-sites.csv` is the master list. `sites.json` (what the app ships) is **built from it**. Never edit `sites.json` by hand.

```
python3 tools/build_app_sites.py        # CSV -> sites.json (offline, a few seconds)
node --test tools/sites.test.cjs        # must pass before you commit
```

The build is idempotent: running it with no CSV changes leaves both files byte-identical. Commit the CSV and `sites.json` together.

## Columns

| column | what to put |
|---|---|
| `id` | Leave **blank** for a new site; the build fills it in as `my:<slug>`. **Never change an existing id.** Dives link to sites by id. |
| `name` | The name divers use most. Bonaire marked sites keep the marine-park number in brackets: `Salt Pier (49)`, `Monte’s Divi (H)`. The app shows the number separately. |
| `region` | Destination key: lowercase, hyphens, e.g. `curacao`, `grand-cayman`. |
| `region_name`, `country` | Only needed on **one** row of a new destination (`Kona` / `Hawaii`). Rows that disagree are a build error. |
| `lat`, `lon` | Decimal degrees, 4+ decimals, at the entry or the mooring. |
| `aliases` | Other names, separated by `; ` (see below). |
| `depth_m`, `entry` | Optional. `entry` is blank, `shore`, or `boat`. |
| `source`, `source_url` | Where the position came from. |
| `remove` | Blank to keep. `yes` to drop. **Another row's id** to merge into that row (see below). |
| `draw_lat`, `draw_lon` | Optional: where to draw a site whose published point is on land. |
| `links` | Optional JSON list of guide pages, `[{"url": "...", "type": "upstream_guide", "reuse": "link_only"}]`. |
| `role`, `quality` | Leave blank for hand-added sites. |

## Efficient workflow

1. **Check for the site first.** Search the CSV for the name, its aliases, and anything within ~1 km. Many sites already exist under another name or spelling.
2. **Edit the CSV with a short Python script** using `csv.DictReader`/`DictWriter`, not by hand. Assert each change hit exactly one row.
3. **Build, then test.**
   - Test 1 in `tools/sites.test.cjs` asserts the total site count. When you add or remove sites, update that number, and only then.
4. **Commit the CSV and `sites.json` together.** Describe what changed and why: names, sources, merges.

## Aliases: what helps and what doesn't

Aliases do two jobs. They make a site findable in search, and they **auto-link imported dives**: a dive logged as "Santu Pretu" links to *Black Sand Wreck*.

- **Worth adding:** local-language names (Papiamentu, Spanish, Dutch, Maya), English vs. local pairs (`Paso del Cedral` for Cedar Pass), official park names, older names and renamings, resort house-reef names, spelling variants that differ in real letters (`Boka`/`Boca`, `Colombia`/`Columbia`).
- **Not worth adding:** variants the matcher already treats as the same:
  - case, accents, apostrophes, punctuation, and spacing (`Divers Leap` = `Diver’s Leap`)
  - a leading "the" (`The Cliff` = `Cliff`)
  - a trailing plural or possessive "s" (`Bari Reef` = `Bari’s Reef`, `Playing Fields` = `Playing Field`)
- **Source every alias.** It should come from a dive operator, a marine park, a tourism board, a guidebook, or a site guide that uses the name for *that* spot. Don't add a translation nobody uses.
- **No name may belong to two sites in the same destination.** That would mislink dives. Across destinations it is fine, because matching requires the dive to be in the site's destination (`Habitat` exists on both Bonaire and Curaçao).
- Keep a misspelling as an alias only if a source actually uses it.

## Same site listed twice

Don't delete the duplicate. In its `remove` column, put the **id of the row to keep**, and copy any of its names that aren't redundant into the kept row's `aliases`.

The build drops the duplicate and records `moved: {oldId: keptId}` in `sites.json`. The app then moves dives linked to the old id to the kept site, and the old id still resolves. Merge only when the evidence says it is one dive, not two neighbouring ones.

## A new destination

- Add the rows, with `region_name` (and `country`, if wanted) on one of them. The destination appears on the map, in search, and in the site directory automatically.
- Rows named exactly like the destination itself are ignored as sites.
- Close-in coastlines live in `shore.txt`; `tools/build_site_shores.py` makes them from OpenStreetMap land polygons and needs shapely. Without them, sites draw on the coarse world chart, which is fine to start.

## Don't

- Don't change ids, and don't hand-edit `sites.json`.
- Don't add sites from a user's own dive log to the bundled list without asking. Those are private, and the app already keeps a person's own sites separately.
- Don't run the pilot tools (`build_dive_site_pilot.py`), which fetch from the network, unless you mean to re-import upstream data.

## Offline guide excerpts

Keep the text in `app/site-guides.json` separate from the coordinate catalog. The excerpts are from Wikipedia and Wikivoyage contributors under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each record links to the article and records the revision. To check an excerpt, open the source wiki’s Special:PermanentLink page with that revision number.

- Match each site by destination, position, and aliases. Store the stable catalog ID. Never carry a passage across to a namesake.
- Copy complete sentences from the source. Omit citation numbers and normalize whitespace. Preserve relevant restrictions and hazards. Leave sites without verified reusable text blank.
- Set `entry` only for instructions that describe entering the water. Use `area` for shared context, such as the markers on Bonaire’s west coast. Check each ID individually before including it.
- The catalog license does not grant rights to copy third-party guide pages marked `link_only`.
