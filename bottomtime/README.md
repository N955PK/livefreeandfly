# bottom/time

A dive logbook. One page, no build step. Dives live in the browser, on your device; a backup is a file you save.

## Bringing dives in from a Shearwater Teric

Export a database from Shearwater Cloud, then:

    python3 tools/shearwater_db_to_bottomtime.py Shearwater_Cloud.db my-dives.json

and import `my-dives.json` under More. Importing again skips dives already there.

## Map

The Map tab plots your dives on a world map (`land.txt` holds the world's coastlines and `coast.txt` a finer set in 5-degree tiles, used when zoomed in and made by `tools/mkcoast.py`; both drawn from Natural Earth, public domain). Around the known dive destinations it uses `shore.txt`, the true shoreline from OpenStreetMap (ODbL), and `sat/` holds a satellite picture of each (Sentinel-2 cloudless 2016 by EOX, CC BY 4.0); both are bundled, made by `tools/build_site_shores.py` and `tools/build_site_imagery.py`. Shearwater exports carry no GPS, so places come from site names (a built-in list of dive destinations), from nearby dives on the same trip, or from you: dives it cannot place are listed under the map, and "Place" lets you pick a destination or type coordinates. The place is saved on the dives (`lat`, `lon`, `loc`) and syncs like everything else. Nothing is sent to a map service.
