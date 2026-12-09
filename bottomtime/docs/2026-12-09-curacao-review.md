# Curaçao site review, 9 December 2026

Four parallel audits (northwest, central west, Willemstad, east end plus Klein Curaçao) checked every Curaçao record against at least two dive guides where they loaded (duikersgids.nl, divecuracao.info, curacao.com, Wikipedia, Ocean Encounters, PADI/SSI snippets). Guide pages were sometimes 403/404, so some checks rest on search snippets.

## Changed in `data/dive-sites/dive-sites.csv`

- **Released from review (7):** Superior Producer, Tugboat, Airplane Wreck (Santa Martha), Snake Bay, Boca Sami, Eel Valley (its hold was a false match to an unrelated west-coast weir), Playa Manzaliña.
- **Added with a published position (5):** Blue Room (PADI 12.30017, -69.15542; ShowCaves gives a point about 330 m away), Mako's Mountain and Elvin's Plane Wreck (curacao.com), Tarpon City (divecuracao.info), Klein Curaçao (island point from Wikipedia).
- **Removed as duplicates (2):** Daaibooi Baai (kept as Playa Daaibooi, now "Daaibooi") and Rif Sint Marie (kept as St. Marie Reef).
- **Renamed, old names kept as aliases:** 19 records, for example Blue Bay Wall, Car Pile, Saba Wreck, Newport, Booby Trap.
- **Mushroom Forest and the Blue Room** are separate sites; the "& Blue Room" alias is gone.

## Not changed, needs a decision or a position

- **Witches Kitchen:** the point is 2-3 km inland; no guide publishes a position.
- **Position doubts:** Watamula (~1.1 km from curacao.com's point), Moomba Beach, Royal Reef (may be the same reef as Stella Maris), Playa Largu (two points 450 m apart), Tarpon Bridge (~0.6 km), Fuikbaai Anchorage.
- **Probable duplicates, low confidence:** Golf Course East End, Old Quarry Golf Course and Tee Box (one golf-course wall).
- **Marie Pampoen** is a beach entry for Car Pile; left out as a separate site.
- **Sites with no published coordinates (not added):** Light Tower, Seldom Reef, Pestbaai, Bullenbaai, Rolling Stones, Blue Bay House Reef, Blue Bay South, Vaersenbaai wreck, SS Mediator, Alphen, Scuba Lodge Reef, Lions Dive Reef, Sweet Bottom, Watamula Zuid, Playa Gipy, Cave of Love, Paradise, Korta Pe, Playa Kanoa, Boka Ascencion, Boka Grandi, Kathy's Paradise, Smokey's, Black Rock, Best Reef, Guliaw, Awa Blancu, Fuik Sea, Eastpoint, and the Klein Curaçao sides (Oost, Northwest, West, South Point).
- **Entry type** is blank everywhere; the audits suggest shore or boat for many sites if you want to fill it in.

## Added from the supplied illustrated map (approximate positions)

The map names 41 Curaçao sites that were not in the app and has no coordinates. Their positions are estimates, marked `approximate_from_map` in the `quality` column:

- **Read from the end of the leader line (14):** Playa Guepi, Watamula Hole, Northpunt, Boca Patrick, Boca Ascension, Houtjesbaai, Playa Kanoa, Boca Labadera, Jorisbaai and five Klein Curaçao sites (The Cave, East, Cannon Pile, The Edge, Easy Going). The map was fitted to the island's outline, which put Klein Curaçao where Wikipedia has it, so these should be within about 0.5-1 km.
- **Placed between neighbours (26):** sites in the west and south coast bundles, where the leader lines overlap, were placed along the coastline between the two nearest known sites in the map's order, so they can be 1-2 km off. Examples: Korta Pe, Playa Hulu, Light Tower, Bullenbaai, Marriot Reef, Dive City, Smokey's, Black Rock.
- **Sponge Forest:** uses curacao.com's published point.
- **Already in the app:** Watamula Reef, Sweet Bottom, Fisherman's Warf, Vaersenbaai, Punt Kanon and Playa Santu Pretu were added as aliases.
- **Not added:** "San Juan" is a group label (Playas San Juan, Chiki, Manzalina, Shon Mosa, Largu), not a site.

All 41 were then moved into open water, about 150 m off the shore, using the app's own coastline (`shore.txt`). My first placement put about 25 of them on land; they sat on the map's leader-line ends, which are on the coast, and on chords that cut across the island.

Klein Curaçao's five sites were then re-placed against the island itself: the map's island outline (18 x 49 px) was stretched onto the real outline (0.85 x 2.4 km) and each site's position relative to it was carried across, then moved about 130 m off the shore. The island is small, so they should be within roughly 100-300 m of where the map draws them.
