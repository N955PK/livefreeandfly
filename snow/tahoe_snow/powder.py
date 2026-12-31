"""Powder score: one transparent 0-10 number for how good the powder should ski.

fresh score = depth points x ratio factor x wind factor x layering factor x rain factor x timing factor
The same text is shown on the site's method page; change them together.
"""
from dataclasses import dataclass

import numpy as np

DEPTH_SCALE_IN = 6.0
FORMULA = [
    ("Fresh snow", "10 x (1 - exp(-new snow / 6 in)): 6 in gives 6.3, 12 in gives 8.6, 18 in gives 9.5."),
    ("Ratio factor", "0.55 at a snow ratio of 6:1 or less, rising to 1.0 at 12:1, flat to 20:1, 0.95 above."),
    ("Wind factor", "1.0 up to 15 mph ridge wind during and 12 h after the snow, falling to 0.6 at 45 mph."),
    ("Layering factor", "1.05 when the snow gets lighter through the storm (ratio up by 2 or more), "
                        "0.93 when it gets heavier by 2 or more, else 1.0."),
    ("Rain factor", "1 - 0.6 x the share of the storm's water that fell as rain here, "
                    "then x 0.6 if 2 mm or more of rain fell in the last 6 h."),
    ("Timing factor", "0.95 + 0.10 x the share of the snow that fell overnight, between 4 pm and 8 am."),
    ("After a storm", "At resorts, yesterday’s snow can count for one more day. Credit starts above 6 inches "
                      "and grows through 24 inches. Daytime snowfall and gusts above 35 mph increase the chance "
                      "that some terrain stayed untracked. Ridge wind reduces the credit. It fades to zero as the next ski day’s high rises from 32°F to 40°F or rain reaches 2 mm."),
    ("Combined score", "Start with the fresh score. A leftover powder rating of 8 fills 80% of the gap "
                       "between that score and 10."),
]


@dataclass
class DayPart:
    snow_in: float
    slr: float
    slr_change: float = 0.0
    ridge_wind_mph: float = 0.0
    rain_share: float = 0.0
    late_rain_mm: float = 0.0
    overnight_share: float = 0.5


def ratio_factor(slr: float) -> float:
    return float(np.interp(slr, [6.0, 12.0, 20.0, 20.01], [0.55, 1.0, 1.0, 0.95]))


def wind_factor(mph: float) -> float:
    return float(np.interp(mph, [15.0, 45.0], [1.0, 0.6]))


def layering_factor(slr_change: float) -> float:
    return 1.05 if slr_change >= 2.0 else 0.93 if slr_change <= -2.0 else 1.0


def rain_factor(rain_share: float, late_rain_mm: float) -> float:
    return (1.0 - 0.6 * float(np.clip(rain_share, 0.0, 1.0))) * (0.6 if late_rain_mm >= 2.0 else 1.0)


def score(part: DayPart) -> float:
    if not np.isfinite(part.snow_in) or part.snow_in <= 0 or not np.isfinite(part.slr):
        return 0.0
    depth = 10.0 * (1.0 - np.exp(-part.snow_in / DEPTH_SCALE_IN))
    timing = 0.95 + 0.10 * float(np.clip(part.overnight_share, 0.0, 1.0))
    value = (depth * ratio_factor(part.slr) * wind_factor(part.ridge_wind_mph) * layering_factor(part.slr_change)
             * rain_factor(part.rain_share, part.late_rain_mm) * timing)
    return float(np.clip(value, 0.0, 10.0))


def with_leftovers(fresh: float, storm: dict, peak_f: float, wind_mph: float, rain_mm: float) -> float:
    """One ski day of potential untracked snow. Heuristic, independent of actual lift status."""
    depth = storm["snow_in"]
    # Increase the retained fraction continuously with depth and possible disruption.
    disruption = max(storm["day_in"] / depth, np.clip(((storm.get("gust_mph") or 0) - 35) / 30, 0, 1))
    retained = np.interp(depth, [6, 12, 24], [0, .25, .60]) * (1 + .5 * disruption)
    preservation = np.interp(peak_f, [32, 40], [1, 0]) * np.interp(rain_mm, [0, 2], [1, 0])
    leftover = score(DayPart(snow_in=depth * retained, slr=storm["slr"], rain_share=storm["rain_share"],
                             ridge_wind_mph=wind_mph, overnight_share=0))
    return fresh + (10 - fresh) * leftover / 10 * preservation
