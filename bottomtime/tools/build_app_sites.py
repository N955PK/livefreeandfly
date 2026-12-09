"""Build the offline app catalog from the reviewed pilot, without network access."""
import json
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
# what follows a destination's name where it is shown; Curaçao is a country of its own
COUNTRIES = {'monterey': 'California', 'catalina': 'California', 'bonaire': 'Caribbean Netherlands',
             'grand-cayman': 'Cayman Islands', 'cozumel': 'Mexico'}
REGIONS = {'monterey': 'Monterey', 'catalina': 'Catalina', 'curacao': 'Curaçao',
           'bonaire': 'Bonaire', 'grand-cayman': 'Grand Cayman', 'cozumel': 'Cozumel'}


def build():
    pilot = APP / 'data/dive-sites/pilot'
    features = json.loads((pilot / 'sites.geojson').read_text())['features']
    # the deepest point of a site, where its source gives one (metres), and where to draw a site whose published
    # position is on land or on the waterline (tools/build_site_shores.py)
    depths = {}
    for raw in sorted((pilot / 'raw').glob('opendivemap-*.json')):
        for f in json.loads(raw.read_text()).get('features', []):
            d = f['properties'].get('max_depth')
            if isinstance(d, (int, float)) and 1 <= d <= 200:
                depths['odm:' + f['properties']['id']] = d
    off = pilot / 'offshore.json'
    offshore = json.loads(off.read_text()) if off.exists() else {}
    sites = []
    for feature in features:
        row = feature['properties']
        if row['review_status'] != 'published_unverified':
            continue
        lon, lat = feature['geometry']['coordinates']
        sites.append(dict(id=row['id'], name=row['name'], region=row['region'], lat=lat, lon=lon,
                          aliases=row['aliases'], role=row['coordinate_role'], quality=row['coordinate_quality'],
                          source=row['source'], sourceUrl=row['source_url'], links=row['guide_links'],
                          entry=row.get('entry'), depth=row.get('depth') or depths.get(row['id']), reviewStatus=row['review_status']))
        if row['id'] in offshore:
            sites[-1]['at'] = offshore[row['id']]
    catalog = dict(version='2026-12-09-pilot', regions=REGIONS, countries=COUNTRIES, sites=sites, license='ODbL-1.0',
                   licenseUrl='https://opendatacommons.org/licenses/odbl/1-0/')
    (APP / 'sites.json').write_text(json.dumps(catalog, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'Bundled {len(sites)} published, unverified site references.')


if __name__ == '__main__':
    build()
