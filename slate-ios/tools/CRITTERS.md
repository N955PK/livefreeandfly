# Critter guide sources

The app joins `app/life/guide.json` to `app/life/species.json` by scientific name.
Run `node --test tools/sites.test.cjs` from `app` after changing either file.

## Text

For each entry with a `rev`, the paragraphs are excerpts from English
Wikipedia contributors under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
Formatting and citation markers are omitted. Add Oxford commas where needed in lists of three or more items. Preserve the source wording. The selection is available under the same license. Use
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

All 27 groups in `HAZARDS` have bundled prevention and care sections.
In `PRECAUTIONS`, each row contains a UI heading, a key in `CARE_SOURCES`,
and one or more excerpts. Rows keyed to `rq` use the shared
`STING_ALERTS` list. Online links supplement the local text. Slate's existing
Emergency page supplies phone numbers. Keep foreign emergency numbers out
of excerpts intended for worldwide use.

* Use the [CDC reuse conditions](https://www.cdc.gov/other/agencymaterials.html)
  for the Yellow Book and electrical safety excerpts. Keep the credit, free
  availability statement, and nonendorsement notice with the relevant cards.
  The electrical guidance is general first aid. It does not describe treatment
  specific to electric rays.
* The [horn shark](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/heterodontus-francisci/)
  and [North Pacific spiny dogfish](https://www.fisheries.noaa.gov/species/pacific-spiny-dogfish)
  have a spine ahead of each dorsal fin. The bite warning is a handling
  precaution. It does not imply documented attacks on divers.
* Check individual species before assigning a group. See the Florida Museum
  profiles for the [great barracuda](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/sphyraena-barracuda/)
  and [lesser electric ray](https://www.floridamuseum.ufl.edu/discover-fish/species-profiles/narcine-bancroftii/),
  the [Pacific electric ray account](https://en.wikipedia.org/w/index.php?oldid=1386393250),
  and the [triggerfish nest defense account](https://en.wikipedia.org/w/index.php?oldid=1388609424).
  The lagoon triggerfish is also called the Picasso triggerfish.
* Preserve the Queensland Health wording under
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
contiguous passage. It permits added commas before “and,” “or,” or “nor.” Review each list in context. It normalizes whitespace, strips formatting and citation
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
  pinned Wikipedia revisions. Keep these files at the cache root.

Keep the article links and credits. Review the
[Wikimedia terms](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use#7g),
[NPS policy](https://www.nps.gov/aboutus/disclaimer.htm), and
[NOAA Fisheries policy](https://www.fisheries.noaa.gov/disclaimer).
The federal pages describe U.S. public domain status for original government
work. Check for third-party material and review distribution rights outside the
United States. No claim to original U.S. Government works.

## Severity labels

The short labels in `lifeSeverity` are interface text. Keep them separate
from quoted first aid. A warning about a complication or group does not
establish a recorded fatality for every species in that group.

* See the [CDC Yellow Book](https://www.cdc.gov/yellow-book/hcp/environmental-hazards-risks/poisonings-envenomations-and-toxic-exposures-during-travel.html)
  for box jellyfish and stingray punctures, [Queensland Health](https://www.poisonsinfo.health.qld.gov.au/bites-and-stings/sea-creature-bites-and-stings)
  for stings, and the [cone snail review](https://pmc.ncbi.nlm.nih.gov/articles/PMC6356772/)
  for variation between species.
* Check the [shark incident records](https://www.floridamuseum.ufl.edu/shark-attacks/factors/species-implicated/)
  and great barracuda account above for bites. For sharks, use the ISAF
  “Fatal Unprovoked” column only when the species is identified. Keep bite
  care available regardless of the count. Missing records or a zero count
  do not establish that a shark is harmless. Recheck when adding sharks.
  Limit the man-of-war warning
  to [Physalia physalis](https://en.wikipedia.org/w/index.php?oldid=1390659013).
* Keep the allergic reaction qualifier. See [lionfish](https://en.wikipedia.org/w/index.php?oldid=1390419789)
  and the [crown-of-thorns case](https://pubmed.ncbi.nlm.nih.gov/24491916/),
  which concerned A. planci, a different species from A. solaris.

Australian box jellyfish image by [Kai Squires](https://www.inaturalist.org/photos/157640089),
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), resized for Slate.


## Alternate names

Keep alternative names in the species entry in `guide.json`. Match the exact
scientific name and check the source introduction or synonym list before
adding a name. A name can refer to more than one animal. Never merge IDs
on a shared name. General family terms, moray eel, and gray/grey spelling
are search terms in `lifeTerms`. Only a matching named alias replaces the
scientific name in search results. The species page always keeps it.

## New entries and review before release

The eight additions use the iNaturalist taxon and photo IDs in `species.json`.
The image credits link to the original and its license. Resized CC BY-SA
images retain that license. Use the region counts from research-grade
observations within 25 km, with at least three observations required. Global
GBIF records do not automatically qualify a species for a region. The
Irukandji and southern blue-ringed octopus maps limit outliers using the
Australian ranges in the pinned accounts. These are observed locations,
not guarantees of presence or absence.

Clinical sign-off is pending. Review the collapsed warnings and expanded
instructions together in airplane mode. Record the reviewer, credentials,
date, build, changes requested, and outcome for each group below.

| Cases to open | What to check |
| --- | --- |
| Puffer, toby, porcupinefish, burrfish | The [CDC marine toxins chapter](https://www.cdc.gov/yellow-book/hcp/environmental-hazards-risks/food-poisoning-from-marine-toxins.html) identifies possible toxicity at group level. Review ingestion separately from spine punctures and confirm the urgency of suspected poisoning. |
| Tang, surgeonfish, unicornfish, rabbitfish, lionfish, scorpionfish, stonefish | Check tail cuts versus venomous spines, embedded objects, burn precautions, and the immediate escalation on the stonefish card. |
| Sea snake, krait, blue-ringed octopus, cone snail | Check local applicability of Queensland advice, pressure immobilization by bite site, respiratory emergencies, and escalation even after a painless bite. |
| Box jellyfish, Irukandji, other jellyfish, man-of-war, hydroid, fire coral | Review delayed symptoms and species and region differences in tentacle removal and rinsing. |
| Flower urchin, other urchins, crown-of-thorns, fireworm | Review pincers, spines, and bristles separately. The flower urchin account describes unconfirmed fatality reports. Check severe allergy labels separately from venom toxicity. |
| Rays, electric rays, sharks, spiny sharks, morays, triggerfish, barracuda | Check deep injury, bleeding, and shock guidance. Verify species scope and the distinction between handling risks and unprovoked incidents. |

The short labels and illustrations are editorial. The paragraph verifier
checks quotations, not clinical suitability, completeness, or the accuracy
of a species assignment.

## Curaçao sharks

The Curaçao guide supplements the observation threshold with regional presence flags (`true` in `r`). These flags indicate documented occurrence, including offshore species. They do not add to observation totals or predict sightings at an individual site.

[Local fisheries research](https://doi.org/10.1002/aqc.70159) lists the survey species in Table 1 and reports observations across both periods for all shark groups except blue shark. This supports Caribbean reef, common blacktip, oceanic whitetip, bull, tiger, lemon, whale, and shortfin mako sharks in addition to nurse sharks. Table 1 note b documents scalloped hammerhead separately from the pooled hammerhead observations. The [Convention on Migratory Species](https://sharks.cms.int/country/cura%C3%A7ao-netherlands) lists great hammerhead for Curaçao.

## Size comparisons

Batch 069 includes nine owner-supplied shark illustrations. Each 1024 px square PNG was converted to WebP at quality 91 with transparency. The supplied records contained IDs but no measurements. Each entry in `app/life/scale/index.json` includes a separate published length source and a label reflecting what the source reports. An absent low value means a single reference length, never a range starting at zero. No weight ranges were provided or verified.

The artwork uses the upper stated length beside a 182.88 cm person. The comparison is approximate. The `span` field measures the drawn length in pixels without transparent padding, with a diagonal snout to tail measurement for the Pacific angelshark. The `height` and `cy` fields describe the visible drawing's height and vertical center. Measure these again if an image changes.

Batch 068 adds ten distinct PNG illustrations using the same conversion. Nine files repeated images from 069 under other species IDs, and one was a contact sheet. Those ten are excluded. The optional `kg` field holds a published adult weight range from the same reference as the length. Never use maximum weights in this field. The nurse shark, tiger shark, and shortfin mako include weight ranges. The school shark range spans both sexes. Single typical lengths are labeled separately from ranges and maxima.

Batch 002 adds 20 owner-supplied corals and anemones. The measurement label identifies the part measured. For a comparison, `axis` selects the drawing's width or height. The NOAA colony diameters are attainable examples, not upper limits.

For measurements up to 45 cm the reference is an 18 cm hand from wrist to middle fingertip. Larger subjects use the person. The optional `measurePx` overrides the full span for the diameter of one central Bergia polyp (240 px) or the extended Alicia column without tentacles (660 px). These measurements are approximate.
