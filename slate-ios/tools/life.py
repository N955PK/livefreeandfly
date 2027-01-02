#!/usr/bin/env python3
"""Builds Slate's marine life guide: app/life/species.json and a photo of each species (app/life/img, app/life/thumb).

Which species: those iNaturalist observers have reported, research grade, at least MIN_SEEN times within RADIUS km of one
of the dive regions in sites.json (MIN_BIG for sharks and rays, turtles, and marine mammals, which are seen and photographed
far less often than reef life), in the groups divers meet (fish, sharks and rays, turtles, marine mammals, molluscs,
crustaceans, echinoderms, cnidarians, sponges, tunicates, worms, flatworms, comb jellies). WoRMS, the World Register of
Marine Species, decides what lives in the sea (the sea, or brackish water but not fresh); a species it does not know is kept only from a group that is all marine.

The photo: the first freely licensed one (CC0, CC BY or CC BY-SA, or public domain) among the species' own photos on
iNaturalist, else the most liked research-grade observation photo under those licenses; a photo picked by hand in
tools/photo-picks.json comes first (an animal in the water rather than in a hand or on a deck). It is saved 1200 px on its
longest side, with a 480 px copy for lists and cards, and its author and license go into species.json for the credit.

The map of where each species is seen: GBIF's records of it that are free to use in a paid app, gathered into cells,
into app/life/range.json (see where and ranges). Run  python3 tools/life.py ranges  to make only that file.

Every answer from iNaturalist and WoRMS is kept in tools/.life-cache, so a second run fetches only what is missing.
Run from slate-ios:  python3 tools/life.py      (needs Pillow with WebP)
Run  python3 tools/life.py photos  to put in only the photos picked in tools/photo-picks.json.
Run  python3 tools/life.py also  to put in only the species in ALSO, with their photos and maps.
Run  python3 tools/life.py families  to put in only each species' family, which the guide groups kin by.
"""
import hashlib, io, json, math, os, re, statistics, struct, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, '..', 'app')
OUT = os.path.join(APP, 'life')
CACHE = os.path.join(HERE, '.life-cache')
RADIUS, MIN_SEEN, MIN_BIG, MIN_REGION = 25, 10, 3, 3
NAMES = {632189: 'Irukandji Jellyfish', 321669: 'Australian Box Jellyfish', 93696: 'Common Thresher Shark'}   # names given by hand, where iNaturalist's would be mistaken for another species'
# Include selected guide entries even outside bundled regions.
SEA_SNAKES = {35164, 68343}
ALSO = SEA_SNAKES | {68050, 321669, 64490, 64491, 199917, 372111, 632189, 319375}
BIG = {47273, 372234, 152871, 41687, 41736, 46306, 41859}   # sharks and rays, sea turtles, and the marine mammals in GROUPS
FULL, THUMB = 1200, 480
FREE = {'cc0', 'cc-by', 'cc-by-sa', 'pd'}
UA = {'User-Agent': 'Slate-life-guide-builder (dive logbook; one-off build)'}
# iNaturalist taxa asked for, and the group each species is shown under, the first match in its ancestry winning.
ASK = sorted(SEA_SNAKES) + [47178, 49099, 47273, 372234, 152871, 41687, 41736, 46306, 41859, 47115, 85493, 47549, 47534, 48824, 130868, 47491, 52319, 51508]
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


# Each region's country, as the app groups them, and the state or island group it is in when that helps
AREA = {'monterey': ('United States', 'California'), 'catalina': ('United States', 'California'),
        'maui': ('United States', 'Hawaiʻi'), 'hawaii-island': ('United States', 'Hawaiʻi'),
        'cozumel': ('Mexico', 'Quintana Roo'), 'grand-cayman': ('Cayman Islands', ''), 'tahiti': ('French Polynesia', ''),
        'bonaire': ('Dutch Caribbean', ''), 'curacao': ('Dutch Caribbean', ''),
        **{r: ('Belize', '') for r in ('ambergris-caye', 'caye-caulker', 'gallows-point', 'glovers-reef', 'lighthouse-reef',
                                       'silk-cayes', 'south-water-caye', 'turneffe-atoll')},
        **{r: ('Portugal', 'Azores') for r in ('faial', 'flores', 'graciosa', 'pico', 'santa-maria', 'sao-jorge', 'sao-miguel', 'terceira')}}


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
    if t["id"] in SEA_SNAKES:
        return "Sea snakes", True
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


PICKS = None


def picks():
    """tools/photo-picks.json: by hand, the photo to show for a species, as {taxon id: {"photo": id, "obs": observation id
    or null for one of the species' own photos, "why": ...}}, or, for a photo from Wikimedia Commons, {"commons": its
    file name, "url": the original's address, "by": its author, "lic": "cc0", "cc-by", "cc-by-sa" or "pd", "why": ...}."""
    global PICKS
    if PICKS is None:
        path = os.path.join(HERE, 'photo-picks.json')
        PICKS = {int(k): v for k, v in json.load(open(path)).items()} if os.path.exists(path) else {}
    return PICKS


def picked(t):
    """The photo picked by hand for this species, if it is still there under a free license."""
    k = picks().get(t['id'])
    if not k:
        return None
    if k.get('commons'):
        return {'id': k['commons'], 'url': k['url'], 'license_code': k['lic'], 'attribution': k['by'],
                'src': 'Wikimedia Commons', 'name': 'commons/' + k['url'].rsplit('/', 1)[-1]}
    if k.get('obs'):
        j = get(f'https://api.inaturalist.org/v1/observations/{k["obs"]}', f'obs1/{k["obs"]}.json')
        ps = [p for o in j.get('results') or [] for p in o.get('photos') or []]
    else:
        ps = [tp.get('photo') or {} for tp in t.get('taxon_photos') or []]
    return next((p for p in ps if p.get('id') == k['photo'] and p.get('license_code') in FREE and p.get('url')), None)


def photo(t):
    """The photo picked by hand, else the species' first photo under CC0, CC BY or CC BY-SA, else the best liked
    research-grade observation photo under those, else a public domain one: those are often old plates and drawings."""
    p = picked(t)
    if p:
        return p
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
    mark = os.path.join(CACHE, 'shown', str(tid))   # which photo the saved images are of
    same = os.path.exists(mark) and open(mark).read() == str(p.get('id'))
    if os.path.exists(full) and os.path.exists(thumb) and (same or not os.path.exists(mark) and tid not in picks()):
        return True
    url = re.sub(r'/(square|small|medium|large|thumb)\.', '/original.', p['url'])
    try:
        raw = get(url, p.get('name'), binary=True)   # a Commons original is kept, as the pages it is credited on are
        im = Image.open(io.BytesIO(raw)).convert('RGB')
    except Exception as e:
        print(f'  photo {tid}: {e}', flush=True)
        return False
    for path, side, q in ((full, FULL, 70), (thumb, THUMB, 65)):
        x = im.copy()
        x.thumbnail((side, side), Image.LANCZOS)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        x.save(path, 'WEBP', quality=q, method=6)
    os.makedirs(os.path.dirname(mark), exist_ok=True)
    with open(mark, 'w') as f:
        f.write(str(p.get('id')))
    return True


# The map of where each species is seen. GBIF, the Global Biodiversity Information Facility, gathers the world's records
# of where animals have been found: scientific surveys, museum collections, and sightings such as iNaturalist's. Only
# records free to use in a paid app (CC0 or CC BY) are counted, only records of the animal being there (not absences or
# fossils), and none GBIF has flagged for a doubtful place.
GBIF_ASK = ('license=CC0_1_0&license=CC_BY_4_0&hasGeospatialIssue=false&occurrenceStatus=PRESENT'
            '&basisOfRecord=HUMAN_OBSERVATION&basisOfRecord=MACHINE_OBSERVATION&basisOfRecord=PRESERVED_SPECIMEN'
            '&basisOfRecord=MATERIAL_SAMPLE&basisOfRecord=OCCURRENCE&basisOfRecord=OBSERVATION')


def gbif_key(name, older=True):
    """GBIF's key for a species. iNaturalist sometimes uses a name newer than GBIF knows; then the names WoRMS lists as
    the same species' older ones are tried, the first GBIF knows winning."""
    j = get('https://api.gbif.org/v1/species/match?kingdom=Animalia&strict=true&name=' + urllib.parse.quote(name),
            'gbif/match/' + hashlib.sha1(name.encode()).hexdigest()[:16] + '.json')
    if j.get('matchType') in ('EXACT', 'FUZZY') and j.get('kingdom') == 'Animalia':
        return j.get('acceptedUsageKey') or j.get('usageKey')   # records are filed under the name GBIF accepts
    if not older:
        return None
    key = hashlib.sha1(name.encode()).hexdigest()[:16]
    try:
        aphia = get('https://www.marinespecies.org/rest/AphiaIDByName/' + urllib.parse.quote(name) + '?marine_only=false', f'worms/id-{key}.json')
        if not isinstance(aphia, int) or aphia <= 0:
            return None
        syn = get(f'https://www.marinespecies.org/rest/AphiaSynonymsByAphiaID/{aphia}', f'worms/syn-{aphia}.json')
    except ValueError:   # WoRMS answers some names with a page, not JSON
        return None
    for h in syn if isinstance(syn, list) else []:
        k = h.get('scientificname') and h.get('rank') == 'Species' and gbif_key(h['scientificname'], False)
        if k:
            return k
    return None


def gbif_tile(key, z, x, y):
    """GBIF's map of a species' records in one tile (plate carree, 180/2^z degrees square): [(longitude, latitude, records)].
    At zoom 1 GBIF gathers the records into places roughly half a degree to a degree apart."""
    b = get(f'https://api.gbif.org/v2/map/occurrence/adhoc/{z}/{x}/{y}.mvt?srs=EPSG:4326&taxonKey={key}&' + GBIF_ASK,
            f'gbif/tile/{key}/{z}-{x}-{y}.mvt', binary=True)
    pts, ext = mvt_points(b) if b else ([], 4096)
    d = 180 / 2 ** z
    return [(-180 + x * d + px / ext * d, 90 - y * d - py / ext * d, n) for px, py, n in pts
            if 0 <= px < ext and 0 <= py < ext]   # a tile also carries a margin of its neighbours' points


_INLAND = _LAND = None


def inland(lon, lat):
    """Is the place more than about a degree from the sea? The land is the app's own (app/land.txt), drawn a quarter
    degree to a pixel; a place counts as inland when every pixel within a degree of it is land."""
    global _INLAND, _LAND
    if _INLAND is None:
        from PIL import Image, ImageDraw, ImageFilter
        im = Image.new('L', (1440, 568), 0)
        d = ImageDraw.Draw(im)
        for part in open(os.path.join(APP, 'land.txt')).read().split('z'):
            n = list(map(int, re.findall(r'-?\d+', part)))
            x = y = 0
            ring = []
            for i in range(0, len(n) - 1, 2):
                x += n[i]; y += n[i + 1]
                ring.append((x / 50, y / 50))   # 1/200 of a degree from (-180, 84), to quarter degrees
            if len(ring) >= 3:
                d.polygon(ring, fill=255)
        _LAND = im
        _INLAND = im.filter(ImageFilter.MinFilter(9))   # land only where all within four pixels is land
    if not -58 < lat < 84:
        return False
    return _INLAND.getpixel((min(1439, int((lon + 180) * 4)), min(567, int((84 - lat) * 4)))) > 0


_OFFSHORE = None


def offshore(lon, lat):
    """Is the place out at sea, more than about two degrees from any land?"""
    global _OFFSHORE
    if _OFFSHORE is None:
        from PIL import ImageFilter
        inland(0, 0)
        _OFFSHORE = _LAND.filter(ImageFilter.MaxFilter(17))   # land, or within eight pixels of it
    if not -58 < lat < 84:
        return False
    return _OFFSHORE.getpixel((min(1439, int((lon + 180) * 4)), min(567, int((84 - lat) * 4)))) == 0


OCEANS = {1: 'Atlantic', 2: 'Indo-West Pacific', 3: 'East Pacific', 4: 'Arctic'}
_OCEAN = None


def ocean_map():
    """The ocean of every quarter-degree pixel, from the app's own land: a number of OCEANS, land taking the ocean of the
    nearest sea. The Atlantic (with the Caribbean, the Gulf of Mexico, the Mediterranean, and the Baltic) is cut from the
    Indian Ocean along 20°E south of Africa and from the Pacific along 68°W south of South America; north of 66° is the
    Arctic. The Indian Ocean and the Pacific are one, as their reef life largely is, but for the East Pacific: the Pacific
    within fifteen degrees of the Americas, from the Aleutians to Chile, with the Galápagos, Revillagigedo, and Clipperton,
    but not Hawaii, the Marquesas, or Easter Island. A sea the land shuts off at this scale (the Red Sea, or the Black Sea) takes the ocean it
    is nearest to."""
    global _OCEAN
    if _OCEAN is None:
        import numpy as np
        from scipy import ndimage
        inland(0, 0)
        sea = np.array(_LAND) == 0
        H, W = sea.shape
        col = lambda lon: int((lon + 180) * 4)
        row = lambda lat: int((84 - lat) * 4)
        cut = sea.copy()
        cut[:row(66), :] = False                       # the Arctic, apart
        cut[row(-34.5):, col(20)] = False              # Cape Agulhas southward
        cut[row(-55):, col(-68)] = False               # Cape Horn southward
        comp, n = ndimage.label(cut)
        same = list(range(n + 1))                      # the map wraps at the date line: a sea at both edges is one
        top = lambda k: k if same[k] == k else top(same[k])
        for y in range(H):
            a, b = comp[y, 0], comp[y, W - 1]
            if a and b and top(a) != top(b):
                same[top(a)] = top(b)
        comp = np.vectorize(top)(comp) * (comp > 0)
        lab = np.zeros((H, W), np.int8)
        seeds = {1: (-40, 30), 2: (80, -10)}           # mid-Atlantic, and the Indian Ocean
        for o, (lo, la) in seeds.items():
            c = comp[row(la), col(lo)]
            lab[comp == c] = o
        pac = comp[row(0), col(-150)]
        assert pac == comp[row(-10), col(80)], 'the Pacific and the Indian Ocean should meet'
        assert comp[row(30), col(-40)] != pac, 'Panama or the Drake cut leaks'
        lands, _ = ndimage.label(~sea)
        americas = np.isin(lands, [lands[row(40), col(-100)], lands[row(-10), col(-60)]])   # the mainland, not its islands
        near = ndimage.distance_transform_edt(~americas) <= 60   # within fifteen degrees of the Americas
        lab[(lab == 2) & near & (np.arange(W)[None, :] < col(-60))] = 3
        lab[:row(66), :][sea[:row(66), :]] = 4
        # seas shut off at this scale join the nearest labelled sea, nearest first
        rest = sea & (lab == 0)
        rcomp, rn = ndimage.label(rest)
        todo = list(range(1, rn + 1))
        while todo:
            d, idx = ndimage.distance_transform_edt(lab == 0, return_indices=True)
            best = min(todo, key=lambda k: d[rcomp == k].min())
            m = rcomp == best
            k = np.argmin(np.where(m, d, np.inf))
            y, x = divmod(k, W)
            lab[m] = lab[idx[0][y, x], idx[1][y, x]]
            todo.remove(best)
        d, idx = ndimage.distance_transform_edt(lab == 0, return_indices=True)
        _OCEAN = lab[idx[0], idx[1]]
    return _OCEAN


def ocean(lon, lat):
    """The ocean a place lies in (a number of OCEANS); south of 58°S, 0."""
    if not -58 < lat < 84:
        return 0
    return int(ocean_map()[min(567, int((84 - lat) * 4)), min(1439, int(((lon + 180) % 360) * 4))])


def aphia(name):
    """WoRMS's id for a species name, or None."""
    key = hashlib.sha1(name.encode()).hexdigest()[:16]
    try:
        a = get('https://www.marinespecies.org/rest/AphiaIDByName/' + urllib.parse.quote(name) + '?marine_only=false', f'worms/id-{key}.json')
    except ValueError:
        return None
    return a if isinstance(a, int) and a > 0 else None


def place_oceans(mrgid):
    """The oceans a Marine Regions place reaches: its middle's, and any holding a sixth or more of the sea in its box."""
    try:
        p = get(f'https://www.marineregions.org/rest/getGazetteerRecordByMRGID.json/{mrgid}/', f'mr/{mrgid}.json')
    except Exception:
        return set()
    if not isinstance(p, dict):
        return set()
    out = set()
    if p.get('latitude') is not None and p.get('longitude') is not None:
        out.add(ocean(p['longitude'], p['latitude']))
    if None not in (p.get('minLatitude'), p.get('maxLatitude'), p.get('minLongitude'), p.get('maxLongitude')):
        import numpy as np
        o, sea = ocean_map(), np.array(_LAND) == 0
        r0, r1 = max(0, int((84 - p['maxLatitude']) * 4)), min(567, int((84 - p['minLatitude']) * 4))
        c0, c1 = int((p['minLongitude'] + 180) * 4) % 1440, int((p['maxLongitude'] + 180) * 4) % 1440
        cols = list(range(c0, c1 + 1)) if c0 <= c1 else list(range(c0, 1440)) + list(range(0, c1 + 1))
        if r0 <= r1 and cols:
            box, s = o[r0:r1 + 1][:, cols], sea[r0:r1 + 1][:, cols]
            got = box[s]
            if got.size:
                for k in OCEANS:
                    if (got == k).sum() * 6 >= got.size:
                        out.add(k)
    out.discard(0)
    return out


def home_oceans(name):
    """The oceans WoRMS's list of where a species lives reaches, native or brought in; None when it has no list."""
    a = aphia(name)
    if not a:
        return None
    try:
        dist = get(f'https://www.marinespecies.org/rest/AphiaDistributionsByAphiaID/{a}', f'worms/dist-{a}.json')
    except ValueError:
        return None
    out = set()
    for d in dist if isinstance(dist, list) else []:
        m = re.search(r'mrgid/(\d+)', d.get('locationID') or '')
        if m and d.get('recordStatus') != 'deleted':
            out |= place_oceans(int(m.group(1)))
    return out or None


def square(lo, la, r=.4):
    x0, x1, y0, y1 = max(-180, lo - r), min(180, lo + r), max(-90, la - r), min(90, la + r)
    return f'POLYGON(({x0:.2f} {y0:.2f},{x1:.2f} {y0:.2f},{x1:.2f} {y1:.2f},{x0:.2f} {y1:.2f},{x0:.2f} {y0:.2f}))'


def gbif_facet(params, places):
    """GBIF's counts of every record, of any license, at the given places (the busiest twenty), faceted as params ask."""
    top = sorted(places, key=lambda p: -p[2])[:20]
    q = params + ''.join('&geometry=' + urllib.parse.quote(square(lo, la)) for lo, la, _ in top)
    url = 'https://api.gbif.org/v1/occurrence/search?limit=0&occurrenceStatus=PRESENT&' + q
    j = get(url, 'gbif/facet/' + hashlib.sha1(url.encode()).hexdigest()[:20] + '.json')
    return {c['name']: c['count'] for f in j.get('facets', []) for c in f['counts']}


FIXES = None


def fixes():
    """tools/range-fixes.json: by hand, places to leave off a species' map, or to keep on it whatever the checks find:
    {id: [{box: [west, south, east, north], keep: true or left out, why}]}."""
    global FIXES
    if FIXES is None:
        path = os.path.join(HERE, 'range-fixes.json')
        FIXES = {int(k): v for k, v in json.load(open(path)).items()} if os.path.exists(path) else {}
    return FIXES


REPORT = []
MINOR = .1        # a group of places with less than this share of a species' records is checked
SHARE = .15       # an ocean WoRMS does not list stays when it holds this share of the records
LOOK = 25         # a relative this many times as common at a minor group's places, and rare where the species mostly is;
LOOK_AWAY = 10    # this many in an ocean WoRMS does not list for the species;
LOOK_FEW = 60     # and only when the species has fewer records than this there
SOURCES = 4       # an ocean WoRMS does not list also stays when its records come from this many datasets,
RESCUE = .02      # and hold this share of them


def vet(s, key, pts):
    """The places to keep on a species' map, past four checks, each noted in REPORT:
    - A place listed in tools/range-fixes.json is left off.
    - An ocean WoRMS does not list for the species is left off, unless it holds SHARE of the records, or RESCUE of them
      from SOURCES or more datasets. Without a WoRMS list, every ocean stays.
    - A minor group (places of one ocean, each within ten degrees of the next, with under MINOR of the records) is left
      off when a relative in the same genus is LOOK times as common there (LOOK_AWAY in an ocean WoRMS does not list) and
      rare where the species mostly is, and the species has under LOOK_FEW records there: the
      lookalike or the newly split species named wrongly, such as the Galápagos sea lion among California sea lions."""
    total = sum(p[2] for p in pts)
    if not total:
        return pts
    name, notes = s.get('c') or s['s'], []
    drop, keep = set(), set()
    for f in fixes().get(s['id'], []):
        w, so, e, n = f['box']
        hit = {p[:2] for p in pts if so <= p[1] <= n and (w <= p[0] <= e if w <= e else (p[0] >= w or p[0] <= e))}
        if hit and f.get('keep'):
            keep |= hit
            notes.append(f"keep {f['box']} by hand: {sum(p[2] for p in pts if p[:2] in hit)} records ({f.get('why', '')})")
        elif hit:
            drop |= hit
            notes.append(f"fix {f['box']}: {sum(p[2] for p in pts if p[:2] in hit)} records ({f.get('why', '')})")
    oc = {p[:2]: ocean(p[0], p[1]) for p in pts}
    by = {}
    for p in pts:
        by[oc[p[:2]]] = by.get(oc[p[:2]], 0) + p[2]
    home = home_oceans(s['s'])
    away = set()   # oceans WoRMS does not list, kept on their records' strength
    if home:
        for o, n in by.items():
            if o in (0, 4) or o in home or n >= SHARE * total:
                continue
            places = [p for p in pts if oc[p[:2]] == o]
            ds = len(gbif_facet(f'taxonKey={key}&facet=datasetKey&facetLimit=50', places))
            if ds >= SOURCES and n >= RESCUE * total:
                notes.append(f'keep {OCEANS[o]}: not in WoRMS, {n} records ({n / total:.1%}) from {ds} datasets')
                away.add(o)
                continue
            drop |= {p[:2] for p in places}
            notes.append(f'drop {OCEANS[o]}: not in WoRMS, {n} records ({n / total:.1%}) from {ds} datasets')
    # groups of places, within an ocean
    left = [p for p in pts if p[:2] not in drop]
    seen, groups = set(), []
    for i, p in enumerate(left):
        if i in seen:
            continue
        g, todo = [], [i]
        seen.add(i)
        while todo:
            j = todo.pop(); g.append(left[j])
            for k, q in enumerate(left):
                if k not in seen and oc[q[:2]] == oc[left[j][:2]] and abs(q[1] - left[j][1]) <= 10 and abs((q[0] - left[j][0] + 180) % 360 - 180) <= 10:
                    seen.add(k); todo.append(k)
        groups.append(g)
    big = max(groups, key=lambda g: sum(p[2] for p in g)) if groups else []
    minor = [g for g in groups if sum(p[2] for p in g) < MINOR * total]
    genus = None
    if minor:
        sp = get(f'https://api.gbif.org/v1/species/{key}', f'gbif/sp/{key}.json')
        genus = sp.get('genusKey')
    for g in minor if genus else []:
        there = gbif_facet(f'genusKey={genus}&facet=speciesKey&facetLimit=200', g)
        mine = there.get(str(key), 0)
        rival = max(((k, n) for k, n in there.items() if k != str(key)), key=lambda kn: kn[1], default=(None, 0))
        if not rival[0] or rival[1] < 10 or mine >= LOOK_FEW or rival[1] < (LOOK_AWAY if oc[g[0][:2]] in away else LOOK) * max(1, mine):
            continue
        home_there = gbif_facet(f'genusKey={genus}&facet=speciesKey&facetLimit=200', big)
        if home_there.get(rival[0], 0) * LOOK > home_there.get(str(key), 0):
            continue   # the relative is common where the species mostly is, too: they live together
        rn = get(f'https://api.gbif.org/v1/species/{rival[0]}', f'gbif/sp/{rival[0]}.json').get('canonicalName', rival[0])
        n = sum(p[2] for p in g)
        lo, la = g[0][:2]
        drop |= {p[:2] for p in g}
        notes.append(f'drop group near {la:.0f},{lo:.0f} ({OCEANS.get(oc[g[0][:2]], "?")}): {n} records; {rn} {rival[1]} to {mine} there')
    if notes:
        REPORT.append(f"{s['id']} {name} ({s['s']}); WoRMS: {', '.join(OCEANS[o] for o in sorted(home)) if home else 'no list'}\n  " + '\n  '.join(notes))
    return [p for p in pts if p[:2] not in drop - keep]


def mainland(pts):
    """The places that belong to the species' range: those in a group of places, each within 45 degrees of the next,
    that holds at least one in a hundred of its records. A group far from all the rest with fewer is a wrong name or a
    wrong place: a green moray, an Atlantic fish, reported once from Indonesia, 100 degrees from the rest. A whale shark
    off the Azores, 40 degrees from the next, stays."""
    cell = lambda p: (int((p[0] + 180) // 45) % 8, int((p[1] + 90) // 45))
    buckets = {}
    for i, p in enumerate(pts):
        buckets.setdefault(cell(p), []).append(i)
    group_of, groups = {}, []
    for start in range(len(pts)):
        if start in group_of:
            continue
        group, todo = [], [start]
        group_of[start] = len(groups)
        while todo:
            i = todo.pop(); group.append(i)
            lo, la = pts[i][:2]
            cx, cy = cell(pts[i])
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for j in buckets.get(((cx + dx) % 8, cy + dy), ()):
                        if j not in group_of and abs(pts[j][1] - la) <= 45 and abs((pts[j][0] - lo + 180) % 360 - 180) <= 45:
                            group_of[j] = len(groups); todo.append(j)
        groups.append(group)
    total = sum(p[2] for p in pts)
    return {pts[i][:2] for g in groups if sum(pts[i][2] for i in g) * 100 >= total for i in g}


def where(s):
    """(cell size in degrees, {(column, row): records}): the whole world in two tiles first, then the quarters of it that
    hold records, at full detail. The cells are half a degree for a species of one coast, one degree for one of an ocean,
    two for one seen around the world. A place more than a degree inland is left out, and so is a group of places far
    from the rest with almost none of the records (see mainland). A place far from the rest with almost none of the records is left out when it lies
    outside the stretch the others cover: most such are a mistaken name or place, and one would widen the map to an
    empty ocean. Inside that stretch, or on a map of the whole world, it stays."""
    key = gbif_key(s['s'])
    if not key:
        return None
    world = [p for x in (0, 1) for p in gbif_tile(key, 0, x, 0)]
    if not world:
        return None
    quarters = {(max(0, min(3, int((lo + 180) // 90))), max(0, min(1, int((90 - la) // 90)))) for lo, la, _ in world}
    pts = [p for x, y in sorted(quarters) for p in gbif_tile(key, 1, x, y)] or world
    pts = [p for p in pts if not inland(p[0], p[1])]   # a sea animal far inland is a museum's address or a mistake
    keep = mainland(pts)
    pts = [p for p in pts if p[:2] in keep]
    pts = vet(s, key, pts)
    # A few outlying identifications survive the ocean checks. Limit the displayed
    # observations to the documented areas in the pinned species accounts.
    if s['s'] == 'Carukia barnesi':
        pts = [p for p in pts if 110 <= p[0] <= 155 and -30 <= p[1] <= -9]
    elif s['s'] == 'Hapalochlaena maculosa':
        pts = [p for p in pts if 112 <= p[0] <= 154 and -45 <= p[1] <= -25]
    if not pts:
        return None
    def grid(size):
        cells = {}
        for lo, la, n in pts:
            k = (min(int(360 / size) - 1, int((lo + 180) // size)), min(int(180 / size) - 1, int((90 - la) // size)))
            cells[k] = cells.get(k, 0) + n
        return cells
    fine = grid(.5)
    total = sum(fine.values())
    near = lambda c, r: any((c + dc, r + dr) in fine for dc in range(-6, 7) for dr in range(-6, 7) if dc or dr)
    keep = {k for k, n in fine.items() if n * 1000 >= total or near(*k)}   # within three degrees of another place, or 1 in 1000 of the records
    cell = lambda p: (min(719, int((p[0] + 180) // .5)), min(359, int((90 - p[1]) // .5)))
    core = [p for p in pts if cell(p) in keep]
    lons = sorted({int((lo + 180) // 5) % 72 for lo, _, _ in core})
    gaps = [((lons[(i + 1) % len(lons)] - lons[i]) % 72 or 72) for i in range(len(lons))]
    gap = max(gaps)
    span = (72 - gap + 1) * 5   # the narrowest stretch of longitude holding them all
    size = 2 if span >= 112 else 1 if span >= 56 else .5
    if span < 200:   # the map closes in on the stretch the main places cover; a stray inside it stays
        west = lons[(gaps.index(gap) + 1) % len(lons)] * 5 - 180
        lat0, lat1 = min(p[1] for p in core), max(p[1] for p in core)
        pts = [p for p in pts if cell(p) in keep or ((p[0] - west) % 360 <= span and lat0 <= p[1] <= lat1)]
    cells = grid(size)
    return size, cells


def ranges(species):
    """app/life/range.json: for each species, its cell size in degrees and its cells, each as column * 4096 + row * 4 +
    shade, in base 36, joined by spaces; then 1 when it is seen out at sea. Columns count east from longitude -180 and rows south from latitude 90; shade
    0 to 3 is how many records the cell holds, on a log scale up to the species' busiest cell. Eight downloads at once."""
    from concurrent.futures import ThreadPoolExecutor
    out, done = {}, 0
    with ThreadPoolExecutor(8) as pool:
        for s, w in zip(species, pool.map(lambda s: where_safe(s), species)):
            done += 1
            if done % 100 == 0:
                print(f'  map {done}/{len(species)}', flush=True)
            if not w or not w[1]:
                continue
            size, cells = w
            top = max(cells.values())
            packed = [c * 4096 + r * 4 + (0 if top <= 1 else min(3, int(4 * math.log(n) / math.log(top + 1)))) for (c, r), n in cells.items()]
            out[s['id']] = [size, ' '.join(base36(v) for v in sorted(packed))]
            if sum(offshore(c * size - 180 + size / 2, 90 - r * size - size / 2) for c, r in cells) * 10 >= len(cells):
                out[s['id']].append(1)   # seen out at sea: a tenth or more of its places over two degrees from land
    with open(os.path.join(OUT, 'range.json'), 'w') as f:
        json.dump({'version': time.strftime('%Y-%m-%d'), 'source': 'GBIF.org occurrence records under CC0 and CC BY', 'species': out},
                  f, separators=(',', ':'))
    with open(os.path.join(CACHE, 'range-report.txt'), 'w') as f:   # what the checks left off, to read before pushing
        f.write('\n'.join(sorted(REPORT, key=lambda r: int(r.split()[0]))) + '\n')
    print(f'{len(out)} of {len(species)} species mapped; {len(REPORT)} vetted, see tools/.life-cache/range-report.txt', flush=True)


def where_safe(s):
    try:
        return where(s)
    except Exception as e:
        print(f'  map {s["id"]}: {e}', flush=True)
        return None


def mvt_points(b):
    """The places in a Mapbox vector tile, with their 'total': ([(x, y, total)], extent). Just enough of the format for GBIF's maps."""
    def varint(b, i):
        r = s = 0
        while True:
            x = b[i]; i += 1; r |= (x & 127) << s; s += 7
            if x < 128:
                return r, i
    def fields(b):
        i = 0
        while i < len(b):
            k, i = varint(b, i); f, t = k >> 3, k & 7
            if t == 0: v, i = varint(b, i)
            elif t == 2: n, i = varint(b, i); v = b[i:i + n]; i += n
            elif t == 1: v = b[i:i + 8]; i += 8
            elif t == 5: v = b[i:i + 4]; i += 4
            else: raise ValueError('vector tile')
            yield f, t, v
    def packed(v):
        out, j = [], 0
        while j < len(v):
            x, j = varint(v, j); out.append(x)
        return out
    res, ext = [], 4096
    for f, _, layer in fields(b):
        if f != 3:
            continue
        keys, vals, feats = [], [], []
        for f2, _, v in fields(layer):
            if f2 == 3: keys.append(v.decode())
            elif f2 == 5: ext = v
            elif f2 == 4:
                for f3, _, v3 in fields(v):
                    vals.append(v3 if f3 in (4, 5) else (v3 >> 1) ^ -(v3 & 1) if f3 == 6 else struct.unpack('<d' if f3 == 3 else '<f', v3)[0] if f3 in (2, 3) else None)
            elif f2 == 2:
                tags, geom, kind = [], [], 0
                for f3, _, v3 in fields(v):
                    if f3 == 2: tags = packed(v3)
                    elif f3 == 3: kind = v3
                    elif f3 == 4: geom = packed(v3)
                feats.append((kind, tags, geom))
        for kind, tags, geom in feats:   # a point, or a small square drawn around one: either way, its middle
            total = dict((keys[tags[i]], vals[tags[i + 1]]) for i in range(0, len(tags), 2)).get('total', 1)
            x = y = i = 0
            xs, ys = [], []
            while i < len(geom):
                cmd, n = geom[i] & 7, geom[i] >> 3; i += 1
                for _ in range(n if cmd != 7 else 0):
                    dx, dy = geom[i], geom[i + 1]; i += 2
                    x += (dx >> 1) ^ -(dx & 1); y += (dy >> 1) ^ -(dy & 1)
                    xs.append(x); ys.append(y)
            if xs:
                res.append(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, total))
    return res, ext


def base36(v):
    s = ''
    while True:
        v, r = divmod(v, 36)
        s = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + s
        if not v:
            return s


def photos():
    """Puts the photos picked in tools/photo-picks.json into the guide as it is, and their credits into species.json."""
    path = os.path.join(OUT, 'species.json')
    guide = json.load(open(path))
    for row in guide['species']:
        if row['id'] not in picks():
            continue
        t = get(f'https://api.inaturalist.org/v1/taxa/{row["id"]}', f'taxa1/{row["id"]}.json')['results'][0]
        p = picked(t)
        if not p:
            print(f'  {row["id"]} {row["c"] or row["s"]}: the picked photo is gone or no longer free', flush=True)
            continue
        if save_images(row['id'], p):
            row['by'], row['lic'] = credit(p.get('attribution')), p['license_code']
            row.pop('src', None)
            if p.get('src'):
                row['src'] = p['src']
            print(f'  {row["id"]} {row["c"] or row["s"]}: {row["by"]}', flush=True)
    with open(path, 'w') as f:
        json.dump(guide, f, ensure_ascii=False, separators=(',', ':'))


def row_of(tid, by, t, g):
    """A species' row in species.json, with its photo saved: None for its photo when none could be."""
    p = photo(t)
    ok = bool(p) and save_images(tid, p)
    common = NAMES.get(tid) or (t.get('preferred_common_name') or '').strip()
    row = {'id': tid, 's': t['name'], 'c': common[:1].upper() + common[1:] if common else '', 'g': g,
           'r': {r: n for r, n in sorted(by.items()) if n >= MIN_REGION}, 'n': sum(by.values())}
    # Literature-only presence is a flag, not an iNaturalist count. See CRITTERS.md.
    if tid in (188767, 55529, 96760, 84996, 52299, 106650, 52188, 69677, 56764, 56766):
        row['r'].setdefault('curacao', True)
    if ok:
        row['by'] = credit(p.get('attribution'))
        row['lic'] = p['license_code']
        if tid in ALSO and p.get('license_code') in ('cc-by', 'cc-by-sa') and not p.get('src'):
            row['photoId'] = p['id']
        if p.get('src'):
            row['src'] = p['src']   # where the photo is from, when it is not iNaturalist
    return row, ok


def families():
    """Puts each species' family into the guide, so the guide can keep kin together: 'fam' lists [scientific, common, order]
    by family, 'ord' the orders, and each species' 'f' is its place in 'fam'. Names are iNaturalist's."""
    path = os.path.join(OUT, 'species.json')
    guide = json.load(open(path))
    tx = taxa({r['id'] for r in guide['species']})
    up = taxa({a for t in tx.values() for a in (t.get('ancestor_ids') or [])})
    fam, ords, fi, oi = [], [], {}, {}
    nm = lambda t: (t.get('preferred_common_name') or '').strip()
    for r in guide['species']:
        r.pop('f', None)
        t = tx.get(r['id'])
        if not t:
            continue
        anc = [up[a] for a in (t.get('ancestor_ids') or []) if a in up]
        f = next((a for a in anc if a.get('rank') == 'family'), None)
        o = next((a for a in reversed(anc) if a.get('rank') in ('order', 'superorder', 'subclass', 'class')), None)
        if not f:
            continue
        if f['id'] not in fi:
            if o and o['id'] not in oi:
                oi[o['id']] = len(ords)
                ords.append([o['name'], nm(o)])
            fi[f['id']] = len(fam)
            c = nm(f)
            fam.append([f['name'], c[:1].upper() + c[1:], oi[o['id']] if o else -1])
        r['f'] = fi[f['id']]
    guide['fam'], guide['ord'] = fam, ords
    with open(path, 'w') as f:
        json.dump(guide, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(fam)} families in {len(ords)} orders; {sum("f" not in r for r in guide["species"])} species without one', flush=True)


def also():
    """Puts the species in ALSO into the guide as it is, with their photos, and their maps into range.json."""
    path = os.path.join(OUT, 'species.json')
    guide = json.load(open(path))
    have = {r['id'] for r in guide['species']}
    new = []
    for tid in sorted(ALSO - have):
        t = get(f'https://api.inaturalist.org/v1/taxa/{tid}', f'taxa1/{tid}.json')['results'][0]
        g, _ = group(t)
        row, ok = row_of(tid, {}, t, g)
        print(f'  {tid} {row["c"] or row["s"]}: {g}, ' + (row['by'] if ok else 'no photo'), flush=True)
        new.append(row)
    guide['species'] += new
    with open(path, 'w') as f:
        json.dump(guide, f, ensure_ascii=False, separators=(',', ':'))
    rpath = os.path.join(OUT, 'range.json')
    old = json.load(open(rpath))
    ranges(new)   # writes range.json of these alone, so the rest is put back
    got = json.load(open(rpath))
    old['species'].update(got['species'])
    with open(rpath, 'w') as f:
        json.dump(old, f, separators=(',', ':'))


def main():
    if sys.argv[1:] == ['also']:   # only the species added by hand, into the guide as it is
        return also()
    if sys.argv[1:] == ['families']:   # only the families, for the species already in the guide
        return families()
    if sys.argv[1:] == ['ranges']:   # only the maps, for the species already in the guide
        return ranges(json.load(open(os.path.join(OUT, 'species.json')))['species'])
    if sys.argv[1:] == ['photos']:   # only the photos picked by hand, for the species already in the guide
        return photos()
    reg = regions()
    print(f'{len(reg)} regions', flush=True)
    seen, big = counts(reg)
    keep = {tid: by for tid, by in seen.items() if max(by.values()) >= (MIN_BIG if tid in big else MIN_SEEN)}
    print(f'{len(keep)} species seen {MIN_SEEN}+ times near one region ({MIN_BIG}+ for the big animals)', flush=True)
    for tid in ALSO:
        keep.setdefault(tid, seen.get(tid, {}))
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
        row, ok = row_of(tid, by, t, g)
        if not ok:
            missing += 1
        out.append(row)
        if k % 100 == 0:
            print(f'  {k}/{len(rows)}', flush=True)
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, 'species.json'), 'w') as f:
        names = json.load(open(os.path.join(APP, 'sites.json')))['regions']
        json.dump({'version': time.strftime('%Y-%m-%d'), 'source': 'iNaturalist observations and photos; WoRMS for what lives in the sea',
                   'regions': {r: [round(la, 3), round(lo, 3), names.get(r, r), *AREA.get(r, ('', ''))] for r, (la, lo) in sorted(reg.items())},
                   'species': out}, f, ensure_ascii=False, separators=(',', ':'))
    have = {r['id'] for r in out}
    for d in ('img', 'thumb'):   # photos of species no longer in the guide
        for fn in os.listdir(os.path.join(OUT, d)) if os.path.isdir(os.path.join(OUT, d)) else []:
            if fn.endswith('.webp') and int(fn[:-5]) not in have:
                os.remove(os.path.join(OUT, d, fn))
    print(f'{len(out)} species, {missing} without a photo', flush=True)
    families()
    ranges(out)


if __name__ == '__main__':
    main()
