# Resort snowfall verification

All five collectors save forecasts for the resorts in `reports.MOUNTAINS`. Each uses the model snowfall already computed by Turbo Snow, including the app's corrections. This adds no weather service requests and leaves the forecast sent to phones unchanged.

The main collector reads the existing local Boyne, Killington, and independent resort feeds alongside the public resort feeds listed in `reports.DIRECT`. A missing source does not block other resorts. Report dates use the forecast region’s local time zone.

The four regional collectors keep one week of compressed snapshots under `archive/hourly` on their respective data branches. They append each snapshot in a separate commit after publication succeeds. During sensor grading, the main collector copies these into permanent history, preserving their original timestamps. Allow about six hours for a regional run to arrive.

## Files

* On `snow-history`, `hourly/YYYY-MM/*_<region>.json.gz` holds a snapshot after a successful forecast publication. Each series contains inches for the hour ending at the corresponding UTC timestamp. A missing forecast is null. The arrays cover the full forecast horizon, up to 14 days. Generation time and publication time are separate.
* On `snow-reports`, `reports.jsonl` holds report revisions, including the measurement interval, plot name, and elevation where known. The resort's update time may be hours after a reading.
* On `snow-history`, `stake-matches.jsonl` records the forecast and observation used for each comparison. `stake-scores.json` summarizes counts, mean absolute error, signed bias (positive means too much snow), and mean absolute error on days with measured snowfall. Seasons run from July through June.

## Reading the scores

The archive accepts more resorts than the scorecard. A report needs both a verified interval and a known plot elevation. A forecast may be missing for a given lead even when a resort supplies a measurement.

* [Palisades and Alpine](https://blog.palisadestahoe.com/operations/how-we-report-snow) measure from 5 a.m. to 5 a.m. Pacific. The feed supplies plot elevations.
* [Alpental](https://www.summitatsnoqualmie.com/alpental/mountain-report) reports at 5 a.m. Pacific. Use the [NWAC station elevations](https://nwac.us/weather/stations/alpental). Exclude the evening switch to overnight telemetry. The neighboring Summit report lacks a specific plot elevation.
* [Steamboat](https://steamboat.com/-/media/steamboat/pdfs/press-kit-2026-2027.pdf) uses a 5 a.m. Mountain cutoff at [midmountain](https://steamboat.com/the-mountain/mountain-stats), 9,080 feet. Only this plot qualifies.
* [Alta](https://alta.com/stories/best-worst-season) measures at the Collins plot, 9,662 feet. The Alta reader preserves the measurement timestamp from `dated_at`. Select only the 4 a.m. Mountain reading of the rolling 24 hour total to avoid counting overlapping updates. Match the middle forecast elevation even though the feed stores its single reading in BaseArea.
* Other forecasts and reports are held for verification. For example, [Jackson Hole](https://www.jacksonhole.com/blog/how-we-measure-snow) gives a midmountain height of 8,180 feet, but the report posting time does not establish the measurement interval.

For each report, use the latest forecast published at least 1, 2, 3, 5, or 7 days before the reading and no later than the start of accumulation. Skip a run if it is a full day older than the cutoff. Sum hours after the prior reading through the current reading, accounting for daylight saving time. A single missing hour excludes that model for the window. Revised reports replace earlier readings in the scores.

The comparison pairs corresponding base, middle, and summit levels. The forecast and stake can differ in elevation. Check both heights in the matches. For a direct model comparison, use dates common to both models at the same resort, level, and lead. The summary includes all complete windows for each model, so counts can differ.

To rebuild locally, run `python -m tahoe_snow.stake_scores score HISTORY_DIRECTORY REPORTS_JSONL` from `snow` with local copies of the two branches. The command rewrites only the two score files in the history directory. Legacy snapshots without hourly model data cannot supply the missing forecasts.
