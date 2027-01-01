# Lift routes

[data/lifts.json](lifts.json) is a derivative database from [OpenSkiMap](https://openskimap.org/) and © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). It is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The January 1, 2027 extract uses the [worldwide lift download](https://tiles.openskimap.org/geojson/lifts.geojson).

Each resort key holds a list of routes. Each route contains the lift name, reference, and an array of alternating east and south offsets in meters from the resort coordinates in `tahoe_snow/config.py`. Offsets use 111,195 meters per degree of latitude and that distance times the cosine of the resort latitude per degree of longitude. Lines are rounded to meters and simplified to within four meters. The catalog includes operating infrastructure, which can still be closed on any given day.

To rebuild, download the GeoJSON and run `python tools/build_lift_maps.py /path/to/lifts.geojson` from `snow/`. The mapping in `tools/lift_areas.json` links resort keys to OpenSkiMap ski areas. Check it when ski areas change names or boundaries. The shared Base to Base Gondola appears on both the Alpine Meadows and Palisades maps.

Run `python tools/build_lift_terrain.py` after rebuilding the routes. It uses curl, NumPy, Pillow, and SciPy to sample [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) ([source credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). The binary file contains a JSON header followed by a newline and one 96 × 96 byte grid per resort. The header gives the grid size and each resort’s byte offset, east and south center offsets, radius, minimum elevation, and maximum elevation in meters.

The opening view points from a weighted cluster of low lift terminals toward the highest terminals. On mountains with several faces this estimates the general uphill direction. Terrain relief is exaggerated for readability. Drag horizontally to rotate, tap the compass to reset, or zoom in and drag to pan. The scale shows horizontal distance.

Status comes from each resort's lift report. A dotted line means there is no matched status. The report can include lifts missing from the route data.
