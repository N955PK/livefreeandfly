from datetime import datetime, timezone

import pytest

from tahoe_snow.sources.plows import parse


def feed(*locations):
    marks = "".join(f"""
    <Placemark id="not-published">
      <description><![CDATA[
        <strong>Plow is near:</strong> Route 80
        <strong>Heading:</strong> West North West
        Last updated: <strong>{day}</strong> 8:20am
      ]]></description>
      <Point><coordinates>{coords}</coordinates></Point>
    </Placemark>""" for coords, day in locations)
    return f'<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{marks}</Document></kml>'.encode()


@pytest.mark.parametrize(("month", "utc_hour"), [(1, 16), (7, 15)])
def test_preserves_caltrans_pacific_time_and_drops_vehicle_ids(month, utc_hour):
    data = feed(("-120.2,39.3,0", f"{month}/12/2026"), ("nan,39", "12/31/2026"), ("-120,39", ""))
    when = datetime(2026, month, 12, utc_hour, 20, tzinfo=timezone.utc)
    assert parse(data) == [{"lat": 39.3, "lon": -120.2, "at": int(when.timestamp()),
                            "route": "80", "heading": "West North West"}]


def test_empty_feed_and_broken_feed_are_different():
    assert parse(feed()) == []
    with pytest.raises(ValueError):
        parse(feed(("0,0", "1/1/2026")))
    with pytest.raises(ValueError):
        parse(b"<html/>")
