"""Rebuild the review pilot offline from the checked-in factual snapshots."""

import csv
import hashlib
import html
import json
import math
import re
import unicodedata
from collections import Counter
from difflib import SequenceMatcher
from itertools import combinations
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1] / 'data/dive-sites/pilot'
LICENSE = 'https://opendatacommons.org/licenses/odbl/1-0/'


def clean_name(name):
    return ' '.join(html.unescape(name or '').split())


def match_name(name):
    name = re.sub(r'\s*\(\d+\)$', '', clean_name(name))
    name = unicodedata.normalize('NFKD', name.casefold())
    name = ''.join(c for c in name if not unicodedata.combining(c))
    return ' '.join(re.sub(r'[^\w\s]', ' ', name).split())


def degrees_minutes(value):
    degrees, minutes = value
    if not 0 <= minutes < 60:
        raise ValueError('Minutes outside [0, 60)')
    return math.copysign(abs(degrees) + minutes / 60, degrees)


def distance_m(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, [*a, *b])
    h = math.sin((lat2-lat1)/2)**2 + math.cos(lat1)*math.cos(lat2)*math.sin((lon2-lon1)/2)**2
    return 6371008.8 * 2 * math.asin(min(1, math.sqrt(h)))


def in_cozumel(point):
    # Review envelope for the island and adjacent reefs; excludes the mainland.
    # This is an acquisition scope, not a legal or marine-park boundary.
    x, y = point
    polygon = [(-87.10,20.20), (-86.65,20.20), (-86.65,20.70),
               (-86.90,20.70), (-87.02,20.50), (-87.10,20.35)]
    inside = False
    for (a,b), (c,d) in zip(polygon, polygon[1:] + polygon[:1]):
        if (b > y) != (d > y) and x < (c-a)*(y-b)/(d-b)+a:
            inside = not inside
    return inside


def read(name):
    return json.loads((ROOT / name).read_text())


def write(name, value):
    (ROOT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False)+'\n')


def record(identifier, name, region, coords, source, source_url, role='source_site_point'):
    return {'id': identifier, 'name': clean_name(name), 'original_name': name,
            'region': region, 'coordinates': coords, 'coordinate_role': role,
            'accuracy_m': None, 'coordinate_quality': 'published_unverified',
            'crs': 'EPSG:4326', 'source': source, 'source_url': source_url,
            'retrieved_on': '2026-12-09', 'aliases': [], 'guide_links': [],
            'automatic_logbook_placement': False, 'license': 'ODbL-1.0'}


def feature(row):
    return {'type': 'Feature', 'id': row['id'],
            'geometry': {'type': 'Point', 'coordinates': row['coordinates']},
            'properties': {k:v for k,v in row.items() if k != 'coordinates'}}


def export(name, rows):
    write(name+'.geojson', {'type':'FeatureCollection', 'license':LICENSE,
          'attribution':'OpenDiveMap contributors; © OpenStreetMap contributors (via Scuba Guide); Slate factual compilation, with individual source links.',
          'features':[feature(r) for r in rows]})
    fields = ['id','name','region','latitude','longitude','coordinate_role','accuracy_m',
              'coordinate_quality','source','source_url','license','aliases','guide_links','review_reason',
              'review_status','crs','source_datum','datum_assumption','original_position',
              'automatic_logbook_placement','original_name','retrieved_on','review_ids']
    with (ROOT / (name+'.csv')).open('w', newline='') as out:
        writer = csv.DictWriter(out, fieldnames=fields)
        writer.writeheader()
        for r in rows:
            values = {k:r.get(k, '') for k in fields}
            values.update(latitude=r['coordinates'][1], longitude=r['coordinates'][0])
            for k in ['aliases','guide_links','review_ids']:
                values[k] = json.dumps(values[k], ensure_ascii=False)
            writer.writerow(values)


def build():
    regions, manifest = read('regions.json'), read('sources.json')
    for source in manifest['sources']:
        actual = hashlib.sha256((ROOT / source['source_file']).read_bytes()).hexdigest()
        assert actual == source['snapshot_sha256'], source['id']+' snapshot changed'
    sites, candidates, excluded, review = [], [], [], []
    checks = read('spot-checks.json')
    conflicts = {r['id']:r for r in checks['comparisons']}
    for region in regions:
        data = read('raw/opendivemap-'+region+'.json')
        assert len(data['features']) == data['numberMatched'] == data['numberReturned']
        assert not any(link['rel']=='next' for link in data['links'])
        names = Counter(match_name(f['properties']['name']) for f in data['features'])
        for f in data['features']:
            p, xy = f['properties'], f['geometry']['coordinates']
            row = record('odm:'+p['id'], p['name'], region, xy, 'OpenDiveMap',
                         'https://api.opendivemap.com/v1/sites/'+p['id'])
            row.update(upstream=p.get('tags',{}), max_depth_m=p.get('max_depth'),
                       entry=p.get('entry'), topologies=p.get('topologies',[]),
                       license_evidence='https://opendivemap.com/about')
            for k,v in p.get('tags',{}).items():
                if k.startswith('names_'):
                    row['aliases'].extend(v if isinstance(v,list) else [v])
            url = p.get('tags',{}).get('ssi_url')
            if url:
                row['guide_links'].append({'url':url,'type':'upstream_guide','reuse':'link_only'})
            if row['id'] in conflicts:
                reference = conflicts[row['id']]
                row['review_reason'] = 'Large position disagreement with same-named official mooring; site/mooring identity needs review'
                row['position_conflict'] = {'reference_url':checks['source_url'],
                    'reference_date':checks['source_date'], 'reference_role':'mooring',
                    'reference_coordinates':reference['official_coordinates'],
                    'distance_m':round(distance_m(xy,reference['official_coordinates']))}
                candidates.append(row)
            elif region == 'cozumel' and not in_cozumel(xy):
                row['review_reason'] = 'Outside Cozumel island/reef scope; mainland-area query result'
                excluded.append(row)
            elif match_name(row['name']) in {'cozumel','no name reef'}:
                row['review_reason'] = 'Generic destination or unnamed reef; identity unresolved'
                candidates.append(row)
            elif names[match_name(row['name'])] > 1:
                row['review_reason'] = 'Repeated name in same source; competing positions retained for review'
                candidates.append(row)
            else:
                sites.append(row)
    for f in read('raw/osm-regional.geojson')['features']:
        p, xy = f['properties'], f['geometry']['coordinates']
        region = next(r for r,c in regions.items() if c['bbox'][0]<=xy[0]<=c['bbox'][2]
                      and c['bbox'][1]<=xy[1]<=c['bbox'][3])
        row = record('osm:'+p['osm_type']+'/'+str(p['osm_id']), p.get('name'), region,
                     xy, 'OpenStreetMap via Scuba Guide', p['osm_url'],
                     'source_site_point' if p['osm_type']=='node' else 'representative_area_point')
        row.update(aliases=p.get('alt_names',[]), osm_version=p.get('osm_version'),
                   source_updated_at=p.get('osm_timestamp'), snapshot_date=p.get('fetched'),
                   source_tags=p.get('tags',{}), license_evidence='https://scuba.guide/spots')
        if p.get('status') == 'excluded' or not row['name']:
            row['review_reason'] = p.get('reason') or 'Unnamed or excluded upstream'
            excluded.append(row)
            continue
        if p.get('group') != 'dive' or row['name'].casefold() == 'diving area':
            row['review_reason'] = 'Wreck-only feature or generic area; precise dive-site identity unconfirmed'
            candidates.append(row)
            continue
        matches = []
        for other in sites + candidates:
            if other['region'] != region:
                continue
            a,b = match_name(row['name']),match_name(other['name'])
            if a == b or SequenceMatcher(None,a,b).ratio() >= .76 or distance_m(xy,other['coordinates']) < 80:
                matches.append({'id':other['id'],'distance_m':round(distance_m(xy,other['coordinates']))})
        if matches:
            row['review_reason'] = 'Possible existing site under same or similar name; no automatic merge'
            row['possible_matches'] = matches
            candidates.append(row)
        else:
            sites.append(row)
    for p in read('california.json')['records']:
        xy = [round(degrees_minutes(p['longitude_dm']),8),round(degrees_minutes(p['latitude_dm']),8)]
        row = record('slate:ca:'+p['id'],p['name'],p['region'],xy,
                     'California Diving News (individual coordinate facts)',p['url'],p['coordinate_role'])
        row.update(aliases=p['aliases'], original_position=p['original_position'],
                   source_datum=None, crs='EPSG:4326',
                   datum_assumption='WGS84_assumed_not_transformed',
                   coordinate_quality='published_datum_unconfirmed',
                   rights_basis='Individual factual transcription; article/media not licensed or copied',
                   position_label=p.get('position_label'),
                   additional_positions=p.get('additional_positions',[]))
        row['guide_links'] = [{'url':p['url'],'type':'guide','reuse':'link_only'}]
        sites.append(row)
    wiki = read('wikimedia.json')
    for p in wiki['records']:
        row = record('wiki:'+p['id'],p['name'],p['region'],[p['longitude'],p['latitude']],
                     p['source'],p['url'],p['coordinate_role'])
        row.update(aliases=p['aliases'], coordinate_quality='published_unverified',
                   datum_assumption='WGS84_assumed_not_transformed',
                   rights_basis='Individual factual transcription; article text, maps and media not copied',
                   retrieved_on=wiki['retrieved_on'])
        row['guide_links'] = [{'url':p['url'],'type':'guide','reuse':'link_only'}]
        sites.append(row)
    # Review proximity and repeated-name issues separately; never collapse geometry.
    for a,b in combinations(sites,2):
        if a['region'] != b['region']:
            continue
        distance = distance_m(a['coordinates'],b['coordinates'])
        similarity = SequenceMatcher(None,match_name(a['name']),match_name(b['name'])).ratio()
        if distance < 80 or similarity >= .76:
            review.append({'ids':[a['id'],b['id']], 'names':[a['name'],b['name']],
                           'region':a['region'], 'distance_m':round(distance),
                           'reason':'Nearby or similarly named records; verify distinct identities and coordinate roles'})
    for row in candidates:
        review.append({'ids':[row['id']], 'region':row['region'],
                       'reason':row['review_reason'], 'possible_matches':row.get('possible_matches',[]),
                       'position_conflict':row.get('position_conflict')})
    for i,item in enumerate(review,1):
        item['review_id'] = 'review-'+str(i).zfill(4)
    for group,status in [(sites,'published_unverified'),(candidates,'needs_review'),(excluded,'excluded')]:
        for row in group:
            row['review_ids'] = [item['review_id'] for item in review
                                if row['id'] in item['ids'] or any(m['id']==row['id'] for m in item.get('possible_matches',[]))]
            row['review_status'] = 'needs_review' if row['review_ids'] else status
    released = {r['id']:r for r in read('released.json')['records']}
    for row in sites:
        if row['id'] in released:
            row['review_status'] = 'published_unverified'
            row['release_note'] = 'Held by name/proximity review; released with a Wikimedia coordinate at the same feature'
            row['wikimedia_reference'] = {'url':released[row['id']]['wiki'],'point':released[row['id']]['wiki_point']}
    assert released.keys() <= {r['id'] for r in sites}, 'released id is not a main record'
    for group in [sites,candidates,excluded]:
        group.sort(key=lambda r:(r['region'],r['name'].casefold(),r['id']))
    all_rows = sites+candidates+excluded
    assert len({r['id'] for r in all_rows}) == len(all_rows)
    for r in all_rows:
        x,y = r['coordinates']
        assert all(math.isfinite(v) for v in [x,y]) and -180<=x<=180 and -90<=y<=90
        assert r['source_url'].startswith('https://') and r['license']
        assert r['accuracy_m'] is None and r['automatic_logbook_placement'] is False
    assert all(any(r['region']==region for r in sites) for region in regions)
    for name,rows in [('sites',sites),('candidates',candidates),('excluded',excluded)]:
        export(name,rows)
    write('review-queue.json',review)
    counts = {region:{'sites':sum(r['region']==region for r in sites),
                     'candidates':sum(r['region']==region for r in candidates),
                     'excluded':sum(r['region']==region for r in excluded)} for region in regions}
    summary = {'regions':counts,'sites':len(sites),'candidates':len(candidates),
               'excluded':len(excluded),'review_items':len(review),
               'sources':dict(Counter(r['source'] for r in sites)),
               'coordinate_roles':dict(Counter(r['coordinate_role'] for r in sites)),
               'surveyed_or_field_verified':0,'automatic_placement_enabled':False}
    write('coverage.json',summary)
    print(json.dumps(summary,ensure_ascii=False,indent=2))


if __name__ == '__main__':
    build()
