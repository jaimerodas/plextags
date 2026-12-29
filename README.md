# PlexTags

A local web app that cleans up the **genre tags** and **collections** in a Plex
library. It shows the library as a TV-style *channel lineup*: each genre is a
channel, and every movie or show with that tag is a title in the channel. You
edit the channels, review the queued changes, and push them all to Plex in one
save.

![The channel guide, with the Musical genre open](docs/lineup.png)

Everything runs on your own machine and talks directly to your Plex Media
Server. The optional **Classify genres** command is the exception: it sends
titles and synopses to outside services. See [Privacy and data](#privacy-and-data).

## Why it exists

Plex's metadata agents assign genres generously and inconsistently. *DuckTales*
comes back tagged "Science Fiction" and "Action", and *The Americans* picks up
"Mystery". The Plex UI can only fix one title at a time, and it cannot show a
genre as a group. PlexTags inverts the view: you open the "Mystery" channel,
find the titles that do not belong, and pull them out.

When PlexTags writes a change, it also sets `genre.locked=1` on the item. Then
the Plex agents do not overwrite your correction on the next metadata refresh.

## Features

- **Genre channels** — see every genre as a group with its running time, add
  and remove titles, and create, rename, or merge genres.
- **Collections** — the same workflow for Plex collections, plus create,
  rename, summary edits, and delete.
- **Staged edits** — every change waits in a pending list. Nothing touches Plex until
  you press Save, and one Save applies everything. Queued changes survive a
  page reload and a switch to another library.
- **Automatic genres** — let a classifier pick one to three genres for every
  title, then review the changes before you save.
- **Locked corrections** — each write locks the field, so Plex agents keep
  your changes.
- **Offline browsing** — read the cached library without a Plex sign-in.

## Install

You need `uv`. Node is optional: when the system node is missing or too
old, `bin/dev` installs a local copy into `.node/`.

```bash
brew install uv    # macOS; on Linux, install uv your usual way
git clone https://github.com/jaimerodas/plextags.git
cd plextags
```

## Run

```bash
bin/dev
```

The script installs the missing Python and npm dependencies, starts both
servers with tagged output, and prints the URL to open. Ctrl-C stops
everything.

```
bin/dev          both servers
bin/dev --api    backend only
bin/dev --web    frontend only
```

Under the hood there are two processes: the FastAPI backend on port **8998**
and the Vite dev server on port **5173**. Vite proxies `/api` to the backend,
so **open http://localhost:5173** — not 8998. The backend does not serve the
frontend. To run them by hand:

```bash
uv run uvicorn server.main:app --port 8998   # terminal 1
npm run dev --prefix web                      # terminal 2
```

## First-time setup

1. Open http://localhost:5173 and click **Sign in with Plex**. A plex.tv tab
   opens for the PIN approval. There is no token to copy.
2. Pick a server. The app lists the servers on your account and tests each
   connection, with local connections first.
3. Click **Download library**. The app pulls every movie (or show), with its
   genres and collections, into a local cache. This is a per-item fetch, so it
   takes a moment and shows progress.

## Usage

The list on the left shows every channel: genres first, then collections. The
bar under a channel shows how many hours it holds. Sort the list by name or by
hours. Click **Genres** or **Collections** to fold that group. If the bars show titles and not hours, use
**Refresh library** in the ⋯ menu once.

The search box finds titles and channels. Press `/` to jump to it.

### Genres

Open a channel to see its titles. The × on a title queues a removal, and
**Add a title** queues an addition. **Rename** and **Merge into…** move every
title in the channel to another genre. **New** creates a genre. Click a title
to edit all of its genres and collections in one place.

The top bar counts the pending changes. Click the count to see the list and
undo single changes. **Save to Plex** writes them all, then re-downloads the
library, so the app shows what actually stuck. A change that did not stick
stays pending.

### Collections

![The channel guide, with the Star Wars collection open](docs/collections.png)

Collections work like genre channels, with these differences:

- **New** stages a new collection. Plex creates it when the first member is
  saved, so a staged collection with no members is dropped at Save.
- **Rename** keeps the poster, the members, and the sort order.
- Click the summary text to edit it.
- **Delete** stages a delete, with an undo until you save. CAUTION: A saved
  delete is permanent on Plex.

Smart collections show a "smart" badge and are read-only. The list of pending
changes marks collection changes with a ⊞ prefix.

### Automatic genres

**Classify genres** in the ⋯ menu picks new genres for every title in the open
library. It uses [Jev](https://docs.typesafe.ai), a paid classifier from
TypeSafe. A run costs about two cents for a few hundred titles.

1. Create a key at https://console.typesafe.ai/keys.
2. Add the line `TYPESAFE_API_KEY=<your key>` to `data/keys.env`.
3. Click **Classify genres**. The first run takes about 30 seconds for a few
   hundred titles, because it also downloads genre data from Wikidata and the
   English Wikipedia. Later runs take a few seconds.
4. Review the changes on the **Review changes** page, which opens by itself.
   Click **Keep mine** to drop the changes to a title, or click the title to
   change a single genre.
5. Click **Save to Plex**.

Every title gets one to three genres from a fixed list of 16: Action,
Adventure, Animation, Comedy, Crime, Drama, Family, Fantasy, Musical, Mystery,
Romance, Science Fiction, Thriller, Food, Sport, and Unscripted. All other
genres are removed. To change the list, edit `server/classify.py`.

CAUTION: The command also replaces genres that you corrected by hand, and the
lock in Plex does not prevent that. A title that already has pending genre
changes is skipped. If Jev gets a title wrong, click **Keep mine** before you save.
The next run proposes the same change again.

## Privacy and data

- The app talks to your Plex server and, to sign in, to plex.tv.
- **Classify genres** sends IMDb ids and article titles to the public Wikidata
  and Wikipedia APIs. It sends the title, year, type, synopsis, and Wikipedia
  genre data of every title in the library to TypeSafe, the company that runs
  Jev. It never sends your Plex token or account data. If you do not use the
  command, nothing is sent.
- Your Plex token, your Jev key, and all caches stay in `data/`, which is
  gitignored.
- TLS verification is off for the Plex server connection, because local
  servers use plex.direct or self-signed certificates. This app is meant for
  LAN use.

## The original CLI

`plex_genres.py` is the standalone script the web app grew out of. It has zero
dependencies — a bare `python3` runs it. It is useful for a quick export or a
scripted bulk edit. It handles genres only, not collections.

```bash
export PLEX_URL="http://192.168.1.50:32400"
export PLEX_TOKEN="xxxxxxxxxxxxxxxxxxxx"

python3 plex_genres.py sections                       # find your section IDs
python3 plex_genres.py export --section 1 --kind movie # -> plex_movies.{csv,json}
python3 plex_genres.py export --section 2 --kind show  # -> plex_shows.{csv,json}

python3 plex_genres.py apply --section 2 --kind show \
    --file corrections.json --dry-run                  # preview
python3 plex_genres.py apply --section 2 --kind show --file corrections.json
```

To get a token: sign in at app.plex.tv, open any movie → "..." → Get Info →
View XML. The token is the `X-Plex-Token=` value in that URL.

### corrections.json format

A list of objects, each keyed by `ratingKey`. Use `remove` and/or `add`, or
`set` to replace the whole genre list:

```json
[
  {"ratingKey": "2144", "title": "DuckTales", "remove": ["Science Fiction", "Action"]},
  {"ratingKey": "5678", "title": "Some Movie", "add": ["Comedy"], "remove": ["Horror"]},
  {"ratingKey": "9012", "title": "Another", "set": ["Action", "Adventure"]}
]
```

## What's in the repo

```
bin/dev               dev launcher — installs deps, runs both servers
plex_genres.py        standalone CLI (stdlib only) — the original tool

server/               FastAPI backend
  main.py             HTTP routes; background refresh and classify jobs
  plex.py             Plex API client (auth, discovery, fetch, edits)
  classify.py         genre list, questions for Jev, and the picking rules
  evidence.py         Wikidata/Wikipedia genre data, batched and cached
  store.py            local JSON persistence in data/
web/                  React + TypeScript + Vite frontend
  src/App.tsx         top-level state and screen routing
  src/api.ts          typed fetch wrappers for the backend
  src/state/edits.ts  pending-edit model and the tag->channel grouping
  src/state/collections.ts  staged collection operations and their rules
  src/state/guide.ts  the channel list: sizes and sorting
  src/state/staged.ts  keeps staged work across reloads and library loads
  src/views/          Auth, Guide, ChannelPane, TitleEditor, EditsTray, and small parts

data/                 gitignored: config.json (client id, Plex token, chosen
                      server), keys.env (Jev key), and the caches
docs/                 screenshots for this README
```

The CLI writes its exports (`plex_movies.{csv,json}`, `plex_shows.{csv,json}`)
and reads its correction batches (`corrections.json`) at the repo root. Those
files describe your library, so they are gitignored. If the JSON exports are
present, the web app uses them to seed its cache before the first Refresh.

## License

MIT — see [LICENSE](LICENSE).
