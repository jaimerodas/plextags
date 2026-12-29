"""Plex API client: PIN auth flow, server discovery, library fetch, genre edits.

Ports the logic of plex_genres.py (see repo root) with two important quirks:

1. The bulk /library/sections/{id}/all listing TRUNCATES each item's genre
   list, so we fetch every item's full metadata individually.
2. Plex's subtractive genre param (genre[].tag.tag-) only honors ONE value
   per request, so removals are sent one per PUT. Adds can be batched.

Collection membership is written the same way as genres (batched adds, one
removal per PUT, `<field>.locked=1`) — see `_apply_tag_edits`. Renaming or
deleting a collection itself is different: those go through the collection's
own object (`type=18` on the section's `/all` endpoint to rename/re-summarize,
`DELETE /library/collections/{ratingKey}` to delete it).
"""

from __future__ import annotations

import concurrent.futures
import time
import urllib.parse
from typing import Callable

import requests

PLEX_TV = "https://plex.tv"
PRODUCT = "PlexTags"

KIND_TYPE = {"movie": 1, "show": 2}


def _headers(client_id: str, token: str | None = None) -> dict:
    h = {
        "Accept": "application/json",
        "X-Plex-Client-Identifier": client_id,
        "X-Plex-Product": PRODUCT,
        "X-Plex-Version": "1.0",
        "X-Plex-Platform": "Web",
        "X-Plex-Device": "PlexTags",
    }
    if token:
        h["X-Plex-Token"] = token
    return h


# ---------------------------------------------------------------- auth (PIN)

def create_pin(client_id: str) -> dict:
    r = requests.post(f"{PLEX_TV}/api/v2/pins", params={"strong": "true"},
                      headers=_headers(client_id), timeout=10)
    r.raise_for_status()
    data = r.json()
    auth_url = "https://app.plex.tv/auth#?" + urllib.parse.urlencode({
        "clientID": client_id,
        "code": data["code"],
        "context[device][product]": PRODUCT,
    })
    return {"pinId": data["id"], "code": data["code"], "authUrl": auth_url}


def check_pin(client_id: str, pin_id: int) -> str | None:
    """Return the account auth token once the user has approved, else None."""
    r = requests.get(f"{PLEX_TV}/api/v2/pins/{pin_id}",
                     headers=_headers(client_id), timeout=10)
    r.raise_for_status()
    return r.json().get("authToken") or None


# ------------------------------------------------------------------ servers

def discover_servers(client_id: str, token: str) -> list[dict]:
    """List the account's Plex Media Servers with reachability-tested URLs."""
    r = requests.get(f"{PLEX_TV}/api/v2/resources",
                     params={"includeHttps": "1", "includeRelay": "0"},
                     headers=_headers(client_id, token), timeout=15)
    r.raise_for_status()
    servers = []
    for res in r.json():
        if "server" not in (res.get("provides") or ""):
            continue
        access_token = res.get("accessToken") or token
        conns = sorted(res.get("connections") or [],
                       key=lambda c: (not c.get("local"), c.get("protocol") != "http"))
        url = None
        for c in conns:
            if _reachable(c["uri"], client_id, access_token):
                url = c["uri"]
                break
        servers.append({
            "name": res.get("name"),
            "clientIdentifier": res.get("clientIdentifier"),
            "accessToken": access_token,
            "url": url,
            "reachable": url is not None,
        })
    return servers


def _reachable(uri: str, client_id: str, token: str) -> bool:
    try:
        r = requests.get(f"{uri}/identity", headers=_headers(client_id, token),
                         timeout=3, verify=False)
        return r.status_code == 200
    except requests.RequestException:
        return False


# ------------------------------------------------------------------ library

def get_sections(server_url: str, client_id: str, token: str) -> list[dict]:
    r = requests.get(f"{server_url}/library/sections",
                     headers=_headers(client_id, token), timeout=15, verify=False)
    r.raise_for_status()
    dirs = r.json().get("MediaContainer", {}).get("Directory", [])
    return [{"id": d["key"], "kind": d["type"], "title": d["title"]}
            for d in dirs if d.get("type") in KIND_TYPE]


def _minutes(entry: dict) -> int | None:
    """Total running time. A show reports its typical episode, not a sum.

    shortcut: typical episode x episode count, within 1% over a whole library
    but off by more than 20% for a few shows. Sum the type=4 listing (18 MB for
    7000 episodes) if single shows ever need to be exact.
    """
    ms = (entry.get("duration") or 0) * (entry.get("leafCount") or 1)
    return round(ms / 60000) or None


def _external_ids(meta: dict) -> dict[str, str]:
    """{'imdb': 'tt0092345', 'tmdb': '4951', ...} from Plex's Guid[] list.

    Items the metadata agent never matched have no Guid[] at all, which is the
    cleanest signal that a title can't be joined to anything outside Plex.
    """
    ids = {}
    for g in meta.get("Guid") or []:
        scheme, _, value = (g.get("id") or "").partition("://")
        if scheme and value:
            ids[scheme] = value
    return ids


def fetch_items(server_url: str, client_id: str, token: str, section: str,
                kind: str, progress: Callable[[int, int], None] | None = None,
                workers: int = 8) -> list[dict]:
    """Return [{ratingKey, title, year, genres[]}] with COMPLETE genre lists.

    The bulk listing truncates genres, so each item's metadata is fetched
    individually (parallelized; libraries here are a few hundred items).
    """
    headers = _headers(client_id, token)
    r = requests.get(f"{server_url}/library/sections/{section}/all",
                     params={"type": KIND_TYPE[kind]}, headers=headers,
                     timeout=30, verify=False)
    r.raise_for_status()
    entries = r.json().get("MediaContainer", {}).get("Metadata", [])
    total = len(entries)
    done = 0

    def fetch_one(entry: dict) -> dict:
        rk = entry["ratingKey"]
        genres = [g["tag"] for g in entry.get("Genre", [])]
        collections = [c["tag"] for c in entry.get("Collection", [])]
        ids: dict[str, str] = {}
        synopsis = ""
        locked = False
        complete = False
        # Retry before giving up: falling back to the bulk entry silently yields
        # a TRUNCATED genre list and no ids, which looks like real data.
        for attempt in range(3):
            try:
                rr = requests.get(f"{server_url}/library/metadata/{rk}",
                                  headers=headers, timeout=30, verify=False)
                if rr.status_code == 200:
                    meta = rr.json().get("MediaContainer", {}).get("Metadata", [])
                    if meta:
                        genres = [g["tag"] for g in meta[0].get("Genre", [])]
                        collections = [c["tag"] for c in meta[0].get("Collection", [])]
                        ids = _external_ids(meta[0])
                        synopsis = meta[0].get("summary") or ""
                        locked = any(f.get("name") == "genre" and f.get("locked")
                                     for f in meta[0].get("Field", []))
                        complete = True
                    break
            except requests.RequestException:
                if attempt == 2:
                    break  # keep the truncated bulk genres rather than fail
                time.sleep(0.5 * (attempt + 1))
        return {
            "ratingKey": rk,
            "title": entry.get("title"),
            "year": entry.get("year"),
            "minutes": _minutes(entry),
            "genres": genres,
            "collections": collections,
            "synopsis": synopsis,
            # Both come free with the metadata call above. `ids` is what lets an
            # item be joined to outside sources (see evidence.py); `locked` marks a
            # genre list a human already corrected. `complete` is False when the
            # detail fetch failed, i.e. these genres may be the truncated ones.
            "ids": ids,
            "locked": locked,
            "complete": complete,
        }

    items = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for item in pool.map(fetch_one, entries):
            items.append(item)
            done += 1
            if progress:
                progress(done, total)
    items.sort(key=lambda m: (m["title"] or "").lower())
    return items


def fetch_collections(server_url: str, client_id: str, token: str,
                      section: str) -> list[dict]:
    """List a section's collections (id, title, summary, member count, smart)."""
    r = requests.get(f"{server_url}/library/sections/{section}/collections",
                     headers=_headers(client_id, token), timeout=30, verify=False)
    if r.status_code == 404:
        return []
    r.raise_for_status()
    entries = r.json().get("MediaContainer", {}).get("Metadata", [])
    return [{
        "ratingKey": m["ratingKey"],
        "title": m.get("title"),
        "summary": m.get("summary", ""),
        "childCount": m.get("childCount"),
        "smart": bool(m.get("smart")),
        "subtype": m.get("subtype"),
    } for m in entries]


# -------------------------------------------------------------------- apply

def _apply_tag_edits(server_url: str, client_id: str, token: str, section: str,
                     kind: str, edits: list[dict], field: str) -> list[dict]:
    """Apply [{ratingKey, title?, add[], remove[]}] against a tag field.

    Adds can be batched into one PUT; removals MUST be one per request (Plex
    drops extras silently).
    """
    headers = _headers(client_id, token)
    libtype = KIND_TYPE[kind]
    results = []
    for edit in edits:
        rk = edit["ratingKey"]
        title = edit.get("title", rk)
        base = {"type": libtype, "id": rk, f"{field}.locked": 1}

        reqs: list[tuple[str, dict]] = []
        add = edit.get("add") or []
        remove = edit.get("remove") or []
        if add:
            p = dict(base)
            for i, g in enumerate(add):
                p[f"{field}[{i}].tag.tag"] = g
            reqs.append((f"add {', '.join(add)}", p))
        # Removals MUST be one per request (Plex drops extras silently).
        for g in remove:
            p = dict(base)
            p[f"{field}[].tag.tag-"] = g
            reqs.append((f"remove {g}", p))

        for desc, params in reqs:
            try:
                r = requests.put(f"{server_url}/library/sections/{section}/all",
                                 params=params, headers=headers, timeout=30,
                                 verify=False)
                ok, status = 200 <= r.status_code < 300, r.status_code
            except requests.RequestException as e:
                ok, status = False, str(e)
            results.append({"ratingKey": rk, "title": title, "op": desc,
                            "ok": ok, "status": status})
    return results


def apply_edits(server_url: str, client_id: str, token: str, section: str,
                kind: str, edits: list[dict]) -> list[dict]:
    """Apply [{ratingKey, title?, add[], remove[]}]; returns per-op results."""
    return _apply_tag_edits(server_url, client_id, token, section, kind, edits,
                            "genre")


def apply_collection_edits(server_url: str, client_id: str, token: str,
                           section: str, kind: str,
                           edits: list[dict]) -> list[dict]:
    """Apply [{ratingKey, title?, add[], remove[]}] against collection tags."""
    return _apply_tag_edits(server_url, client_id, token, section, kind, edits,
                            "collection")


def update_collection(server_url: str, client_id: str, token: str, section: str,
                      rating_key: str, title: str, new_title: str | None = None,
                      new_summary: str | None = None) -> dict:
    """Rename and/or re-summarize a collection (a Plex item of type 18)."""
    params = {"type": 18, "id": rating_key}
    ops = []
    if new_title is not None:
        params["title.value"] = new_title
        ops.append(f"rename to {new_title}")
    if new_summary is not None:
        params["summary.value"] = new_summary
        ops.append("edit summary")
    desc = ", ".join(ops)
    try:
        r = requests.put(f"{server_url}/library/sections/{section}/all",
                         params=params, headers=_headers(client_id, token),
                         timeout=30, verify=False)
        ok, status = 200 <= r.status_code < 300, r.status_code
    except requests.RequestException as e:
        ok, status = False, str(e)
    return {"ratingKey": rating_key, "title": title, "op": desc, "ok": ok,
            "status": status}


def delete_collection(server_url: str, client_id: str, token: str,
                      rating_key: str, title: str) -> dict:
    try:
        r = requests.delete(f"{server_url}/library/collections/{rating_key}",
                            headers=_headers(client_id, token), timeout=30,
                            verify=False)
        ok, status = 200 <= r.status_code < 300, r.status_code
    except requests.RequestException as e:
        ok, status = False, str(e)
    return {"ratingKey": rating_key, "title": title, "op": "delete collection",
            "ok": ok, "status": status}
