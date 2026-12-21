# bottom/time

A dive logbook. One page, no build step. Dives live in the browser, on your device; a backup is a file you save.

## Bringing dives in from Shearwater Cloud

Export a database from Shearwater Cloud, then:

    python3 tools/shearwater_db_to_bottomtime.py Shearwater_Cloud.db my-dives.json

and import `my-dives.json` under More. Importing again skips dives already there.

## Map

The Map tab plots your dives on a world map (`land.txt` holds the world's coastlines and `coast.txt` a finer set in 5-degree tiles, used when zoomed in and made by `tools/mkcoast.py`; both drawn from Natural Earth, public domain). Around the known dive destinations it uses `shore.txt`, the true shoreline from OpenStreetMap (ODbL); it is bundled, made by `tools/build_site_shores.py`. Shearwater exports carry no GPS, so places come from site names (a built-in list of dive destinations), from nearby dives on the same trip, or from you: dives it cannot place are listed under the map, and "Place" lets you pick a destination or type coordinates. The place is saved on the dives (`lat`, `lon`, `loc`) and syncs like everything else. Nothing is sent to a map service. To add or rename bundled dive sites, see `data/dive-sites/ADDING_SITES.md`.

## Marine life

The guide (the fish button on the map) and the marine life on each dive come from `life/`: `species.json` and a photo of each species, 1200 px in `life/img` and 480 px in `life/thumb`. They are made by `../tools/life.py`, which takes the sea life iNaturalist observers have reported, research grade, at least ten times within 25 km of one of the dive regions in `sites.json`; keeps what WoRMS (the World Register of Marine Species) says lives in the sea; and picks each species' first photo licensed CC0, CC BY or CC BY-SA. Each photo's author and license are shown on its card. A dive keeps what was seen on it as `life`, the species' iNaturalist ids. Run the tool again to add regions or refresh the photos; it keeps every answer in `tools/.life-cache`, so a rerun fetches only what is new.
