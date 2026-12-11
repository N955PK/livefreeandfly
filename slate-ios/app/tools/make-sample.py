#!/usr/bin/env python3
"""Writes sample-dives.uddf: six made-up dives at well-known sites, for trying Slate without a logbook of your own.
Run from slate-ios/app/:  python3 tools/make-sample.py"""
import math, random
random.seed(7)
SITES = [  # id, name, place, latitude, longitude
    ("s1", "Molokini Crater", "Maui, Hawaii", 20.6331, -156.4958),
    ("s2", "Casino Point", "Catalina Island, California", 33.3489, -118.3247),
    ("s3", "Blue Heron Bridge", "Riviera Beach, Florida", 26.7836, -80.0425),
]
DIVES = [  # start, site, max depth m, minutes, water temp C, o2 fraction, start bar
    ("2025-03-14T09:10", "s1", 24.0, 46, 25.0, 0.21, 207),
    ("2025-03-14T11:40", "s1", 18.5, 52, 25.5, 0.32, 205),
    ("2025-06-07T08:30", "s2", 27.5, 41, 16.0, 0.21, 210),
    ("2025-06-07T10:45", "s2", 19.0, 48, 16.5, 0.21, 204),
    ("2025-10-19T13:20", "s3", 5.5, 71, 27.0, 0.21, 200),
    ("2026-02-08T09:50", "s1", 31.0, 39, 24.0, 0.32, 208),
]
def profile(maxd, mins, temp, p0):
    total = mins * 60
    down = max(60, int(maxd / 18 * 60))          # about 18 m a minute going down
    stop = 180 if maxd > 9 else 0                # three minutes at 5 m on the way up
    end = maxd * 0.5 if stop else maxd           # the depth the bottom time finishes at
    up = int(max(0, end - 5) / 9 * 60) + 40      # about 9 m a minute coming up
    out, p, t, wob = [], p0, 0, 0.0
    while t <= total:
        if t < down: d = maxd * t / down
        elif t > total - 30: d = 5 * (total - t) / 30 if stop else maxd * (total - t) / 30
        elif stop and t > total - 30 - stop: d = 5 + 0.3 * math.sin(t / 20)
        elif t > total - 30 - stop - up: d = 5 + (end - 5) * (total - 30 - stop - t) / up if stop else maxd
        else:  # along the bottom, drifting shallower
            f = (t - down) / max(1, total - 30 - stop - up - down)
            wob += random.uniform(-0.25, 0.25) - wob * 0.15            # a slow wander, not a wave
            d = (maxd * (1 - 0.5 * f ** 1.3) if stop else maxd) + wob
        d = max(0.0, min(maxd, d))
        p -= 15 * (1 + d / 10) * (20 / 60) / 11.1 * random.uniform(0.85, 1.15)   # about 15 L/min at the surface from an 11 L tank
        out.append((t, d, temp + (2.0 if d < 6 else 0) - d * 0.02, max(30, p)))
        t += 20
    return out
x = ['<?xml version="1.0" encoding="UTF-8"?>', '<uddf version="3.2.0">',
     '<generator><name>Slate sample</name></generator>',
     '<gasdefinitions><mix id="air"><name>Air</name><o2>0.21</o2><he>0</he></mix><mix id="ean32"><name>EAN32</name><o2>0.32</o2><he>0</he></mix></gasdefinitions>',
     '<divesite>']
for i, n, pl, la, lo in SITES:
    x.append(f'<site id="{i}"><name>{n}</name><geography><location>{pl}</location><latitude>{la}</latitude><longitude>{lo}</longitude></geography></site>')
x += ['</divesite>', '<profiledata><repetitiongroup>']
for start, site, maxd, mins, temp, o2, p0 in DIVES:
    mix = "ean32" if o2 > 0.3 else "air"
    pr = profile(maxd, mins, temp, p0)
    x.append(f'<dive><informationbeforedive><datetime>{start}:00</datetime><link ref="{site}"/></informationbeforedive>')
    x.append(f'<tankdata><link ref="{mix}"/><tankvolume>0.0111</tankvolume><tankpressurebegin>{p0*1e5:.0f}</tankpressurebegin><tankpressureend>{pr[-1][3]*1e5:.0f}</tankpressureend></tankdata>')
    x.append('<samples>')
    for t, d, tc, p in pr:
        x.append(f'<waypoint><divetime>{t}</divetime><depth>{d:.1f}</depth><temperature>{tc+273.15:.1f}</temperature><tankpressure>{p*1e5:.0f}</tankpressure></waypoint>')
    x.append(f'</samples><informationafterdive><greatestdepth>{maxd}</greatestdepth><diveduration>{mins*60}</diveduration></informationafterdive></dive>')
x += ['</repetitiongroup></profiledata>', '</uddf>']
open('sample-dives.uddf', 'w').write('\n'.join(x) + '\n')
print('sample-dives.uddf', len(DIVES), 'dives')
