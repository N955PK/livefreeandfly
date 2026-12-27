# Critter guide sources

The app joins `app/life/guide.json` to `app/life/species.json` by scientific name.
Run `node --test tools/sites.test.cjs` from `app` after changing either file.

## Text

For each entry with a `rev`, the paragraphs are excerpts adapted from English
Wikipedia contributors, shortened and reformatted under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
The adaptations are available under the same license. Use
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

Selected species link to shared encounter guidance in `HAZARDS` in index.html.
The brief text includes excerpts and condensed advice from the
[National Park Service](https://www.nps.gov/viis/planyourvisit/marine-hazards.htm)
and [Divers Alert Network](https://dan.org/health-medicine/health-resource/dive-medical-reference-books/hazardous-marine-life/).
Check each species and the linked section before adding a badge. An unmarked
species may still be hazardous. Have a dive medicine professional review the
guidance before release.
