# Conditions at dive sites — plan

Wind, swell, current, water temperature, and tide for any dive site: the last five days and the next five, from free
data, drawn on the phone. Plus an honest answer on visibility.

Status: researched, not built.

## What the free data can give

**Open-Meteo** (open-meteo.com) has the most useful free data. There is no key, it is global, and the phone can call it
directly: it sends `Access-Control-Allow-Origin: *`, checked from here. One call per site covers both windows:
`past_days=5&forecast_days=6`.

- **Marine API** (`marine-api.open-meteo.com/v1/marine`), hourly. A test call for a Bonaire point returned data.
  - Swell: `swell_wave_height`, `swell_wave_period`, `swell_wave_direction`.
  - Wind waves: `wind_wave_height`, `wind_wave_period`, `wind_wave_direction`.
  - Total waves: `wave_height`.
  - Current: `ocean_current_velocity` and `ocean_current_direction` (the direction the water is heading).
    The current model runs at about 8 km.
  - Water temperature: `sea_surface_temperature`.
  - Tide: `sea_level_height_msl`, sea level including tides. It is measured from mean sea level, not chart datum, so
    show the shape of the tide (high and low times), not depths.
  - Past days: up to 92 back. Forecast: up to 8 days.
- **Weather API** (`api.open-meteo.com/v1/forecast`), hourly: `wind_speed_10m`, `wind_direction_10m`, and
  `wind_gusts_10m`. Past days up to 92, forecast up to 16. It takes `wind_speed_unit=kn`.
- **Several sites in one call.** Coordinates are comma-separated, so a trip's sites can come in one request.
- **The coast caveat**, in their words: "Accuracy at coastal areas is limited." Models choose the nearest sea cell: the
  Bonaire test snapped about 4 km offshore. That is fine for "is a swell coming", but not a promise about a cove.

**Licence: one thing to settle first.**
- The data is CC BY 4.0, so it may be used, commercial use included, with credit.
- The free API, though, is for non-commercial use only. Open-Meteo's own example of non-commercial use is
  "private or non-profit apps that do not have subscriptions or advertising". Slate has neither, but it is on the App
  Store.
- Ask info@open-meteo.com before building. If they say it needs a plan, API Standard is 1M calls a month on
  `customer-api.open-meteo.com` with a key. That key would live in the app.
- Free limits are per IP, and so per phone: 600 calls a minute and 10,000 a day. Slate would use a handful a day.
- **Attribution:** a line on the conditions card, "Data: Open-Meteo, Copernicus, NOAA, DWD, ECMWF", linking to their
  page.

**US-only extras (later, maybe).** NOAA buoys (NDBC) and NOAA tide and current stations are public domain, and
measured rather than modelled. Neither could be reached from here, so they are unverified. Worth a look only if Open-Meteo
falls through.

## Visibility, honestly

No free service forecasts underwater visibility. There are three ways to come close, best first:

1. **Divers' own numbers.** The dive editor already has Visibility (`d.vis`), and Current (`d.current`).
   - A site's card can say "Visibility on your dives here: usually 15–20 m (6 dives)", from the dives logged there.
   - Later, buddies' dives at the same site, through the feed, if the poster shares it.
   - This is the only number a diver would trust.
2. **A clarity hint from conditions.** A big swell or strong wind in the last two days usually stirs things up.
   - Show a plain flag: "Rough for two days: visibility may be down".
   - Say it is a guess, and never show it as a number.
3. **Satellite water clarity** (NOAA CoastWatch, VIIRS `Kd490`, roughly 4 km and daily).
   - Free, but clouds leave gaps, and it is weakest right at the shore, where people dive.
   - The NOAA servers did not answer from here, so it is unverified.
   - A research item, not part of the first build.

## In the app

**A conditions slate on a site.** It goes in the site guide (map → site), and on a dive's Details tab for dives logged
in the last 92 days.

- A row of eleven days, today in the middle and marked.
- Small multiples share one time axis:
  - **Wind**: a line in knots, with arrows every 6 hours pointing downwind.
  - **Swell**: height as a filled area; period and direction as an arrow with seconds.
  - **Current**: speed in knots, with arrows.
  - **Water**: temperature line, using the same 55 °F (cold) to 80 °F (warm) colours as the depth chart's temperature
    lines.
  - **Tide**: a smooth curve with high and low times.
- Tap a day to scrub it; the figures above read that hour, like the depth chart's cursor.
- Wind and current are always in knots. Swell follows Settings (ft or m), and so does water temperature (°F or °C).
- Look and feel: one card in the slate style, light lines, no gauges. **Fun bits:**
  - Sunrise, sunset, and moon phase on each day, worked out on the phone from the date and position.
  - A night-dive moon marks full and new moons, which bring the strongest tides.
  - On a dive's own card, a dot marks the hour of the dive on each line: "this is what it was doing when you were
    down".

**A Tools slate: "Conditions".**
- It shows the next dive spot: the site you dived most recently if you are still near it, otherwise the place nearest
  your location (if allowed).
- Big figures: wind, swell, and current now.
- Under them, a row of five days, each with its own summary: the day's name, a word chosen by code from fixed
  thresholds (Calm, Light, Moderate, Rough, set by the worst of wind, swell, and current), and its wind and swell in
  small figures, for example "Thu · Light · 9 kn · 0.6 m".
- Tap anywhere to open the full card.

**On a dive, automatically.** When a dive within the last 92 days has a position, Slate fetches the conditions for the
dive's hour on its own, once, and stores them on the dive.
- Stored apart from the diver's fields, as `d.cond`: wind, gusts, swell (height, period, direction), current, surface
  water temperature, and tide state.
- What the diver entered (Visibility, Current, water temperature) always wins; the model's values are shown beside it,
  labelled "Model".
- A dive moved to a new site or time is fetched again. With no connection, it waits and tries the next time the dive
  is opened.
- This feeds Trends later, for example visibility against swell at a site.

**The dive planner.** When the planned site is known, show tomorrow's current next to the no-stop limits.

## How it is built

1. `cond(lat, lon)` makes two calls (marine and weather), each with
   `past_days=5&forecast_days=6&timezone=auto&cell_selection=sea`.
2. It keeps the results by a rounded position (0.05°, about 5 km) and the hour.
   - Keep for 1 hour for the forecast and indefinitely for past days.
   - Store in IndexedDB beside the photo cache, so a site viewed on the boat shows offline later, marked "as of 9:40".
3. Only what is on screen is fetched: one site, or a trip's sites in one call. Nothing is fetched in the background.
4. Thresholds and words live in one table, so they can be tuned. Wind and current are in knots everywhere.
   - Wind (kn): Calm < 7, Light < 12, Moderate < 18, Rough ≥ 18.
   - Swell (m): < 0.5, < 1, < 2, ≥ 2.
   - Current (kn): < 0.3, < 0.7, < 1.2, ≥ 1.2.
5. Charts reuse the depth chart's drawing helpers, so they look like the rest of Slate.
6. The model's grid cell is shown as a faint dot on the site's map, so it is clear the numbers are for open water
   nearby.

## Privacy

Slate contacts no outside data service today, so this needs care.
- Only a site's position goes out, rounded to about 5 km, with no identifiers. The phone's own location is used only
  to pick the nearest site and is never sent.
- It goes out only when a conditions card is on screen.
- The privacy page gets a new paragraph saying what is sent, to whom, and when, with a link to Open-Meteo's terms.
- A switch in Settings → Privacy: "Conditions for dive sites", on by default once the paragraph is live. Off hides the
  cards.

## Build order

1. Settle the licence with Open-Meteo.
2. Site guide card: wind, swell, current, water, and tide, five days each way, with caching.
3. "Your visibility here" on the site card, from the dive form's Visibility.
4. The Tools slate.
5. Conditions saved on dives automatically, then the planner hint.
6. Look at the satellite clarity data and NOAA US data (research).

## Decided

- Knots for wind and current everywhere.
- Conditions on a dive are filled in automatically.
- The Tools slate shows a summary for each of the next five days, not one word for all five.

## Open decision

- Build on the free API now, or wait for Open-Meteo's answer?
