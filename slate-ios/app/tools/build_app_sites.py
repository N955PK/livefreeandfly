"""Build the offline app catalog (sites.json) from the editable CSV, without network access.

The CSV, data/dive-sites/dive-sites.csv, is the list you edit: change a row, add a row, or put
"yes" in its `remove` column. A row that is
the same site as another is removed by putting that other row's id in its `remove` column: dives linked to it move to that site. Rows from the reviewed pilot that are not in the CSV yet are
appended to it on the next build, so your edits are never overwritten.

A destination ("region") is defined in the same file: a row's `region` is its short key (lowercase, no
spaces), `region_name` is the name to show and `country`, if filled, follows it ("Cozumel, Mexico"). Fill them
on one row of a new region; the rest can leave them blank.
"""
import csv
import json
import math
import re
import unicodedata
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
CSV_PATH = APP / 'data/dive-sites/dive-sites.csv'
# what follows a destination's name where it is shown; Curaçao is a country of its own
# destinations that share one name on the map seen from far off, where their own names would lie on top of each other
GROUPS = {'curacao': 'Dutch Caribbean', 'bonaire': 'Dutch Caribbean'}
SEED_COUNTRIES = {'monterey': 'California', 'catalina': 'California', 
             'grand-cayman': 'Cayman Islands', 'cozumel': 'Mexico'}
SEED_REGIONS = {'monterey': 'Monterey', 'catalina': 'Catalina', 'curacao': 'Curaçao',
           'bonaire': 'Bonaire', 'grand-cayman': 'Grand Cayman', 'cozumel': 'Cozumel'}
COLUMNS = ['id', 'name', 'region', 'region_name', 'country', 'lat', 'lon', 'depth_m', 'entry', 'aliases', 'source', 'source_url',
           'remove', 'role', 'quality', 'draw_lat', 'draw_lon', 'links']
ENTRIES = {'', 'shore', 'boat'}


GENERIC = {'reef', 'dive', 'site', 'the'}


def _tokens(site):
    """The words that tell a site's name apart: no bracketed numbers, no generic words, not the destination's own name."""
    text = re.sub(r'\([^)]*\)', '', site['name'])
    text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode().lower().replace('thousand', '1000')
    words = set(re.sub(r'[^a-z0-9]+', ' ', text).split())
    return words - GENERIC - set(SEED_REGIONS[site['region']].lower().split())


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


def regions_of(rows):
    """key -> name, and key -> country, from the rows that fill them in; rows that disagree are an error."""
    regions, countries = {}, {}
    for r in rows:
        k = r['region']
        if not re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+)*', k):
            raise SystemExit(f'Row "{r["name"]}": region {k!r} must be lowercase letters, digits and hyphens, e.g. "grand-cayman"')
        for col, into in (('region_name', regions), ('country', countries)):
            if r[col] and into.setdefault(k, r[col]) != r[col]:
                raise SystemExit(f'Region {k!r} has two different {col} values: {into[k]!r} and {r[col]!r}')
    missing = sorted({r['region'] for r in rows} - set(regions))
    if missing:
        raise SystemExit(f'Fill in region_name on one row of each new region: {", ".join(missing)}')
    # the six pilot destinations keep their order; destinations you add follow
    order = [k for k in SEED_REGIONS if k in regions] + [k for k in regions if k not in SEED_REGIONS]
    return {k: regions[k] for k in order}, {k: countries[k] for k in order if k in countries}


# OpenDiveMap lists every site in four regions as a boat entry: a default, not a fact, so entry stays blank.
def pilot_rows():
    """The reviewed pilot's published records, as CSV rows."""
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
    found = []
    for feature in features:
        p = feature['properties']
        if p['review_status'] != 'published_unverified':
            continue
        lon, lat = feature['geometry']['coordinates']
        found.append(dict(id=p['id'], name=p['name'], region=p['region'], lat=lat, lon=lon, aliases=p['aliases'],
                          role=p['coordinate_role'], quality=p['coordinate_quality'], source=p['source'],
                          sourceUrl=p['source_url'], links=p['guide_links'], entry=p.get('entry'),
                          depth=p.get('depth') or depths.get(p['id']), at=offshore.get(p['id'])))
    rows = []
    for s in merge_same(found):
        at = s.get('at') or ['', '']
        rows.append({'id': s['id'], 'name': s['name'], 'region': s['region'], 'region_name': SEED_REGIONS[s['region']],
                     'country': SEED_COUNTRIES.get(s['region'], ''), 'lat': s['lat'], 'lon': s['lon'],
                     'depth_m': s.get('depth') or '', 'entry': '', 'aliases': '; '.join(s['aliases']),
                     'source': s['source'], 'source_url': s['sourceUrl'], 'remove': '', 'role': s['role'],
                     'quality': s['quality'], 'draw_lat': at[0], 'draw_lon': at[1],
                     'links': json.dumps(s['links'], ensure_ascii=False) if s['links'] else ''})
    return rows


def read_csv():
    if not CSV_PATH.exists():
        return []
    with CSV_PATH.open(newline='', encoding='utf-8-sig') as f:
        return [{c: (row.get(c) or '').strip() for c in COLUMNS} for row in csv.DictReader(f)]


def write_csv(rows):
    CSV_PATH.parent.mkdir(parents=True, exist_ok=True)
    with CSV_PATH.open('w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS, lineterminator='\n')
        w.writeheader()
        w.writerows(rows)


def slug(name):
    plain = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', '-', plain.lower()).strip('-') or 'site'


def number(value, what, row, low, high):
    try:
        x = float(value)
    except ValueError:
        raise SystemExit(f'{what} must be a number in row "{row["name"] or row["id"]}": {value!r}')
    if not low <= x <= high:
        raise SystemExit(f'{what} out of range in row "{row["name"] or row["id"]}": {x}')
    return x


def sync(rows):
    """Fill in blank ids and append pilot records the CSV has not seen. Returns (rows, added, new_ids)."""
    known = {r['id'] for r in rows if r['id']}
    for r in rows:
        if not r['id'] and r['name']:
            base = 'my:' + slug(r['name'])
            r['id'], n = base, 2
            while r['id'] in known:
                r['id'], n = f'{base}-{n}', n + 1
            known.add(r['id'])
    fresh = [r for r in pilot_rows() if r['id'] not in known]
    return rows + fresh, len(fresh)


def site(r):
    lat = number(r['lat'], 'lat', r, -90, 90)
    lon = number(r['lon'], 'lon', r, -180, 180)
    if r['entry'] not in ENTRIES:
        raise SystemExit(f'entry must be blank, shore or boat in row "{r["name"]}"')
    mine = r['id'].startswith('my:')
    out = dict(id=r['id'], name=r['name'], region=r['region'], lat=lat, lon=lon,
               aliases=[a.strip() for a in r['aliases'].split(';') if a.strip()],
               role=r['role'] or 'site_reference', quality=r['quality'] or ('added_by_hand' if mine else 'published_unverified'),
               source=r['source'] or ('Added by hand' if mine else ''), sourceUrl=r['source_url'],
               links=json.loads(r['links']) if r['links'] else [],
               entry=r['entry'] or None,
               depth=int(number(r['depth_m'], 'depth_m', r, 0, 400)) if r['depth_m'] else None,
               reviewStatus='published_unverified')
    # Bonaire numbers its shore sites and letters Klein Bonaire's: "Salt Pier (49)". The name is the name; the number is kept beside it.
    m = re.match(r'^(.*\S)\s*\(([0-9]{1,2}|[A-Z])\)$', r['name'])
    if m:
        out['name'], out['num'] = m.group(1), m.group(2)
    if r['draw_lat'] and r['draw_lon']:
        out['at'] = [number(r['draw_lat'], 'draw_lat', r, -90, 90), number(r['draw_lon'], 'draw_lon', r, -180, 180)]
    return out


def build():
    rows, added = sync(read_csv())
    for r in rows:
        if not r['name'] and any(r.values()):
            raise SystemExit(f'A row has no name: {r}')
    rows = [r for r in rows if r['name']]
    REGIONS, COUNTRIES = regions_of(rows)
    ids = [r['id'] for r in rows]
    dupes = sorted({i for i in ids if ids.count(i) > 1})
    if dupes:
        raise SystemExit(f'Duplicate ids in the CSV: {", ".join(dupes)}')
    kept = {r['id'] for r in rows if r['remove'].lower() not in ('yes', 'y', 'true', '1', 'x') and r['remove'] not in ids}
    moved = {r['id']: r['remove'] for r in rows if r['remove'] in ids}
    for old, new in moved.items():
        if new not in kept:
            raise SystemExit(f'{old} is marked the same site as {new}, which is not in the list')
    sites = [site(r) for r in rows if r['id'] in kept]
    write_csv(rows)
    groups = {**GROUPS, **{k: country for k, country in COUNTRIES.items() if country in ('Belize', 'Azores')}}   # destinations of one place, grouped on the map
    catalog = dict(version='2026-12-09-pilot', regions=REGIONS, countries=COUNTRIES, groups=groups, sites=sites, moved=moved, license='ODbL-1.0',
                   licenseUrl='https://opendatacommons.org/licenses/odbl/1-0/')
    (APP / 'sites.json').write_text(json.dumps(catalog, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'Bundled {len(sites)} sites from {CSV_PATH.relative_to(APP)} ({len(rows) - len(sites)} removed, {added} new from the pilot).')


if __name__ == '__main__':
    build()
