# Resort snowfall verification

The main Snow collect job saves forecasts for the resorts in `reports.MOUNTAINS`. It uses the model snowfall already computed by Turbo Snow, including the app's corrections. This adds no weather service requests and leaves the forecast sent to phones unchanged.

## Files

* On `snow-history`, `hourly/YYYY-MM/*_<region>.json.gz` holds a snapshot after a successful forecast publication. Each series contains inches for the hour ending at the corresponding UTC timestamp. A missing forecast is null. The arrays cover the full forecast horizon, up to 14 days. Generation time and publication time are separate.
* On `snow-reports`, `reports.jsonl` holds report revisions, including the measurement interval, plot name, and elevation where known. The resort's update time may be hours after a reading.
* On `snow-history`, `stake-matches.jsonl` records the forecast and observation used for each comparison. `stake-scores.json` summarizes counts, mean absolute error, signed bias (positive means too much snow), and mean absolute error on days with measured snowfall. Seasons run from July through June.

## Reading the scores

[Palisades and Alpine](https://blog.palisadestahoe.com/operations/how-we-report-snow) measure from 5 a.m. to 5 a.m. Pacific. The collector keeps Mammoth and June forecasts and reports but waits for verified measurement metadata before scoring them. It never substitutes the feed update time.

For each report, use the latest forecast published at least 1, 2, 3, 5, or 7 days before the reading and no later than the start of accumulation. Skip a run if it is a full day older than the cutoff. Sum hours after the prior reading through the current reading, accounting for daylight saving time. A single missing hour excludes that model for the window. Revised reports replace earlier readings in the scores.

The comparison pairs corresponding base, middle, and summit levels. The forecast and stake can differ in elevation. Check both heights in the matches. For a direct model comparison, use dates common to both models at the same resort, level, and lead. The summary includes all complete windows for each model, so counts can differ.

To rebuild locally, run `python -m tahoe_snow.stake_scores score HISTORY_DIRECTORY REPORTS_JSONL` from `snow` with local copies of the two branches. The command rewrites only the two score files in the history directory. Legacy snapshots without hourly model data cannot supply the missing forecasts.
