"""What Wikidata and Wikipedia say about each title's genre, for the classifier.

Two facts per title: the Wikidata genre labels, and the genre phrase from the
first sentence of the Wikipedia article ("American television sitcom"). Both are
kept as written. What they mean for a genre list is up to the classifier.

Fetching is always batched: per-item lookups cost ~1s each and get rate-limited,
while 100 ids per SPARQL query is ~10ms/item and 20 articles per request is
~52ms/item. A few hundred titles take ~40s.
"""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable

Progress = Callable[[int, int, str], None]

SPARQL = "https://query.wikidata.org/sparql"
WIKIPEDIA = "https://en.wikipedia.org/w/api.php"
# Wikimedia asks automated clients to identify themselves and stay polite.
UA = "PlexTags/0.1 (https://github.com/jaimerodas/plextags)"
IDS_PER_QUERY = 100
ARTICLES_PER_REQUEST = 20  # rvprop=content makes these responses large
THROTTLE = 1.5  # seconds between requests — full-wikitext batches get 429'd fast

QUERY = """
SELECT ?imdb ?genreLabel ?article WHERE {
  VALUES ?imdb { %s }
  ?item wdt:P345 ?imdb .
  OPTIONAL { ?item wdt:P136 ?genre . }
  OPTIONAL {
    ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> .
  }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
"""


def _get_json(req: urllib.request.Request, timeout: int, retries: int = 5) -> dict:
    """Backs off on 429, which both services return readily for large batches."""
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.load(r)
        except OSError as e:  # HTTPError, URLError and timeouts
            status = getattr(e, "code", None)
            if attempt == retries - 1 or (status and status != 429 and status < 500):
                raise
            wait = e.headers.get("Retry-After") if status else None
            time.sleep(int(wait) if wait and wait.isdigit() else 5 * (attempt + 1))
    raise AssertionError("unreachable")


def _wikidata(imdb_ids: list[str]) -> dict[str, dict]:
    """{imdb id: {"labels": [...], "article": title or None}}"""
    values = " ".join(f'"{x}"' for x in imdb_ids)
    body = urllib.parse.urlencode({"query": QUERY % values, "format": "json"})
    req = urllib.request.Request(SPARQL, data=body.encode(), headers={
        "User-Agent": UA, "Accept": "application/sparql-results+json"})
    found: dict[str, dict] = {}
    for row in _get_json(req, timeout=180)["results"]["bindings"]:
        entry = found.setdefault(row["imdb"]["value"], {"labels": set(), "article": None})
        if "article" in row:
            slug = row["article"]["value"].rsplit("/", 1)[-1]
            entry["article"] = urllib.parse.unquote(slug).replace("_", " ")
        if label := row.get("genreLabel", {}).get("value"):
            entry["labels"].add(label)
    return found


def _wikitext(titles: list[str]) -> dict[str, str]:
    """Article source, keyed by the title that was asked for."""
    query = urllib.parse.urlencode({
        "action": "query", "prop": "revisions", "rvprop": "content",
        "rvslots": "main", "titles": "|".join(titles), "redirects": 1,
        "format": "json"})
    req = urllib.request.Request(f"{WIKIPEDIA}?{query}", headers={"User-Agent": UA})
    data = _get_json(req, timeout=60).get("query", {})
    asked: dict[str, str] = {}
    for key in ("normalized", "redirects"):
        for r in data.get(key, []):
            asked[r["to"]] = asked.get(r["from"], r["from"])
    return {asked.get(p["title"], p["title"]): p["revisions"][0]["slots"]["main"]["*"]
            for p in data.get("pages", {}).values() if "revisions" in p}


def _strip_markup(s: str) -> str:
    """Wikitext -> plain text, keeping the *display* side of piped links."""
    s = re.sub(r"<!--.*?-->", " ", s, flags=re.S)
    s = re.sub(r"<ref[^>]*/>|<ref.*?</ref>", " ", s, flags=re.S | re.I)
    # List templates wrap the values we want; drop the wrapper, keep contents.
    s = re.sub(r"\{\{\s*(plainlist|plain list|ubl|unbulleted list|hlist|flatlist)\s*\|",
               " ", s, flags=re.I)
    for _ in range(3):  # nested templates
        s = re.sub(r"\{\{[^{}]*\}\}", " ", s)
    s = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]", r"\1", s)
    s = re.sub(r"\[https?://\S+\s+([^\]]*)\]", r"\1", s)
    s = re.sub(r"</?[a-z][^>]*>", " ", s, flags=re.I)
    s = s.replace("{{", " ").replace("}}", " ").replace("[[", " ").replace("]]", " ")
    s = re.sub(r"''+", "", s)
    return re.sub(r"[ \t]+", " ", s)


def lead_phrase(text: str) -> str | None:
    """The genre run from the lead sentence.

    "The Princess and the Frog is a 2009 American animated musical fantasy
    comedy film produced by ..." -> "2009 American animated musical fantasy
    comedy".
    """
    body = _strip_markup(text)
    body = re.sub(r"^\s*(\|.*)$", " ", body, flags=re.M)  # stray infobox rows
    # The genre statement is in the lead, before the first section heading.
    # Without this the regex happily matches "...is a the" deep in Reception.
    body = re.split(r"\n\s*={2,}", body)[0]
    m = re.search(r"\b(?:is|was)\s+(?:an?|the)\s+(.{0,200}?)\b"
                  r"(films?|movies?|television series|TV series|television show|"
                  r"series|sitcom|miniseries|serial|programme|program)\b",
                  body, re.S | re.I)
    if not m:
        return None
    # "sitcom" ends the run like "film" does, but it is also the genre.
    run = m.group(1) + (m.group(2) if m.group(2).lower() == "sitcom" else "")
    phrase = re.sub(r"\s+", " ", run).strip(" ,;:-–—")
    # A genre run has no punctuation in it; if we caught a clause, keep the tail.
    phrase = re.split(r"[.;:()]", phrase)[-1].strip()
    # Genre runs are short adjective strings; anything long is a parse miss.
    return phrase if phrase and len(phrase.split()) <= 10 else None


def fetch(imdb_ids: list[str], progress: Progress) -> dict[str, dict]:
    """{imdb id: {"phrase": str or None, "labels": [...]}}"""
    wd: dict[str, dict] = {}
    for i in range(0, len(imdb_ids), IDS_PER_QUERY):
        progress(i, len(imdb_ids), "Reading Wikidata…")
        wd |= _wikidata(imdb_ids[i:i + IDS_PER_QUERY])

    titles = sorted({e["article"] for e in wd.values() if e["article"]})
    text: dict[str, str] = {}
    for i in range(0, len(titles), ARTICLES_PER_REQUEST):
        progress(i, len(titles), "Reading Wikipedia…")
        if i:
            time.sleep(THROTTLE)
        text |= _wikitext(titles[i:i + ARTICLES_PER_REQUEST])

    return {imdb: {"phrase": lead_phrase(text.get(e["article"], "")),
                   "labels": sorted(e["labels"])}
            for imdb, e in wd.items()}
