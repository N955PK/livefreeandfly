"""Build the offline app catalog from the reviewed pilot, without network access."""
import json
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
REGIONS = {'monterey': 'Monterey', 'catalina': 'Catalina', 'curacao': 'Curaçao',
           'bonaire': 'Bonaire', 'grand-cayman': 'Grand Cayman', 'cozumel': 'Cozumel'}


def build():
    features = json.loads((APP / 'data/dive-sites/pilot/sites.geojson').read_text())['features']
    sites = []
    for feature in features:
        row = feature['properties']
        if row['review_status'] != 'published_unverified':
            continue
        lon, lat = feature['geometry']['coordinates']
        sites.append(dict(id=row['id'], name=row['name'], region=row['region'], lat=lat, lon=lon,
                          aliases=row['aliases'], role=row['coordinate_role'], quality=row['coordinate_quality'],
                          source=row['source'], sourceUrl=row['source_url'], links=row['guide_links'],
                          entry=row.get('entry'), depth=row.get('depth'), reviewStatus=row['review_status']))
    catalog = dict(version='2026-12-09-pilot', regions=REGIONS, sites=sites, license='ODbL-1.0',
                   licenseUrl='https://opendatacommons.org/licenses/odbl/1-0/')
    (APP / 'sites.json').write_text(json.dumps(catalog, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'Bundled {len(sites)} published, unverified site references.')


if __name__ == '__main__':
    build()
