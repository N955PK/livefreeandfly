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

Selected species use the shared UI labels in `HAZARDS`. The two strings in
`PRECAUTIONS` are verbatim prevention and care excerpts, respectively.
The first comes from Virgin Islands National Park, as does the second except
for rays and Portuguese man-of-war, which use Padre Island National Seashore.
General precautions apply across groups. Blank care entries link to
[Divers Alert Network](https://dan.org/health-medicine/health-resource/dive-medical-reference-books/hazardous-marine-life/)
for guidance. No DAN prose is reproduced. An unmarked species may still be
hazardous. These excerpts do not constitute a complete treatment protocol.
Have a dive medicine professional review the selection before release.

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
* `npspage` contains [Virgin Islands National Park](https://www.nps.gov/viis/planyourvisit/marine-hazards.htm).
* `raynps` contains [Padre Island National Seashore](https://www.nps.gov/pais/planyourvisit/safety.htm).

Keep the article links and credits. Review the
[Wikimedia terms](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use#7g),
[NPS policy](https://www.nps.gov/aboutus/disclaimer.htm), and
[NOAA Fisheries policy](https://www.fisheries.noaa.gov/disclaimer).
The federal pages describe U.S. public domain status for original government
work. Check for third-party material and review distribution rights outside the
United States. No claim to original U.S. Government works.
