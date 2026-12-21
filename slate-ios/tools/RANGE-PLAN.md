# Plan: vetting the range maps

Status: done (tools/life.py vet, tools/range-fixes.json, tools/range.test.py). The East Pacific became the Pacific within 15° of the Americas; a lookalike must be 25 times as common (10 in an ocean WoRMS does not list) where the species has under 60 records.

## Problem

GBIF records include misidentified animals, such as green moray off Pacific Mexico and Panama
(likely *Gymnothorax castaneus*). They sit too close to the real range for the distance filters
in `life.py` (`inland`, `mainland`, the lone-sighting rule) to catch.

Known cases:
- **Green moray:** Pacific Mexico and Pacific Panama.
- **California sea lion:**
  - A spot in the Gulf of Mexico, probably escaped captive animals or wrong locations.
  - A spot at the Galápagos. These are Galápagos sea lions (*Zalophus wollebaeki*), which
    used to be classed as a type of California sea lion and still carry that name in older records.
- **Oceanic manta:**
  - A spot in the Mediterranean (Gulf of Lion), probably the Mediterranean devil ray
    (*Mobula mobular*) misidentified.
  - A spot in the North Sea, out of range.

  Both are in the Atlantic, so the ocean filter won't catch them. The lookalike check (step 5)
  and the dataset check (step 4) need to.

## What WoRMS offers

The World Register of Marine Species (WoRMS) lists where each species lives
(`AphiaDistributionsByAphiaID`), and every entry links to a Marine Regions place (MRGID).
The lists are incomplete:

| Species | Regions WoRMS lists |
|---|---|
| Green moray (158583) | NW Atlantic, Gulf of Mexico, Gulf of Maine. The Caribbean and Brazil are missing. |
| Longsnout seahorse (159446) | NW Atlantic and Gulf of Mexico |
| Whale shark (105847) | 44 entries across the Indian Ocean, Atlantic, and Red Sea |

The lists are too patchy to decide which map cells to keep. At the ocean level they are right,
so WoRMS decides which oceans a species belongs in, and GBIF still draws the shape inside them.

## Steps

1. **Ocean map.** Divide the sea into oceans using `land.txt`, so no outside map is needed:
   - Atlantic, which includes the Caribbean, Gulf of Mexico, and Mediterranean.
   - Indian, which includes the Red Sea.
   - East Pacific and West Pacific, split around 160°W.
   - Arctic and Southern.

   The cut lines are at Cape Agulhas, Tasmania, Cape Horn, and Bering Strait. Panama and Suez
   must stay closed as land.
2. **Each species' home oceans.** Download each species' WoRMS list and look up each listed
   place in Marine Regions (by MRGID) to find which ocean it's in.
   - A place on both coasts, such as Panama's or Mexico's waters, counts for both oceans.
   - Results are cached in `.life-cache`, so only the first run is slow (about 15 minutes).
3. **Filter by ocean.** A map cell is kept if its ocean is one of the species' home oceans.
   - A cell in any other ocean is kept only if that ocean holds a real share of the species'
     records (around 15%, to be set from the report in step 7).
   - The share rule keeps real cases WoRMS misses, such as lionfish in the Caribbean.
   - If WoRMS has no list for a species, its map stays as it is now.
4. **Check records from other oceans.** For oceans that fail step 3, use GBIF's occurrence
   search to count how many separate datasets the records come from. A single dataset, or
   museum records only, adds to the case for dropping that ocean.
5. **Species that were split.** When a species has been split, some records still carry the old
   name. For each species, ask WoRMS for close relatives in the same genus that were once
   classed as part of it, using its synonyms and the new species' records of being moved from
   it. Drop the cells where that relative's own GBIF records are much more common. This removes
   the Galápagos spot from the California sea lion map. The same check can catch lookalikes,
   such as *G. castaneus* in the green moray's place.
6. **Hand fixes.** For anything the rules miss, keep a small `life/range-fixes.json` listing the
   species, the ocean to drop or keep, and a reason. It is committed and used by the build.
7. **Tests and report.**
   - A test file with about 15 species and the oceans each should be in:
     - Green moray, longsnout seahorse, and Garibaldi: one area each.
     - Sea otter: North Pacific.
     - California sea lion: East Pacific north of Mexico, with no Gulf of Mexico or Galápagos.
     - Steller sea lion: North Pacific.
     - Whale shark: every warm ocean.
     - Oceanic manta: every warm ocean, keeping the Azores, with no Mediterranean or North Sea.
     - Reef manta: Indo-Pacific only.
     - Red lionfish: must keep the Caribbean.
     - A few Red Sea and Hawaiian species.
   - Every build also writes a list of each species' kept and dropped oceans (not committed),
     to read before pushing.

## To decide

- **Credit line:** "Range: GBIF.org, WoRMS". WoRMS and Marine Regions are both CC BY.
- **The 15% figure:** set it from the step 6 report.
