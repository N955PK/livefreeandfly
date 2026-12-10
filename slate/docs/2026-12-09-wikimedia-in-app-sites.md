# Wikimedia enrichment for sites already in the app

Research date: 2026-12-09. Read-only. Scope: only the 196 sites in `bottomtime/sites.json` (six pilot regions). This narrows the earlier six-destination Wikimedia pass; Cape Peninsula/False Bay records and sites not in the app are out of scope. Method: Wikipedia and Wikivoyage geosearch (1.5 km) around every in-app site, then name-matched article intros, coordinates and revision IDs. Coordinates are published points with unknown accuracy; nothing here changes site positions. Text adapted from Wikipedia/Wikivoyage carries CC BY-SA 4.0 with attribution to the article's contributors and a link to the revision.

## Clear matches (article is the in-app site)

| In-app site(s) | Article (revision) | Wiki point | Offset | Note |
|---|---|---|---|---|
| Playa Kalki; Playa Kalki / Alice in Wonderland (`osm:node/449247479`, `odm:7mrj9i`) | [Playa Kalki](https://en.wikipedia.org/w/index.php?title=Playa_Kalki&oldid=1340704182) | 12.37556, -69.15778 | 194 m / 96 m | Beach reference, not the underwater position. Alice in Wonderland = mushroom coral formations. |
| Daaibooi Baai; Playa Daaibooi (`osm:node/663869385`, `odm:e0jttg`) | [Daaibooi](https://en.wikipedia.org/w/index.php?title=Daaibooi&oldid=1340717247) | 12.21222, -69.08444 | 127 m / 237 m | Two in-app records for one beach: possible duplicate, review before merging. |
| Grote Knip | [Grote Knip](https://en.wikipedia.org/w/index.php?title=Grote_Knip&oldid=1340717630) | 12.35167, -69.15167 | 170 m | New vs. the first pass. Also called Playa Abou. |
| Playa Forti | [Playa Forti](https://en.wikipedia.org/w/index.php?title=Playa_Forti&oldid=1369027545) | 12.36667, -69.15333 | 94 m | New. |
| Piscadera Bay | [Piscadera Bay](https://en.wikipedia.org/w/index.php?title=Piscadera_Bay&oldid=1377377304) | 12.1249, -68.9668 | 412 m | New. Waterway/neighbourhood point, not a dive entry. |
| Palancar Caves (parent of Bricks, Caves) | [Palancar Reef](https://en.wikipedia.org/w/index.php?title=Palancar_Reef&oldid=1326758362) | 20.34389, -87.02611 | 531 m | Parent-area enrichment only; no subsection coordinates in the article. |
| Felipe Xicotencatl C-53 Wreck; Wreck C-53 (`odm:xyvvey`, `osm:node/663869368`) | [USS Scuffle](https://en.wikipedia.org/w/index.php?title=USS_Scuffle&oldid=1378233448) | none | n/a | Vessel history only. In-app points are ~1.4 km apart: review. |
| Avalon Dive Park (`osm:node/3645125151`) | Wikivoyage [Avalon](https://en.wikivoyage.org/w/index.php?title=Avalon&oldid=5443180) (listing: Casino Point Dive Park) | none | n/a | Verify alias; do not use Avalon city centre as a point. |
| Stingray City - Grand Cayman (`odm:qbjfkt`) | [Stingray City, Grand Cayman](https://en.wikipedia.org/w/index.php?title=Stingray_City,_Grand_Cayman&oldid=1269409441) | 19.3757, -81.3048 | **4.2 km** | In-app point (19.3845, -81.3434) is far from the article's. Article separates the shallow sandbar from the deeper dive site; resolve which the app means before using either point. |

## Area articles (context links only)

- Bonaire: [Bonaire National Marine Park](https://en.wikipedia.org/w/index.php?title=Bonaire_National_Marine_Park&oldid=1362702833) (sea around Bonaire and Klein Bonaire to 60 m) and [Klein Bonaire](https://en.wikipedia.org/w/index.php?title=Klein_Bonaire&oldid=1388653291). Useful as region/area links for the 47 in-app Bonaire sites.
- Curaçao: [Seaquarium Beach](https://en.wikipedia.org/w/index.php?title=Seaquarium_Beach&oldid=1340719932) (136 m from Stella Maris / Ocean Encounters), [Baya Beach](https://en.wikipedia.org/w/index.php?title=Baya_Beach&oldid=1340705495) (544 m from Director's Bay), [Sint Michiel](https://en.wikipedia.org/w/index.php?title=Sint_Michiel&oldid=1376865010) (442 m from Sun Reef), [Spaanse Water](https://en.wikipedia.org/w/index.php?title=Spaanse_Water&oldid=1376884184). Nearby, not the same feature; link at most as "nearby".
- Grand Cayman: [Seven Mile Beach](https://en.wikipedia.org/w/index.php?title=Seven_Mile_Beach,_Grand_Cayman&oldid=1378096012) near Aquarium and Angelfish Reef (245 m / 356 m).
- Cozumel: [Villa Blanca Reef](https://en.wikipedia.org/w/index.php?title=Villa_Blanca_Reef&oldid=1364360474) article point is 335-360 m from in-app Julio Kin shore dive and Tikila Beach; the site itself is not in the app.
- Monterey/Catalina: Wikivoyage [Catalina Island](https://en.wikivoyage.org/w/index.php?title=Catalina_Island&oldid=5397128) only; no new site points in range.

## False friend

Wikipedia's [Punta Sur](https://en.wikipedia.org/wiki/Punta_Sur) is on Isla Mujeres (20.28, -86.99), not Cozumel's Punta Sur park. Do not attach it to in-app `Punta Sur - Devil’s Throat` or `Punta Sur Reef`.

## Not in the app (skip for now)

Hilma Hooker, USS Kittiwake, Playa Porto Marie, Playa Lagun, Descanso Beach and Lover's Cove were in the earlier pass but have no matching published record in the bundle (Kittiwake is only a 260 m neighbour of Doc Poulson). The geosearch also hit ~60 unrelated landmarks (schools, churches, hotels): ignored.

## Suggested next steps

1. Decide Stingray City's meaning (sandbar vs. deeper site) and fix or split the record.
2. Review the Daaibooi and C-53 pairs for duplicates.
3. Attach summaries and revision links to the nine clear matches under a "From Wikipedia" credit line.
