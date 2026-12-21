#!/usr/bin/env python3
"""Builds Slate's marine life guide: app/life/species.json and a photo of each species (app/life/img, app/life/thumb).

Which species: those iNaturalist observers have reported, research grade, at least MIN_SEEN times within RADIUS km of one
of the dive regions in sites.json (MIN_BIG for sharks and rays, turtles, and marine mammals, which are seen and photographed
far less often than reef life), in the groups divers meet (fish, sharks and rays, turtles, marine mammals, molluscs,
crustaceans, echinoderms, cnidarians, sponges, tunicates, worms, flatworms, comb jellies). WoRMS, the World Register of
Marine Species, decides what lives in the sea (the sea, or brackish water but not fresh); a species it does not know is kept only from a group that is all marine.

The photo: the first freely licensed one (CC0, CC BY or CC BY-SA, or public domain) among the species' own photos on
iNaturalist, else the most liked research-grade observation photo under those licenses. It is saved 1200 px on its
longest side, with a 480 px copy for lists and cards, and its author and license go into species.json for the credit.

The map of where each species is seen: iNaturalist's research-grade sightings of it in the wild, gathered into cells,
into app/life/range.json (see ranges). Run  python3 tools/life.py ranges  to make only that file.

Every answer from iNaturalist and WoRMS is kept in tools/.life-cache, so a second run fetches only what is missing.
Run from slate-ios:  python3 tools/life.py      (needs Pillow with WebP)
"""
import hashlib, io, json, math, os, re, statistics, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, '..', 'app')
OUT = os.path.join(APP, 'life')
CACHE = os.path.join(HERE, '.life-cache')
RADIUS, MIN_SEEN, MIN_BIG, MIN_REGION = 25, 10, 3, 3
BIG = {47273, 372234, 152871, 41687, 41736, 46306, 41859}   # sharks and rays, sea turtles, and the marine mammals in GROUPS
FULL, THUMB = 1200, 480
FREE = {'cc0', 'cc-by', 'cc-by-sa', 'pd'}
UA = {'User-Agent': 'Slate-life-guide-builder (dive logbook; one-off build)'}
# iNaturalist taxa asked for, and the group each species is shown under, the first match in its ancestry winning.
ASK = [47178, 49099, 47273, 372234, 152871, 41687, 41736, 46306, 41859, 47115, 85493, 47549, 47534, 48824, 130868, 47491, 52319, 51508]
GROUPS = [  # (taxon id, group, whole group lives in the sea)
    (551307, 'Sharks', True), (448201, 'Rays', True), (47273, 'Sharks', True), (372234, 'Turtles', True), (152871, 'Mammals', True), (41687, 'Mammals', True),
    (41736, 'Mammals', True), (46306, 'Mammals', True), (41859, 'Mammals', True), (47459, 'Octopus & squid', True),
    (47113, 'Sea slugs', True), (47801, 'Sea slugs', False), (775804, 'Sea slugs', True), (49784, 'Sea slugs', True),
    (775833, 'Sea slugs', True), (47115, 'Shells', False), (85493, 'Crustaceans', False), (47549, 'Sea stars & urchins', True),
    (47533, 'Corals & anemones', True), (47534, 'Jellies & hydroids', True), (51508, 'Jellies & hydroids', True),
    (48824, 'Sponges', True), (130868, 'Tunicates', True), (47491, 'Worms', False), (52319, 'Worms', False),
    (47178, 'Fish', False), (49099, 'Fish', True)]


def get(url, name=None, binary=False, tries=4):
    """A GET, cached under name when one is given; waits a second between calls to iNaturalist."""
    path = os.path.join(CACHE, name) if name else None
    if path and os.path.exists(path):
        with open(path, 'rb') as f:
            data = f.read()
        return data if binary else json.loads(data)
    for i in range(tries):
        try:
            if 'inaturalist.org/v1' in url:
                time.sleep(1.05)
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                data = r.read()
            break
        except Exception as e:
            if getattr(e, 'code', 0) == 204:
                data = b'[]'; break
            if i == tries - 1:
                raise
            time.sleep(5 * (i + 1))
    if path:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(data)
    return data if binary else json.loads(data or b'[]')


def regions():
    d = json.load(open(os.path.join(APP, 'sites.json')))
    at = {}
    for s in d['sites']:
        at.setdefault(s['region'], []).append((s['lat'], s['lon']))
    return {r: (statistics.mean(p[0] for p in v), statistics.mean(p[1] for p in v)) for r, v in at.items()}


def counts(reg):
    """Each species' research-grade observations near each region: {taxon id: {region: count}}."""
    seen, big = {}, set()
    for r, (lat, lon) in sorted(reg.items()):
        page = 1
        while True:
            q = urllib.parse.urlencode({'lat': round(lat, 4), 'lng': round(lon, 4), 'radius': RADIUS, 'quality_grade': 'research',
                                        'taxon_id': ','.join(map(str, ASK)), 'per_page': 500, 'page': page})
            j = get('https://api.inaturalist.org/v1/observations/species_counts?' + q, f'counts/{r}-{page}.json')
            for x in j['results']:
                seen.setdefault(x['taxon']['id'], {})[r] = x['count']
                if BIG & set(x['taxon'].get('ancestor_ids') or []):
                    big.add(x['taxon']['id'])
            if len(j['results']) < 500:
                break
            page += 1
        print(f'  {r}: {sum(1 for v in seen.values() if r in v)} species', flush=True)
    return seen, big


def taxa(ids):
    out = {}
    ids = sorted(ids)
    for i in range(0, len(ids), 30):
        part = ids[i:i + 30]
        j = get('https://api.inaturalist.org/v1/taxa/' + ','.join(map(str, part)), f'taxa/{part[0]}-{part[-1]}-{len(part)}.json')
        for t in j['results']:
            out[t['id']] = t
    return out


def marine(names):
    """WoRMS's word on each scientific name: True (sea or brackish), False, or None (not known)."""
    out = {}
    names = sorted(set(names))
    for i in range(0, len(names), 50):
        part = names[i:i + 50]
        q = '&'.join('scientificnames[]=' + urllib.parse.quote(n) for n in part) + '&marine_only=false'
        key = hashlib.sha1('\n'.join(part).encode()).hexdigest()[:16]   # by the names asked, so a longer list never reuses another batch's answers
        j = get('https://www.marinespecies.org/rest/AphiaRecordsByMatchNames?' + q, f'worms/{key}.json')
        for n, hits in zip(part, j or [[]] * len(part)):
            hits = [h for h in (hits or []) if h]
            if not hits:
                out[n] = None
                continue
            h = next((h for h in hits if h.get('status') == 'accepted'), hits[0])
            out[n] = bool(h.get('isMarine') or h.get('isBrackish') and not h.get('isFreshwater'))   # brackish and fresh but never the sea is a lake or river fish
    return out


def group(t):
    anc = set(t.get('ancestor_ids') or []) | {t['id']}
    for tid, g, sea in GROUPS:
        if tid in anc:
            return g, sea
    return None, False


def credit(attribution):
    attribution = re.sub(r',?\s*no known copyright restrictions.*$', '', attribution or '')
    m = re.match(r'\(c\)\s*(.*?),\s*(some|no|all) rights', attribution or '')
    if m:
        return m.group(1).strip()
    m = re.match(r'(.*?),\s*(some|no) rights', attribution or '')
    return (m.group(1) if m else (attribution or '')).replace('(c)', '').strip() or 'Unknown'


def photo(t):
    """The species' first photo under CC0, CC BY or CC BY-SA, else the best liked research-grade observation photo under
    those, else a public domain one: those are often old plates and drawings rather than photographs."""
    own = [tp.get('photo') or {} for tp in t.get('taxon_photos') or []]
    for p in own:
        if p.get('license_code') in FREE - {'pd'} and p.get('url'):
            return p
    q = urllib.parse.urlencode({'taxon_id': t['id'], 'photo_license': 'cc0,cc-by,cc-by-sa', 'quality_grade': 'research',
                                'per_page': 5, 'order_by': 'votes'})
    j = get('https://api.inaturalist.org/v1/observations?' + q, f'obs/{t["id"]}.json')
    for o in j.get('results') or []:
        for p in o.get('photos') or []:
            if p.get('license_code') in FREE and p.get('url'):
                return p
    return next((p for p in own if p.get('license_code') == 'pd' and p.get('url')), None)


def save_images(tid, p):
    from PIL import Image
    full, thumb = os.path.join(OUT, 'img', f'{tid}.webp'), os.path.join(OUT, 'thumb', f'{tid}.webp')
    if os.path.exists(full) and os.path.exists(thumb):
        return True
    url = re.sub(r'/(square|small|medium|large|thumb)\.', '/original.', p['url'])
    try:
        raw = get(url, binary=True)
        im = Image.open(io.BytesIO(raw)).convert('RGB')
    except Exception as e:
        print(f'  photo {tid}: {e}', flush=True)
        return False
    for path, side, q in ((full, FULL, 70), (thumb, THUMB, 65)):
        x = im.copy()
        x.thumbnail((side, side), Image.LANCZOS)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        x.save(path, 'WEBP', quality=q, method=6)
    return True


def grid(tid, z, x, y):
    """iNaturalist's research-grade, wild sightings of a species in one map tile, gathered into cells:
    {(west longitude, south latitude): sightings}."""
    q = urllib.parse.urlencode({'taxon_id': tid, 'quality_grade': 'research', 'captive': 'false'})
    j = get(f'https://api.inaturalist.org/v1/grid/{z}/{x}/{y}.grid.json?' + q, f'grid/{tid}/{z}-{x}-{y}.json')
    return {(d['longitude'], d['latitude']): d['cellCount'] for d in (j.get('data') or {}).values()} if isinstance(j, dict) else {}


def where(tid):
    """Where a species is seen, for the map on its page: (zoom, cells). iNaturalist gathers sightings into cells of
    360/2^(zoom+5) degrees of longitude, square on a Mercator map. The whole world is asked for first, in 5.6 degree
    cells; the zoom is then the finest that keeps 40 or more cells across what the map will show (2.8 degrees for a
    species seen around the world, 0.7 for one seen along a single coast), and only the tiles holding sightings are asked for."""
    world = grid(tid, 0, 0, 0)
    if not world:
        return None
    lons = sorted({round(lo / 5.625) for lo, _ in world})
    gaps = [(lons[(i + 1) % len(lons)] - lons[i]) % 64 for i in range(len(lons))]
    span = (64 - max(gaps) + 1) * 5.625 if len(lons) > 1 else 5.625   # the narrowest stretch of longitude holding them all
    z = 2 if span >= 112 else 3 if span >= 56 else 4
    n = 2 ** z
    def tile(lo, la):
        la = max(-85, min(85, la))
        return (int((lo + 180) / 360 * n) % n, min(n - 1, int((1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * n)))
    want = {tile(lo + dx, la + dy) for lo, la in world for dx in (0.01, 5.6) for dy in (0.01, 5.6)}
    cells = {}
    for x, y in sorted(want):
        cells.update(grid(tid, z, x, y))
    return z, cells


def ranges(species):
    """app/life/range.json: for each species, the zoom and its cells, each as column * 4096 + row * 4 + shade, in base 36,
    joined by spaces. Column and row count from the map's top left (longitude -180, the top of the Mercator square) in
    cells of that zoom; shade 0 to 3 is how often it is seen there, on a log scale from its least to its most seen cell."""
    out = {}
    for k, s in enumerate(species):
        w = where(s['id'])
        if k % 100 == 0:
            print(f'  map {k}/{len(species)}', flush=True)
        if not w or not w[1]:
            continue
        z, cells = w
        N = 2 ** (z + 5)
        at = {}   # a cell on the edge of two tiles comes back from both
        for (lo, la), c in cells.items():
            col = round((lo + 180) / 360 * N) % N
            row = max(0, round((1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * N) - 1)   # the latitude is the cell's south edge
            at[col, row] = max(c, at.get((col, row), 0))
        top = max(at.values())
        packed = [col * 4096 + row * 4 + (0 if top <= 1 else min(3, int(4 * math.log(c) / math.log(top + 1)))) for (col, row), c in at.items()]
        out[s['id']] = [z, ' '.join(base36(v) for v in sorted(packed))]
    with open(os.path.join(OUT, 'range.json'), 'w') as f:
        json.dump({'version': time.strftime('%Y-%m-%d'), 'source': 'iNaturalist research-grade sightings of wild animals', 'species': out},
                  f, separators=(',', ':'))
    print(f'{len(out)} species mapped', flush=True)


def base36(v):
    s = ''
    while True:
        v, r = divmod(v, 36)
        s = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + s
        if not v:
            return s


def main():
    if sys.argv[1:] == ['ranges']:   # only the maps, for the species already in the guide
        return ranges(json.load(open(os.path.join(OUT, 'species.json')))['species'])
    reg = regions()
    print(f'{len(reg)} regions', flush=True)
    seen, big = counts(reg)
    keep = {tid: by for tid, by in seen.items() if max(by.values()) >= (MIN_BIG if tid in big else MIN_SEEN)}
    print(f'{len(keep)} species seen {MIN_SEEN}+ times near one region ({MIN_BIG}+ for the big animals)', flush=True)
    tx = taxa(keep)
    sea = marine(t['name'] for t in tx.values())
    rows = []
    for tid, by in keep.items():
        t = tx.get(tid)
        if not t or t.get('rank') not in ('species', 'subspecies', 'variety', 'hybrid', 'complex'):
            continue
        g, all_sea = group(t)
        w = sea.get(t['name'])
        if not g or w is False or (w is None and not all_sea):
            continue
        rows.append((tid, by, t, g))
    print(f'{len(rows)} live in the sea', flush=True)
    out, missing = [], 0
    for k, (tid, by, t, g) in enumerate(sorted(rows, key=lambda r: -sum(r[1].values()))):
        p = photo(t)
        ok = bool(p) and save_images(tid, p)
        if not ok:
            missing += 1
        common = (t.get('preferred_common_name') or '').strip()
        row = {'id': tid, 's': t['name'], 'c': common[:1].upper() + common[1:] if common else '', 'g': g,
               'r': {r: n for r, n in sorted(by.items()) if n >= MIN_REGION}, 'n': sum(by.values())}
        if ok:
            row['by'] = credit(p.get('attribution'))
            row['lic'] = p['license_code']
        out.append(row)
        if k % 100 == 0:
            print(f'  {k}/{len(rows)}', flush=True)
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, 'species.json'), 'w') as f:
        names = json.load(open(os.path.join(APP, 'sites.json')))['regions']
        json.dump({'version': time.strftime('%Y-%m-%d'), 'source': 'iNaturalist observations and photos; WoRMS for what lives in the sea',
                   'regions': {r: [round(la, 3), round(lo, 3), names.get(r, r)] for r, (la, lo) in sorted(reg.items())},
                   'species': out}, f, ensure_ascii=False, separators=(',', ':'))
    have = {r['id'] for r in out}
    for d in ('img', 'thumb'):   # photos of species no longer in the guide
        for fn in os.listdir(os.path.join(OUT, d)) if os.path.isdir(os.path.join(OUT, d)) else []:
            if fn.endswith('.webp') and int(fn[:-5]) not in have:
                os.remove(os.path.join(OUT, d, fn))
    print(f'{len(out)} species, {missing} without a photo', flush=True)
    ranges(out)


if __name__ == '__main__':
    main()
