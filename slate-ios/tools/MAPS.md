# Slate offline maps

Run from `slate-ios`. The app reads only bundled files from `app/atlas` for these layers. The satellite view remains separate. Run `npm run web` to check the web bundle and `npm run sync` on the build Mac before rebuilding in Xcode.

## Coastlines

The files named `c*.bin` in [the atlas](../app/atlas/) form a derivative database from © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), distributed under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The source was the January 1, 2027 [split land polygon shapefile](https://osmdata.openstreetmap.de/data/land-polygons.html), EPSG 4326. These credits and the license apply to the coastline database separately from NOAA data.

Use a little-endian host with a C++17 compiler, unzip, and Python 3.

```sh
set -eo pipefail
curl -fL https://osmdata.openstreetmap.de/download/land-polygons-split-4326.zip -o /tmp/land.zip
g++ -O3 -std=c++17 tools/shore.cpp -o /tmp/shore
unzip -p /tmp/land.zip '*.shp' | /tmp/shore 4 > /tmp/shore.bin
python3 tools/pack_shore.py /tmp/shore.bin
```

The pipeline simplifies at 4 m angular tolerance at the equator and rounds to 1/50,000 degree. This is a rendering tolerance. Actual shoreline accuracy varies with survey quality and tides. Each file starts at the southwest corner named in degrees and contains a 10 by 10 degree block. Each occupied degree has a byte index (row from south times ten plus column from west), a little-endian uint32 payload length, and rings. Each ring uses an unsigned base-128 count and pairs of zigzag varint deltas from that degree's southwest corner. A single zero byte means the whole block is water.

## Depth contours

Use Python 3 with NumPy, SciPy, Rasterio, Shapely, and ContourPy. Place the following public rasters in one directory outside the repo.

* [NOAA ETOPO 2022](https://doi.org/10.25921/fd45-gt74) provides the [60 arc-second surface](https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/ETOPO_2022_v1_60s_N90W180_surface.tif) as `global.tif`. From the [15 arc-second directory](https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/15s/15s_surface_elev_gtif/), save `ETOPO_2022_v1_15s_<tile>_surface.tif` as `<tile>.tif` for N15W075, N30W090, N30W165, N45W030, N45W045, N45W120, N45W135, and S15W150.
* [NOAA CUDEM](https://www.ncei.noaa.gov/products/coastal-elevation-models) supplies 1/9 arc-second tiles for parts of Monterey, Maui, and Hawaiʻi Island. Download the files in `cudem.txt` from the NOAA Open Data bucket, retaining each basename.
* [NOAA Southern California Coastal Relief Model, version 2](https://www.ncei.noaa.gov/products/coastal-relief-model) supplies Catalina. Extract `socal_1as_-119_33.tif` from the [1 arc-second archive](https://www.ngdc.noaa.gov/mgg/coastal/crm/data/geotiff/southern_calif_crm_v2_geotiff.zip).

```sh
mkdir -p /tmp/dems
while read -r key; do
  curl -fL "https://noaa-nos-coastal-lidar-pds.s3.amazonaws.com/$key" -o "/tmp/dems/${key##*/}"
done < tools/cudem.txt
python3 tools/build_depths.py /tmp/dems
node --test app/tools/atlas.test.cjs app/tools/sites.test.cjs
```

The independent depth file begins with one line of JSON. Each row holds the byte offset from the end of that line, byte length, level of detail, west, south, east, north, and degrees per coordinate unit. A band holds a depth in meters and payload length as little-endian uint32 values. Each ring has a uint32 count, then pairs of uint16 coordinates relative to the southwest corner.

Map contours are generalized model estimates. Grid intervals are about 1,850 m globally, 460 m around catalog destinations, 31 m around Catalina, and 10 m in the resampled CUDEM areas. Source surveys, coverage, reference levels, and dates vary. No tide correction is applied. These layers are unsuitable for navigation or dive planning.

## Additional reef coverage

The GeoJSON files in `reef-areas/` are rectangular selections from the public directory map bounds. Upload one at a time under My Areas in the [Allen Coral Atlas](https://allencoralatlas.org/) and request Bathymetry. The satellite method depends on visible bottom. Check actual availability, nodata, units, and the license with each returned raster before adding any data.

Slate includes generalized contours for Curaçao and Bonaire adapted from [Allen Coral Atlas (2020)](https://doi.org/10.5281/zenodo.3833242), © 2020 Allen Coral Atlas Partnership and Vulcan, Inc., licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Rebuild from both composite bathymetry exports with Python, NumPy, Rasterio, SciPy, contourpy, and Shapely 2.

```sh
python3 tools/build_reefs.py /path/to/Bonaire.zip /path/to/Bonaire.tif /path/to/Curacao.zip /path/to/Curacao.tif
node --test app/tools/atlas.test.cjs
```

The 10 m satellite grid stores depths in centimeters, with zero for missing data. Apparent shallows extend into deep water offshore. The converter starts at depths up to 5 m near substantial gaps used as a shoreline proxy. It limits growth through progressively deeper water, smooths the retained estimates, and simplifies the geometry. This heuristic can omit real reefs or retain errors. Blank areas have no implied depth. These estimates are unsuitable for navigation or dive planning.

The separate reefs.bin uses the depth format with detail level 3. Bands end at 5, 10, and 15 m. Records with the high bit set on the depth contain contour lines that may be open. Only these lines are stroked and labeled so coverage boundaries never become depth readings.


### Dutch Caribbean survey contours

The Royal Netherlands Navy Hydrographic Service publishes [Bathymetry Caribbean South](https://data.overheid.nl/en/dataset/81523-bathymetry-caribbean-south) under the Public Domain Mark. Download the two 20 m UTM zone 19N subsets before rebuilding. The source may change between releases.

```sh
base='https://inspire.bathy.online/geoserver/Carib_S/wcs?service=WCS&version=1.0.0&request=GetCoverage&coverage=Carib_S%3ACaribbean%20South&crs=EPSG:32619&format=GeoTIFF'
curl -fLsS "$base&bbox=560880,1324400,589280,1364280&width=1420&height=1994" -o Bonaire.tif
curl -fLsS "$base&bbox=478220,1321020,541380,1371920&width=3158&height=2545" -o Curacao.tif
```

The builder projects negative sea floor elevations onto the satellite grid for alignment. The survey retains its original 20 m resolution. Only lines at 20, 30, 40, 60, and 100 m are added. Shallow shading takes precedence where the two sources disagree. The builder leaves gaps at missing data and never uses the survey boundary as a contour. Source dates and vertical reference levels may differ. These contours are for visual context only.
