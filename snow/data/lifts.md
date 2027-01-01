# Lift routes

[data/lifts.json](lifts.json) is a derivative database from [OpenSkiMap](https://openskimap.org/) and © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). It is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The January 1, 2027 extract uses the [worldwide lift download](https://tiles.openskimap.org/geojson/lifts.geojson).

Each resort key holds a list of routes. Each route contains the lift name, reference, and an array of alternating east and south offsets in meters from the resort coordinates in `tahoe_snow/config.py`. Offsets use 111,195 meters per degree of latitude and that distance times the cosine of the resort latitude per degree of longitude. Lines are rounded to meters and simplified to within four meters. The catalog includes operating infrastructure, which can still be closed on any given day.

To rebuild, download the GeoJSON and run `python tools/build_lift_maps.py /path/to/lifts.geojson` from `snow/`. The mapping in `tools/lift_areas.json` links resort keys to OpenSkiMap ski areas. Check it when ski areas change names or boundaries. The shared Base to Base Gondola appears on both the Alpine Meadows and Palisades maps.

Map shading comes from the same regional Terrain Tiles elevation grids used in the main map. Contours show relative relief only. Status comes from each resort's lift report. A dotted line means there is no matched status. The report can include lifts missing from the route data.
