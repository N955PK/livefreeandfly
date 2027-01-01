import json

from tahoe_snow.config import ALL_RESORTS, ROOT


def test_route_coverage_and_coordinates():
    routes = json.loads((ROOT / "data/lifts.json").read_text())
    areas = json.loads((ROOT / "tools/lift_areas.json").read_text())
    assert set(routes) == set(areas) == {r.key for r in ALL_RESORTS.values() if r.kind == "resort"}
    for key, lines in routes.items():
        assert lines, key
        for name, ref, points in lines:
            assert isinstance(name, str) and isinstance(ref, str)
            assert len(points) >= 4 and len(points) % 2 == 0
            assert points[:2] != points[-2:]
            assert all(isinstance(n, int) and abs(n) <= 14000 for n in points)


def test_lift_assets_in_offline_shell():
    sw = (ROOT / "sw.js").read_text().split("const SHELL = ")[1].split("];")[0]
    for asset in ("data/lifts.json", "lift-map.js"):
        assert f"'{asset}'" in sw
