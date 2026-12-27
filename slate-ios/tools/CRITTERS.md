# Critter guide sources

The app joins `app/life/guide.json` to `app/life/species.json` by scientific name.
Run `node --test tools/sites.test.cjs` from `app` after changing either file.

## Text

For each entry with a `rev`, the paragraphs are verbatim excerpts from English
Wikipedia contributors under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
Formatting and citation markers are omitted. The selection is available under the same license. Use
`https://en.wikipedia.org/w/index.php?oldid=REV` with the stored revision number
for the source article and its history. Preserve the source link and credit when
updating the copy. The hawksbill turtle text comes from
[NOAA Fisheries](https://www.fisheries.noaa.gov/species/hawksbill-turtle).

A genus, family, order, or phylum field identifies a broader excerpt. Keep that
scope visible. For a species replacement, verify the taxon, update the article
revision, and remove the broader field. Check any existing status citation too.

## Conservation

The status is a snapshot of a cited global IUCN assessment. The source article
revision is in `statusRev` when present, otherwise `rev`. The two numbers in
`assessment` form the species and assessment path on the Red List. Check the
taxon, scope, date, and reuse rights before release. Omit uncertain matches.
A missing entry conveys no assessment. Data Deficient has no scale position.

## Precautions

All 12 groups in `HAZARDS` have bundled prevention and care sections.
In `PRECAUTIONS`, each row contains a UI heading, a key in `CARE_SOURCES`,
and one or more verbatim excerpts. Rows keyed to `rq` use the shared
`STING_ALERTS` list. Online links supplement the local text. Slate's existing
Emergency page supplies phone numbers. Keep foreign emergency numbers out
of excerpts intended for worldwide use.

* Keep the Queensland Health excerpts unmodified under
  [CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/legalcode.en)
  and preserve the [required credit](https://www.health.qld.gov.au/global/copyright-statement).
* The unchanged NHS excerpts were copied December 27, 2026. Keep a dated
  attribution for each occurrence, link the original page, and show the
  Open Government Licence notice. Review [section 3.6](https://www.nhs.uk/our-policies/terms-and-conditions/)
  and [exclusions](https://www.nhs.uk/our-policies/terms-and-conditions/content-not-licensed-for-re-use/)
  when refreshing. Only update the attribution date after rechecking the sources.
* Wikipedia safety excerpts use pinned revisions and CC BY-SA 4.0. Federal
  sources follow the policies below. No Divers Alert Network prose is copied.

The guide covers selected hazards. Unmarked species may still be hazardous.
Have a dive medicine professional review the excerpts, their context, and
the escalation guidance before release. These are incomplete first aid excerpts.

## Checking exact wording

Run `python3 tools/verify_critter_text.py CACHE` from slate-ios with lxml
installed. The verifier compares each complete displayed paragraph with a
contiguous passage. It normalizes whitespace, strips formatting and citation
markers, and treats unexpanded templates as gaps. Never infer the words around
a gap. Use the rendered revision for measurements or other template output.
The cache is local only. Save the following source files in it.

* `slatewiki/` contains English Wikipedia API page objects, one JSON file per
  page, with revisions including revid and slots.main.content. Use action=query,
  formatversion=2, prop=revisions, rvprop=ids|content, rvslots=main and revids
  set to the pinned revision IDs. Save each query.pages item individually.
* `rendered/REV` contains the article HTML from the oldid URL above. A file
  here takes precedence over the API source for that revision.
* `noaalink` contains the NOAA hawksbill page above.
* Save each HTML page linked in `CARE_SOURCES` under its key, including the
  three pinned Wikipedia revisions. Keep these files at the cache root.

Keep the article links and credits. Review the
[Wikimedia terms](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use#7g),
[NPS policy](https://www.nps.gov/aboutus/disclaimer.htm), and
[NOAA Fisheries policy](https://www.fisheries.noaa.gov/disclaimer).
The federal pages describe U.S. public domain status for original government
work. Check for third-party material and review distribution rights outside the
United States. No claim to original U.S. Government works.
