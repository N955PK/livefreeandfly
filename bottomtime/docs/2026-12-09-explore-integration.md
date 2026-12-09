# Known dive sites in Slate

The pilot catalog (`sites.json`, built by `tools/build_app_sites.py`) is part of the logbook's own map. There is no separate Explore mode.

## On the map

- A destination with no dives yet is an open ring from far off and a chip after the diver's own places. Closer in, its sites are specks; close in, each is an open dot with its name where there is room.
- Opening a destination shows how many of its sites have been dived, and the sites, dived ones first.
- Opening a site not yet dived offers its guide, when the source has one, and "Log a dive", which starts a dive already linked to it.
- A site with a linked dive is a pin like any other.

## Linking a dive

- `SlateSites.match` (in `sites.js`) pairs a dive with a site only inside the dive's own destination: named on the dive, within 25 km of its recorded position, or taken from the trip it was on. A name alone is never enough.
- An exact name is offered on the map in one step for all such dives. Close names are offered on the dive's own page, one dive at a time.
- Linking adds `siteMatch` to the dive and changes nothing else, so unlinking leaves the dive as it was. Recorded GPS still wins over the linked site's position.
- A linked dive counts under its destination (Curaçao, not one reef) on Home, in Trends, and in shared images.

## Limits

- Positions are published references, not surveyed fixes, and are shown as approximate.
- The catalog's "entry" field is unreliable in the source and is not shown.
- Attribution and the Open Database License link are on each destination.
- Checked in a simulated browser at phone and wide sizes, light and dark. Not checked on an iPhone.
