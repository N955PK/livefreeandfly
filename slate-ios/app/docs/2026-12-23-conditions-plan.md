# Conditions at dive sites — plan

Wind, swell, current, water temperature, and tide for any dive site: the last three days and the next five, from free
data, drawn on the phone as a living map of the water around the site. Plus an honest answer on visibility.

Status: the Conditions page (map and forecast), the Tools slate, the site guide's Conditions button, the Settings switch, and the privacy
page are built, and conditions are saved on dives (a "Model conditions" card on Details). Still to build: divers' own visibility on the
site card.

## What the free data can give

**Open-Meteo** (open-meteo.com) has the most useful free data. There is no key, it is global, and the phone can call it
directly: it sends `Access-Control-Allow-Origin: *`, checked from here. One call covers both windows:
`past_days=3&forecast_days=6`.

- **Marine API** (`marine-api.open-meteo.com/v1/marine`), hourly. A test call for a Bonaire point returned data.
  - Swell: `swell_wave_height`, `swell_wave_period`, `swell_wave_direction`.
  - Wind waves: `wind_wave_height`, `wind_wave_period`, `wind_wave_direction`.
  - Total waves: `wave_height`.
  - Current: `ocean_current_velocity` and `ocean_current_direction` (the direction the water is heading).
    The current model runs at about 8 km. In km/h it comes back rounded to whole numbers, too coarse for knots, so ask
    for m/s (`wind_speed_unit=ms`) and convert.
  - The current is open-water current, offshore of the site, never the current on the reef. It is labelled that way.
  - Water temperature: `sea_surface_temperature`.
  - Tide: `sea_level_height_msl`, sea level including tides. It is measured from mean sea level, not chart datum, so
    show the shape of the tide (high and low times), not depths.
  - Past days: up to 92 back. Forecast: up to 8 days.
- **Weather API** (`api.open-meteo.com/v1/forecast`), hourly: `wind_speed_10m`, `wind_direction_10m`, and
  `wind_gusts_10m`. Past days up to 92, forecast up to 16. It takes `wind_speed_unit=kn`.
  - Sky and air in the same call: `temperature_2m`, `weather_code` (the WMO code: clear, partly cloudy, fog, drizzle,
    rain, showers, thunderstorms), `cloud_cover`, `precipitation`, and `is_day`. Daily: `temperature_2m_max`,
    `temperature_2m_min`, `weather_code`, `uv_index_max`. It takes `temperature_unit=fahrenheit`.
- **Several sites in one call.** Coordinates are comma-separated, so a trip's sites can come in one request.
- **The coast caveat**, in their words: "Accuracy at coastal areas is limited." Models choose the nearest sea cell: the
  Bonaire test snapped about 4 km offshore. That is fine for "is a swell coming", but not a promise about a cove.

**Licence: settled.**
- The data is CC BY 4.0, used with credit.
- Slate uses the free API: it is a non-profit app with no subscriptions or advertising, which Open-Meteo's terms count
  as non-commercial.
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

**The Conditions page** opens from the Tools slate, from a site in the site guide (map → site), and from a dive's
Details tab for dives logged in the last 92 days. Its first view is a map.

**Header**, laid out like the Critters header:
- Title "Conditions", with the place under it as a dropdown (like Critters' region).
  - The dropdown: **My location** first, then the site shown, the sites nearby, and "Any dive site…".
- Under it, one row: the **Map | Forecast** switch, then two round buttons.
  - **Pin**: opens the same site list.
  - **Location arrow**: goes to My location, and turns green while it is on.

**Map**: the app's own map, zoomed on the site's island or coast, about 30 km across.
- **The place mark.**
  - A site shows as a green pin, its point on the site.
  - With My location on, there is no pin: a green dot with a slow pulsing ring marks where the diver is.
  - Beside it, the name and, when the site is sheltered from the swell, a green "In the lee".
- **Three layers**, drawn over the water only, moving with the data for the hour shown:
  - **Swell**: long thin blue crest lines travelling the way the swell goes, spaced by the period, brighter and thicker
    with height. They bend around the island and fade out in its lee. On the exposed coast, a soft surf glow breathes
    with each set.
  - **Current**: about 14 long purple streams that follow the current, curving where it curves, faster and longer with
    speed. A fading tail, no head.
  - **Wind**: faint white streaks of air over the water, faster and longer with the wind, gusting, slower in the
    island's shadow.
- Calm and minimal: no arrows, no barbs, no grid, no labels on the water.

**Panel** at the bottom, one card:
- Three figures, each a button: **Wind**, **Swell**, **Current**, with a small key line in the layer's colour.
  - Big number: "12 kn", "0.3 ft", "2.0 kn".
  - Under it, standard notation: wind "NE · G15", swell "NE · 6 s" (where it comes from, and the period), current
    "Set WNW" (where it goes).
  - Tap one to fade its layer out; it dims. Tap again to bring it back.
  - The figures are for the site itself, not the open sea around it (see "Site, not region" below).
- Above the three figures, one quiet line for the hour shown: a small sky icon, the sky in a word, and the air
  temperature, for example "Partly cloudy · 84 °F". Not a layer, so not a button.
- A day track: nine days, three back and five ahead, today marked. Each day has a small sky icon above its name, for
  that day's weather. A thin glowing playhead marks the hour shown, with
  "Today · 13:00" under the track. It opens at now; drag along the track to move through the days, and the map and
  figures follow.

**Forecast** (the switch's other side): the detail, as small multiples on one time axis, over the same nine days.
  - **Wind**: a line in knots, with arrows every 6 hours pointing downwind.
  - **Swell**: height as a filled area; period and direction as an arrow with seconds.
  - **Current**: speed in knots, with arrows.
  - **Water**: temperature line, using the same 55 °F (cold) to 80 °F (warm) colours as the depth chart's temperature
    lines.
  - **Tide**: a smooth curve with high and low times.
  - **Air**: temperature line, with the day's sky icons along the top and rain as light bars.
- Drag to scrub; the figures above read that hour, like the depth chart's cursor.
- Wind and current are always in knots. Swell follows Settings (ft or m), and so do water and air temperature (°F or
  °C).
- Look and feel: one card in the slate style, light lines, no gauges. **Fun bits:**
  - Sunrise, sunset, and moon phase on each day, worked out on the phone from the date and position.
  - A night-dive moon marks full and new moons, which bring the strongest tides.
  - On a dive's own card, a dot marks the hour of the dive on each line: "this is what it was doing when you were
    down".

**A Tools slate: "Conditions".**
- It shows the next dive spot: the site you dived most recently if you are still near it, otherwise the place nearest
  your location (if allowed).
- Big figures: wind, swell, and current now, with the sky and air temperature on one small line above them.
- Under them, a row of five days, each with its own summary: the day's name, a word chosen by code from fixed
  thresholds (Calm, Light, Moderate, Rough, set by the worst of wind, swell, and current), and its wind and swell in
  small figures, with the day's sky icon and high, for example "Thu · Light · 9 kn · 0.6 m · 86°".
- Tap anywhere to open the Conditions page.

**On a dive, automatically.** When a dive within the last 92 days has a position, Slate fetches the conditions for the
dive's hour on its own, once, and stores them on the dive.
- Stored apart from the diver's fields, as `d.cond`: wind, gusts, swell (height, period, direction), current, surface
  water temperature, tide state, air temperature, and sky.
- What the diver entered (Visibility, Current, water temperature) always wins; the model's values are shown beside it,
  labelled "Model".
- A dive moved to a new site or time is fetched again. With no connection, it waits and tries the next time the dive
  is opened.
- This feeds Trends later, for example visibility against swell at a site.

**The dive planner** shows no weather or conditions.

## Site, not region

The open sea around an island is not what a site feels. So Slate fetches a region, and works out the site:
- **The region**: a grid of points over the map, about 9 km apart (77 points covered Bonaire), in one marine call and
  one weather call. This drives the moving layers, so the swell visibly wraps and weakens around the coast.
- **The site**: the grid blended to the site's position, then sheltered: Slate looks upswell from the site over the
  app's own land shapes; land close upswell cuts the height (Salt Pier: about 0.3 ft against 3–4 ft on the windward
  side). Wind is cut the same way in the lee of land. That is when "In the lee" shows.
- The day's word (Calm, Light, Moderate, Rough) uses wind and swell at the site. The offshore current is shown, never
  counted, since it is not the current on the reef.

## How it is built

1. `cond(lat, lon)` makes two calls (marine and weather) for the grid around the place, each with
   `past_days=3&forecast_days=6&timezone=auto&cell_selection=sea`; current in m/s, converted to knots.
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
- Only positions go out, rounded to about 5 km, with no identifiers: the grid around a site, or, with My location
  on, the grid around the diver, centred on their rounded position.
- It goes out only when a conditions card is on screen.
- The privacy page gets a new paragraph saying what is sent, to whom, and when, with a link to Open-Meteo's terms.
- A switch in Settings → Privacy: "Conditions for dive sites", on by default once the paragraph is live. Off hides the
  cards.

## Build order

1. The Conditions page: the map with its three layers, the panel, the day track, and the Forecast view, with caching.
2. "Your visibility here" on the site card, from the dive form's Visibility.
3. The Tools slate.
4. Conditions saved on dives automatically.
5. Look at the satellite clarity data and NOAA US data (research).

## Sky icons

Line icons drawn in the app's own style, the same weight as the header buttons, never emoji. The WMO codes fold into
eight: Clear, Mostly sunny, Partly cloudy, Cloudy, Fog, Rain (drizzle and rain), Showers, and Thunderstorms. At night
(`is_day` 0) Clear and Mostly sunny show a moon in the moon's phase. One table maps codes to icon and word.

The sky does not go into the day's word (Calm, Light, Moderate, Rough). Thunderstorms add a small warning mark on that
day instead.

## Decided

- Knots for wind and current everywhere.
- Conditions on a dive are filled in automatically.
- The Tools slate shows a summary for each of the next five days, not one word for all five.
- The free Open-Meteo API: Slate is non-profit.
- The page opens on the map. Three days back, five ahead.
- Standard notation, assuming the diver knows it: wind from and gusts, swell from and period, current set.
- A pin for a site; the pulsing dot only for the diver's own location.
