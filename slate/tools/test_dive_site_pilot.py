import importlib.util
import csv
import json
import unittest
from pathlib import Path


SPEC = importlib.util.spec_from_file_location('pilot', Path(__file__).with_name('build_dive_site_pilot.py'))
pilot = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pilot)


class PilotTests(unittest.TestCase):
    def test_west_degrees_minutes_conversion(self):
        self.assertAlmostEqual(pilot.degrees_minutes([-121, 52.786]), -121.8797666667)
        with self.assertRaises(ValueError):
            pilot.degrees_minutes([36, 60])

    def test_normalization_preserves_distinct_numbered_sites(self):
        self.assertEqual(pilot.match_name('Andrea I (23)'), 'andrea i')
        self.assertNotEqual(pilot.match_name('Andrea I'), pilot.match_name('Andrea II'))
        self.assertNotEqual(pilot.match_name('Devil’s Grotto North'), pilot.match_name('Devil’s Grotto South'))
        self.assertEqual(pilot.clean_name('Bonnie&#039;s Arch\n'), "Bonnie's Arch")

    def test_cozumel_scope_excludes_mainland(self):
        self.assertTrue(pilot.in_cozumel([-87.0287, 20.3387]))
        self.assertFalse(pilot.in_cozumel([-87.1092, 20.5783]))
        self.assertFalse(pilot.in_cozumel([-87.0321, 20.6519]))

    def test_distance_does_not_change_input_coordinates(self):
        a, b = [-87.0287, 20.3387], [-87.0287, 20.348]
        self.assertGreater(pilot.distance_m(a, b), 1000)
        self.assertEqual(a, [-87.0287, 20.3387])

    def test_published_exports_quarantine_known_conflicts(self):
        sites = json.loads((pilot.ROOT / 'sites.geojson').read_text())['features']
        ids = {s['id'] for s in sites}
        self.assertNotIn('odm:7ztrew', ids)
        for f in sites:
            self.assertIn('review_status', f['properties'])
        with (pilot.ROOT / 'sites.csv').open() as stream:
            rows = list(csv.DictReader(stream))
        ca = next(r for r in rows if r['id']=='slate:ca:rock-ridge')
        self.assertEqual(ca['datum_assumption'], 'WGS84_assumed_not_transformed')
        self.assertTrue(ca['original_position'])


if __name__ == '__main__':
    unittest.main()
