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

## Shoreline, imagery, and the site guide

- `shore.txt` holds the true shoreline of each destination, cut from OpenStreetMap land polygons by `tools/build_site_shores.py`. The map switches to it when zoomed in on a destination, and it can zoom about six times closer than before.
- The same tool writes `data/dive-sites/pilot/offshore.json`: a display position about 120 m off the shore for sites whose catalog coordinates fall on land (the parking lot or entry). The catalog coordinates are kept as they are.
- A linked dive shows a pin in the Log and in its title. Tapping the title opens the site guide: a chart of the shore around the site with its neighbors, your dives there, and Show on map, Google Maps, Full guide, and Unlink.
- On the map one thing is open at a time: a destination with all of its sites listed, or a site. A touch on open water closes the site, then the destination.
- The guide text and photos on OpenDiveMap come from SSI and are not copied into the app; "Full guide" links to them.
- The magnifier in the tab bar opens the Map; pressing it again there opens the site search. Add moved to the top left.
- The map only shows things; nothing on it changes a dive. Back, the cross on a card, and a touch on open water each return to the map's previous screen; Back leaves the map only when there is none.
- Close in, a site you have dived is the same pin as any other site, in amber.
- The dive form offers site names as you type: known sites first, then names already in the logbook. Choosing a known site fills in the place and links the dive.
- A logbook place that lies in a known destination opens the destination; its dives are a row in the destination's list. Your own ratings show beside dived sites and in the site card.
- Home goes up one level: from a site, or from closer in than the destination's view, to the destination; otherwise to the whole logbook. A double tap zooms in. The trail and replay buttons show only on the whole-logbook view.
- Every site opens the same small card. Where you have dived it, a tab on the card pulls up your dives there, your deepest, and your rating. Closing a site returns to its destination. The trail hides while a destination or site is open.
- Over the map are a menu of every location in alphabetical order (known destinations and the logbook's own places) and a search button.
- Destinations are shown with their country or state (`countries` in `sites.json`, set in `tools/build_app_sites.py`); matching still uses the short name.
- The map never changes size. What is open lies over it: on a phone, a sheet with three stops (name only, its natural size, the whole screen) moved by dragging its tab or name, or by a touch on the tab; on a wide screen, a card at the map's left. Destinations and sites are centered in the part of the map left open.
- A touch on the map goes to the marker nearest the finger, worked out from the markers' positions. A site touched on the map opens where it is; the map moves only when the site would be hidden. Open water does nothing (twice quickly zooms in).
- `tools/build_app_sites.py` merges a second listing of the same site (close together, one name contained in the other); the other name is kept as an alias.
- The middle of the tab bar is an Earth, drawn from the map's own coastlines with the Americas facing, that opens the map; on the map it becomes the map's search. The open site's pin is larger, with a slow ring going out from it.
- Seen from far off, Curaçao and Bonaire share one name, Dutch Caribbean (`groups` in `sites.json`, set in `tools/build_app_sites.py`); closer in, each island has its own.

- Grouped regions (Curaçao and Bonaire as "Dutch Caribbean") share one name only while they sit less than 90 px apart on screen. Past that, each island has its own name, and the names are tappable to open the location.

## Map rework: destinations first

- Where the catalog knows a destination, the logbook's dives there are part of it. From far off it is one marker with the dive count. Close in, dived sites are amber pins, a dive pinned at a spot of its own is a small amber dot, and dives known only by the place name are counted on the destination's name.
- A destination's name is a flat chip above its sites (below when a neighbour's name is in the way). It stays in view while any of the destination is, and opens the destination. The angled lettering is gone.
- The top bar is one control: it shows where the map is and opens search. Search lists "My dives" (places and sites from the logbook) and "Dive sites" (the catalog) separately, and typing filters both.
- The middle tab is always the globe and always returns to the whole-logbook globe view.

## Held sites released (2026-12-10)

Most of Bonaire's west coast (Salt Pier among them) was held back by the pilot's name review, usually only because OpenStreetMap lists the same site nearby. 61 held records are now in `data/dive-sites/dive-sites.csv`: 54 on Bonaire, 4 on Grand Cayman, 2 on Cozumel, and 1 on Curaçao. Each row's `source` says why it was released: a second source within 500 m, a similarly named record that is clearly another site, a position that fits the official numbered order along Bonaire's coast, or one of the adjoining house reefs. Positions stay published and unverified. Still held: Cozumel and Curaçao records whose two sources disagree by a kilometre or more. Records within a few dozen metres of each other are one site with the other name as an alias (Eagles Nest with Jax Dax; Villa Blanca Reef with Villablanca Wall).

Back from one of a group of neighbours (Bonaire, Curaçao) returns to the group (Dutch Caribbean), then to the globe. A destination's name chip is shown only over its own sites.

## Site numbers, forgiving names, and the listed name (2026-12-10)

- Bonaire numbers its shore sites and letters Klein Bonaire's. In `dive-sites.csv` the number stays at the end of the name ("Salt Pier (49)"); the build splits it into `num`, and the app shows it small and grey beside the name. Ten numbers the source left off or got wrong were filled in from the official order (1000 Steps is 16, Cliff is 26).
- Matching compares names by what they say: apostrophes, a leading "The", and a plural or possessive "s" make no difference, and a name that is most of one site's and of no other's is that site ("Oil Slick" is Oil Slick Leap). A name that fits two sites ("Salt", "Andrea") is still only offered.
- A linked dive logged under another name shows the site's listed name in its subtitle. Linking offers to rename such dives to the listed name, and the site sheet has the same offer for one dive. Renaming changes only the dive's site name.
- Bonaire's numbers were checked against STINAPA's own dive site map (01 to 61 on Bonaire, A to Z round Klein Bonaire); every number in the app agrees with it. The nine official sites the sources lacked were added at approximate positions: Town Pier (33), and Jerry's Reef (C), Just a Nice Dive (D), Nearest Point (E), South West Corner (O), Twixt (Q), Valerie's Hill (S), Yellow Man (U), and Ebo's Special (W), each placed from the map between its lettered neighbours. Sites still without a number are not on the official list.

## Tidying (2026-12-10)

- The top bar is search only, so it no longer has a dropdown chevron. The "Dives logged" row has an arrow.
- Dives at places with no known site are listed under the names they were logged under (or "No site named"), not under the destination again.
- The offer to link dives to known sites sits at the top of the map on a phone, clear of the tab bar.
- The close-in coastline of a destination is cut off at the edge of its piece of chart. The edge is no coast and is no longer stroked, which had drawn a rectangle across the land at Monterey, Cozumel, and the other destinations.

## Map is a globe at every scale (2026-12-10)

The flat chart and the 2D/3D button are gone. The map is the ball at all zooms; close in it is so near it looks flat. The finer coasts
(`coast.txt` tiles, `shore.txt` surveyed shores) are read into unit-vector rings (`coastRings`) and laid over the ball inside their own
outlines (`mapGlobe`). Where the tiles cover the view the plain land is not drawn at all, and a run of points well off screen is passed
over in two points, so close-in frames stay cheap. Pieces lap half a pixel and clear the sea half a pixel short of their edge, so no seam
or rectangle shows. Zoom keeps the spot under the fingers where it is close in and works about the middle far out.
