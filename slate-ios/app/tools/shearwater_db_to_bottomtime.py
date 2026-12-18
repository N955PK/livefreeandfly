#!/usr/bin/env python3
"""Convert a Shearwater Cloud database export (.db) into a Bottom Time backup (.json).

Usage:  python3 shearwater_db_to_bottomtime.py SHEARWATER.db OUT.json

Then open Bottom Time, go to More > Import, and pick OUT.json. Dives already in the
logbook are skipped, so it is safe to import twice.

Reads both log formats found in the export:
  sw-clouddb  older dives, JSON header + JSON samples (30 s apart)
  sw-pnf      newer dives, Shearwater "Petrel Native Format" binary, 10 s samples

Shearwater stores each dive's start as local clock time, and Bottom Time does too, so
start times are copied as they are.
"""
import argparse, json, sqlite3, struct, sys, zlib

FT, PSI_BAR = 0.3048, 0.0689476

def gunzip(blob):
    """Blobs are a 4-byte length followed by a gzip stream."""
    return zlib.decompress(blob[4:], 31)


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def r1(x):
    return None if x is None else round(x, 1)


def local_start(date_text):
    return date_text[:16].replace(' ', 'T')


def build_profile(rows):
    """rows: (t_seconds, depth_m, temp_c, o2, he, psi). Returns profile, gases, p0, p1 (bar)."""
    gases, prof, last_temp, cur = [], [], None, None
    psis = []
    last_p = None
    for t, depth, temp, o2, he, psi in rows:
        key = (round(o2), round(he))
        sw = None
        if key != cur:
            if key not in gases:
                gases.append(key)
            sw = gases.index(key)
            if cur is None:
                sw = None  # first gas needs no switch marker
            cur = key
        tt = None
        if temp is not None and r1(temp) != last_temp:
            last_temp = r1(temp)
            tt = last_temp
        pb = None
        if psi and psi > 0:
            psis.append(psi)
            v = round(psi * PSI_BAR, 1)
            if v != last_p:  # store the tank pressure (bar) only when it changes, like temperature
                last_p = pb = v
        prof.append([int(t), r1(depth), tt, sw, pb])
    p0 = round(psis[0] * PSI_BAR, 1) if psis else None
    p1 = round(psis[-1] * PSI_BAR, 1) if psis else None
    if p0 is not None and not (p0 >= p1 > 0):
        p0 = p1 = None
    return prof, gases, p0, p1


# The model a log names, by the number its closing record carries (as in teric.js).
SW_MODELS = {2: 'Predator', 3: 'Petrel', 4: 'NERD', 5: 'Perdix', 6: 'Perdix AI', 7: 'NERD 2', 8: 'Teric', 9: 'Peregrine',
             10: 'Petrel 3', 11: 'Perdix 2', 12: 'Tern'}


def sw_model(n):
    m = SW_MODELS.get(n)
    return 'Shearwater ' + m if m else 'Shearwater'


def parse_pnf(b1, b3):
    meta = json.loads(b3)
    imperial = meta.get('UnitSystem') == 1
    data = gunzip(b1)
    recs = [data[i:i + 32] for i in range(0, len(data), 32)]
    opening0 = next((r for r in recs if r[0] == 0x10), None)
    opening3 = next((r for r in recs if r[0] == 0x13), None)
    gf = (opening0[4], opening0[5]) if opening0 else (None, None)
    salinity = struct.unpack('>H', opening3[3:5])[0] if opening3 else None
    opening1 = next((r for r in recs if r[0] == 0x11), None)
    if opening1:  # surface pressure when the dive began, in millibar
        meta['startSurfacePressure'] = struct.unpack('>H', opening1[16:18])[0]
    rows = []
    for r in (x for x in recs if x[0] == 0x01):
        depth = struct.unpack('>H', r[1:3])[0] / 10.0
        temp = struct.unpack('b', r[14:15])[0]
        raw = struct.unpack('>H', r[28:30])[0]
        psi = (raw & 0x0FFF) * 2 if raw >> 12 == 0 else None
        if imperial:
            depth *= FT
            temp = (temp - 32) * 5 / 9
        rows.append([len(rows) * 10, depth, temp, r[8], r[9], psi])
    # seconds the computer itself showed a decompression stop (samples are 10 s apart)
    closing = next((r for r in recs if r[0] == 0xFF), None)
    if closing is not None:
        meta['model'] = closing[13]
    meta['decoSec'] = 10 * sum(1 for x in recs if x[0] == 0x01 and struct.unpack('>H', x[3:5])[0] > 0)
    return meta, gf, salinity, rows


def parse_clouddb(b1, b2):
    head = json.loads(gunzip(b1))
    samples = json.loads(gunzip(b2))
    imperial = head.get('imperialUnits') == 1
    rows = []
    # currentTime counts 3000 per second here, so samples come 10 s apart (330 samples = 55 min).
    # Older logs interleave real samples with zero-filled rows from other record types; only real ones carry a time.
    samples = [s for s in samples if (s.get('currentTime') or 0) > 0]
    for s in samples:
        depth, temp = s['currentDepth'], s.get('waterTemp')
        if imperial:
            depth *= FT
            temp = None if temp is None else (temp - 32) * 5 / 9
        rows.append([s['currentTime'] / 3000.0, depth, temp, s.get('fractionO2') or 21,
                     s.get('fractionHe') or 0, s.get('aiSensor0_PressurePSI') or None])
    head['decoSec'] = 10 * sum(1 for s in samples if (s.get('firstStopDepth') or 0) > 0)
    if rows:  # the log starts at the surface at time zero
        rows.insert(0, [0, 0.0, None, rows[0][3], rows[0][4], None])
    return head, (head.get('gfMin'), head.get('gfMax')), head.get('HeaderSalinity'), rows


MODE_MAP = {0: 'ccr', 5: 'ccr', 1: 'oc-tec', 4: 'oc-tec', 2: 'gauge', 6: 'oc-rec', 7: 'free'}


def convert(db_path):
    con = sqlite3.connect('file:%s?mode=ro' % db_path, uri=True)
    con.row_factory = sqlite3.Row
    deleted = {r[0]: r[1] for r in con.execute('select DiveID, DeletedAsOf from DeletedLogs')}
    out, skipped = [], []
    q = ('select d.*, l.format, l.data_bytes_1, l.data_bytes_2, l.data_bytes_3, '
         'l.calculated_values_from_samples as calc from dive_details d join log_data l on l.log_id = d.DiveId '
         'order by d.DiveDate')
    for d in con.execute(q):
        if d['DiveId'] in deleted and (deleted[d['DiveId']] or '') >= (d['LastModified'] or ''):
            skipped.append((d['DiveId'], 'deleted'))
            continue
        try:
            if d['format'] == 'sw-pnf':
                meta, gf, sal, rows = parse_pnf(d['data_bytes_1'], d['data_bytes_3'])
                mode = MODE_MAP.get(meta.get('Mode'), 'oc-rec')
            else:
                meta, gf, sal, rows = parse_clouddb(d['data_bytes_1'], d['data_bytes_2'])
                mode = MODE_MAP.get(meta.get('HeaderMode'), 'oc-rec')
        except Exception as e:  # keep going, report at the end
            skipped.append((d['DiveId'], 'unreadable: %s' % e))
            continue
        length = num(d['DiveLengthTime'])
        if length:  # drop samples recorded after the dive ended (older format runs on)
            rows = [r for r in rows if r[0] <= length + 30]
        if len(rows) < 3:
            skipped.append((d['DiveId'], 'no profile'))
            continue
        profile, gases, p0, p1 = build_profile(rows)
        calc = json.loads(d['calc']) if d['calc'] else {}
        imperial = (meta.get('UnitSystem') == 1) or (meta.get('imperialUnits') == 1)
        avg = num(calc.get('AverageDepth'))
        tmin = num(calc.get('MinTemp'))
        if imperial:
            avg = avg * FT if avg else None
            tmin = (tmin - 32) * 5 / 9 if tmin else None
        dive = {
            'id': 'sw' + d['DiveId'],
            'start': local_start(d['DiveDate']),
            'site': (d['Site'] or '').strip() or (d['Location'] or '').strip(),
            'place': (d['Location'] or '').strip() if (d['Site'] or '').strip() else '',
            'mode': mode,
            'water': 'fresh' if sal and sal <= 1005 else 'salt',
            'maxDepth': r1(num(d['Depth'])),
            'avgDepth': r1(avg),
            'duration': r1(length / 60) if length else None,
            'tMin': r1(tmin),
            'gases': [{'o2': o2, 'he': he, 'name': 'Back gas' if i == 0 else 'Gas %d' % (i + 1),
                       **({'p0': p0, 'p1': p1} if i == 0 and p0 is not None else {})}
                      for i, (o2, he) in enumerate(gases)],
            'profile': profile,
            'gfLo': gf[0], 'gfHi': gf[1],
            'computer': {'model': sw_model(meta.get('model')), 'decoSec': meta.get('decoSec', 0)},
            'src': 'shearwater',
        }
        surf = num(meta.get('startSurfacePressure'))
        if surf and 500 <= surf <= 1100:  # lets the app handle altitude dives
            dive['surfP'] = round(surf / 1000, 3)
        if sal and 990 <= sal <= 1040:  # the water density the computer used to turn pressure into depth
            dive['dens'] = sal
        if d['Buddy']:
            dive['buddy'] = d['Buddy'].strip()
        if d['Notes']:
            dive['notes'] = d['Notes'].strip()
        if d['Dress']:
            dive['suit'] = d['Dress'].strip()
        out.append(dive)
    return out, skipped


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('db')
    ap.add_argument('out')
    a = ap.parse_args()
    dives, skipped = convert(a.db)
    with open(a.out, 'w') as f:
        json.dump({'app': 'bottomtime', 'version': 1, 'dives': dives, 'gear': []}, f, separators=(',', ':'))
    print('wrote %d dives to %s' % (len(dives), a.out))
    for i, why in skipped:
        print('skipped %s: %s' % (i, why), file=sys.stderr)


if __name__ == '__main__':
    main()
