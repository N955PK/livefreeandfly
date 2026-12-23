# PDF logbook export — plan (saved for later)

A printable logbook built on the phone from the diver's own dives: a cover, a summary, then the dives.
It should look like a well-made paper logbook and be good enough to show a dive shop as proof of
experience. Nothing is uploaded.

Status: built. Export → Logbook (.pdf), or Select dives → Next → Logbook.

## Contents

1. **Cover.** The diver's full name and the Slate mark. Dives logged, hours underwater, places, and
   years, each over a thin accent rule. A world map, drawn from `land.txt` (x = (lon+180)·200,
   y = (84−lat)·200), with a dot for each place on the map. The date range under it. Depth is a plain
   fact like the others and is never singled out.
2. **Summary.** Dives and hours by year. Certifications in plain text: agency and level, then the date certified and the card number. Places grouped by
   country, with each country's flag and three-letter code. Computers used.
3. **Dives**, in one of three layouts:
   - **One per page.** Number, site, place, date, and entry time; the depth chart from `profChart`
     (light theme, vector, temperature lines included; the diver's own profile only, no buddies' profiles); a grid of nine facts (max and average depth,
     duration, water, gas, pressure, breathing rate, gradient factors, computer); buddies; notes, or
     ruled lines when there are none; up to three photos in the space below; and signature lines
     (buddy or instructor, signature, cert number). A dive that already has a buddy sign-off
     (`d.sig`, `d.sigName`) shows it instead of empty lines.
   - **Two per page.** Each chart full width, six facts in one row, buddies. No signature lines:
     they don't fit.
   - **Table.** One line per dive, about 26 per page: number, date, site, place, depth, time, water,
     buddies.
4. **Footer** on every page but the cover: "Full name · Slate logbook" and the page number.

## Details found in the mockup

- A place's country comes from `iso3Of(place)`, then from the dive site's coordinates with
  `nearCountry`, so a place like "Playa Porto Marie" still gets its flag. Tahiti and Tahiti Iti
  should be added to `ISLES` as PYF.
- The app's `.sig` class is the signature pad: the print styles must use other class names.
- Points for the map come from `mapData().groups`.
- Places are grouped by their short form (`placeShort`), so "Turneffe Atoll, Belize" and "Turneffe
  Atoll, BLZ" are one place. A dive's coordinates come from its site, else its own lat/lon.
- A US state on its own ("Hawaii") should read as USA.
- Buddies are the typed names plus the Slate buddies on the dive, without repeats.
- The table needs fixed column widths and one line per row (long names are cut with an ellipsis),
  or rows wrap and run into the footer.
- Photos sit in a row of three under the notes on the one-per-page layout. A saved buddy sign-off
  replaces the empty signature lines.

- Dives run in increasing order everywhere: oldest first, dive 1 at the front.
- The logbook is made by code from the logbook's own data, the same every time. Nothing is written
  or summarized by AI.

## The export sheet

Dives (all, a year, or the ones picked with Select dives); layout; photos on or off; signature lines
on or off; paper size (Letter or A4, from the region, changeable). Units follow Settings.

Starts from: the Export dialog ("Logbook (.pdf)") and the Select dives bar.

## How it is built

1. Slate writes the logbook as one print-styled page (always light, Avenir Next), reusing the chart,
   card, and formatting code.
2. iPhone: `SlateInbox.pdf` loads the page in a web view kept out of sight, captures each `.pg` section
   with `createPDF`, draws the pages at 72 points to the inch, and hands the PDF to the share sheet.
   Needs an Xcode rebuild.
3. Web: the same page in the browser's print dialog.
4. Big logbooks are built in pieces with a progress bar; photos are shrunk first.

## Defaults

- Layout: one dive per page (Full). Half and Table are the other choices.
- Photos and signature lines: on.
- Paper: Letter in the Americas that use it, A4 elsewhere; the last choice is kept until the app closes.
- Freedives are left out: their numbering is separate.
