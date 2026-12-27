#!/usr/bin/env python3
"""Checks app/life/range.json against what is known of a few species: the oceans each lives in, and places it must or
must not show. Run from slate-ios:  python3 tools/range.test.py"""
import json, os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import life

ATL, IWP, EP = 'Atlantic', 'Indo-West Pacific', 'East Pacific'
RANGES = json.load(open(os.path.join(life.OUT, 'range.json')))['species']
NAMES = {x['s']: x['id'] for x in json.load(open(os.path.join(life.OUT, 'species.json')))['species']}


def cells(name):
    """[(longitude, latitude)] of the middles of a species' cells."""
    size, packed = RANGES[str(NAMES[name])][:2]
    out = []
    for t in packed.split():
        v = int(t, 36)
        c, r = v // 4096, v % 4096 // 4
        out.append((-180 + (c + .5) * size, 90 - (r + .5) * size))
    return out


def oceans(name):
    return {life.OCEANS.get(life.ocean(lo, la)) for lo, la in cells(name)} - {None}


def inside(name, w, s, e, n):
    return [p for p in cells(name) if w <= p[0] <= e and s <= p[1] <= n]


class Ranges(unittest.TestCase):
    def only(self, name, allowed):
        self.assertLessEqual(oceans(name), set(allowed), name)

    def has(self, name, wanted):
        self.assertGreaterEqual(oceans(name), set(wanted), name)

    def test_australian_species(self):
        for name, bounds in [('Carukia barnesi', (110, -30, 155, -9)),
                             ('Hapalochlaena maculosa', (112, -45, 154, -25))]:
            self.assertTrue(cells(name))
            self.assertEqual(cells(name), inside(name, *bounds))

    def test_one_ocean(self):
        self.only('Gymnothorax funebris', [ATL])     # green moray: none off Pacific Mexico or Panama
        self.only('Hippocampus reidi', [ATL])        # longsnout seahorse
        self.only('Hypsypops rubicundus', [EP])      # Garibaldi
        self.only('Mobula alfredi', [IWP])           # reef manta

    def test_north_pacific(self):
        for name in ('Enhydra lutris', 'Eumetopias jubatus'):   # sea otter, Steller sea lion
            self.only(name, [EP, IWP, 'Arctic'])
            self.assertFalse([p for p in cells(name) if p[1] < 25], name)

    def test_california_sea_lion(self):
        self.only('Zalophus californianus', [EP])
        self.assertFalse(inside('Zalophus californianus', -95, -5, -85, 3), 'Galápagos')

    def test_around_the_world(self):
        self.has('Rhincodon typus', [ATL, IWP, EP])  # whale shark
        self.has('Mobula birostris', [ATL, IWP, EP]) # oceanic manta
        self.assertTrue(inside('Mobula birostris', -32, 36, -24, 41), 'the Azores')
        self.assertFalse(inside('Mobula birostris', -6, 30, 36, 46), 'the Mediterranean')
        self.assertFalse(inside('Mobula birostris', -5, 50, 10, 62), 'the North Sea')

    def test_lionfish_keeps_the_caribbean(self):
        self.assertTrue(inside('Pterois volitans', -90, 10, -60, 27))

    def test_indo_pacific_reef_fish(self):
        self.only('Thalassoma duperrey', [IWP])      # saddle wrasse, of Hawaii
        self.assertTrue(inside('Thalassoma duperrey', -161, 18, -154, 23), 'Hawaii')
        self.has('Pygoplites diacanthus', [IWP])     # regal angelfish
        self.assertTrue(inside('Pygoplites diacanthus', 32, 12, 44, 30), 'the Red Sea')
        self.assertTrue(inside('Acanthurus triostegus', -161, 18, -154, 23), 'convict surgeonfish in Hawaii')


if __name__ == '__main__':
    unittest.main()
