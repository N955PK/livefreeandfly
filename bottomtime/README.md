# bottom/time

A dive logbook. One page, no build step. Dives live in the browser; sign in with Google to keep a private copy in
the cloud that follows you between devices.

## Cloud sync setup (once)

The page uses the same Supabase project as ski/lease and the game room.

1. In the Supabase SQL editor, run `sql/1_sync.sql`. It is safe to run again.
2. In the same editor, run this with your own Google address. It is the only place the list of who may save is
   written down; it is not in this repo.
   `insert into bottomtime.allowed_emails (email) values ('you@example.com') on conflict do nothing;`
3. Authentication, URL Configuration: add `https://livefreeandfly.org/bottomtime/` to the redirect URLs. The Google
   provider is already on for ski/lease.

Any Google account can sign in, but only addresses on the list can read or write anything. Rows are kept per
account, and the tables have no direct access: the page talks to three functions (`bottomtime_me`,
`bottomtime_pull`, `bottomtime_push`) that check who is signed in.

Sync is last-edit-wins per dive. Deletions travel too. With no sign-in the logbook works as before, on this device.

## Bringing dives in from a Shearwater Teric

Export a database from Shearwater Cloud, then:

    python3 tools/shearwater_db_to_bottomtime.py Shearwater_Cloud.db my-dives.json

and import `my-dives.json` under More. Importing again skips dives already there.

## Map

The Map tab plots your dives on a world map (`land.txt` holds the world's coastlines and `coast.txt` a finer set in 5-degree tiles, used when zoomed in and made by `tools/mkcoast.py`; both drawn from Natural Earth, public domain). Shearwater exports carry no GPS, so places come from site names (a built-in list of dive destinations), from nearby dives on the same trip, or from you: dives it cannot place are listed under the map, and "Place" lets you pick a destination or type coordinates. The place is saved on the dives (`lat`, `lon`, `loc`) and syncs like everything else. Nothing is sent to a map service.
