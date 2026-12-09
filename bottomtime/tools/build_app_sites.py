"""Build the offline app catalog from the reviewed pilot, without network access."""
import json
import math
import re
import unicodedata
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
# what follows a destination's name where it is shown; Curaçao is a country of its own
COUNTRIES = {'monterey': 'California', 'catalina': 'California', 'bonaire': 'Caribbean Netherlands',
             'grand-cayman': 'Cayman Islands', 'cozumel': 'Mexico'}
REGIONS = {'monterey': 'Monterey', 'catalina': 'Catalina', 'curacao': 'Curaçao',
           'bonaire': 'Bonaire', 'grand-cayman': 'Grand Cayman', 'cozumel': 'Cozumel'}


GENERIC = {'reef', 'dive', 'site', 'the'}


def _tokens(site):
    """The words that tell a site's name apart: no bracketed numbers, no generic words, not the destination's own name."""
    text = re.sub(r'\([^)]*\)', '', site['name'])
    text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode().lower().replace('thousand', '1000')
    words = set(re.sub(r'[^a-z0-9]+', ' ', text).split())
    return words - GENERIC - set(REGIONS[site['region']].lower().split())


def _km(a, b):
    x = math.radians(b['lon'] - a['lon']) * math.cos(math.radians((a['lat'] + b['lat']) / 2))
    return 6371 * math.hypot(x, math.radians(b['lat'] - a['lat']))


def merge_same(sites):
    """Two records close together, one's name contained in the other's ("Mushroom Forest" and "Mushroom Forest & Blue
    Room"), are one site listed twice. The record with a guide is kept, under the shorter name; the other name stays
    as an alias, so either still finds it."""
    out = []
    for s in sites:
        twin = next((o for o in out if o['region'] == s['region'] and _km(o, s) < 1.2 and _tokens(o) and _tokens(s)
                     and (_tokens(o) <= _tokens(s) or _tokens(s) <= _tokens(o))), None)
        if not twin:
            out.append(s)
            continue
        keep, drop = (s, twin) if len(s['links']) > len(twin['links']) else (twin, s)
        names = [keep['name'], drop['name']]
        merged = dict(keep, name=min(names, key=len), depth=keep.get('depth') or drop.get('depth'),
                      links=keep['links'] or drop['links'])
        merged['aliases'] = sorted({n for n in names + keep['aliases'] + drop['aliases'] if n != merged['name']})
        out[out.index(twin)] = merged
    return out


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
    sites = merge_same(sites)
    catalog = dict(version='2026-12-09-pilot', regions=REGIONS, countries=COUNTRIES, sites=sites, license='ODbL-1.0',
                   licenseUrl='https://opendatacommons.org/licenses/odbl/1-0/')
    (APP / 'sites.json').write_text(json.dumps(catalog, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'Bundled {len(sites)} published, unverified site references.')


if __name__ == '__main__':
    build()
