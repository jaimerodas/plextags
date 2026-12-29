"""Pick each title's genres with Jev, TypeSafe's hosted yes/no classifier.

One request per title, one question per genre, and a probability back for each.
The library feeds a TV channel app, so the genres are channels: a short fixed
list, and at most three per title. The wording, the threshold and the picking
rules were tuned together against 208 hand-corrected titles, so change them
together too.
"""

from __future__ import annotations

import concurrent.futures
import os
from typing import Callable

import requests
from requests.adapters import HTTPAdapter
from urllib3.util import Retry

from . import store

URL = "https://api.typesafe.ai/v1/systemone"
MODEL = "jev-latest"
KEY_NAME = "TYPESAFE_API_KEY"
KEYS_PATH = store.DATA_DIR / "keys.env"

THRESHOLD = 0.7
MAX_GENRES = 3
# How a title is made and who it is for. These win their place first, or a
# Disney musical loses Musical to Adventure and Fantasy.
FORM_GENRES = {"Animation", "Family", "Musical"}

GENRES = {
    "Action": "Physical action such as fights, chases or battles drives much of the story",
    "Adventure": "A journey, quest or exploration drives the story",
    "Animation": "It is animated, not live action",
    "Comedy": "It is mainly meant to be funny",
    "Crime": "Crimes, criminals or the police are central to the story",
    "Drama": "It is mainly a serious, character-driven story",
    "Family": "It is made for children, or for children and parents together",
    "Fantasy": "Magic, mythical creatures or the supernatural are central",
    "Musical": "Characters sing songs as part of the story",
    "Mystery": "Solving a puzzle or finding the truth drives the story",
    "Romance": "A love story is central",
    "Science Fiction": "Imagined science, technology, space or the future is central",
    "Thriller": "Suspense and danger drive the story",
    "Food": "Cooking or eating is the subject",
    "Sport": "A sport or athletic competition is the subject",
    "Unscripted": "It is not scripted fiction: reality, game show, talk show, news, "
                  "documentary, home or travel",
}

QUESTIONS = {
    genre: {
        "type": "noul",
        "instructions": f"Is {genre} one of the main genres of this title?",
        "criteria": {"true": meaning,
                     "false": f"{genre} is absent or only a minor element"},
    }
    for genre, meaning in GENRES.items()
}


def api_key() -> str | None:
    if key := os.environ.get(KEY_NAME):
        return key
    try:
        lines = KEYS_PATH.read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return None
    for line in lines:
        name, _, value = line.partition("=")
        if name.strip() == KEY_NAME:
            return value.strip().strip("\"'") or None
    return None


def pick(probs: dict[str, float]) -> list[str]:
    """The genres to give a title, never none."""
    probs = dict(probs)
    if probs["Food"] >= 0.5:
        probs["Unscripted"] = 0.0  # every cooking show is also unscripted
    ranked = sorted(probs, key=lambda g: -probs[g])
    sure = [g for g in ranked if probs[g] >= THRESHOLD]
    sure.sort(key=lambda g: g not in FORM_GENRES)
    return sure[:MAX_GENRES] or ranked[:1]


def _describe(item: dict, kind: str, facts: dict) -> dict:
    # The current genres stay out, or Jev would mostly repeat them.
    state = {"title": item["title"], "year": item["year"],
             "kind": "TV show" if kind == "show" else "movie",
             "synopsis": item["synopsis"]}
    if facts.get("phrase"):
        state["wikipedia_description"] = facts["phrase"]
    if facts.get("labels"):
        state["wikidata_genres"] = facts["labels"]
    return state


def classify(items: list[dict], kind: str, facts: dict[str, dict], key: str,
             progress: Callable[[int, int, str], None],
             ) -> tuple[dict[str, list[str]], list[str]]:
    """({ratingKey: genres}, [title of each item that failed])."""
    session = requests.Session()
    session.headers["Authorization"] = f"Bearer {key}"
    session.mount("https://", HTTPAdapter(max_retries=Retry(
        total=5, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 529],
        allowed_methods=None)))  # None: also retry POST, which is safe here

    def ask(item: dict) -> list[str]:
        # An answer takes under a second; a request that hangs is better retried.
        r = session.post(URL, timeout=10, json={
            "model": MODEL, "questions": QUESTIONS,
            "state": _describe(item, kind, facts.get(item["ids"].get("imdb"), {}))})
        r.raise_for_status()
        answers = r.json()["answers"]
        return pick({g: float(answers[g]["noul"]) for g in GENRES})

    genres: dict[str, list[str]] = {}
    failed: list[str] = []
    error: Exception | None = None
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        jobs = {pool.submit(ask, i): i for i in items}
        for n, job in enumerate(concurrent.futures.as_completed(jobs), 1):
            item = jobs[job]
            try:
                genres[item["ratingKey"]] = job.result()
            except (requests.RequestException, KeyError, TypeError, ValueError) as e:
                error = e
                failed.append(item["title"])
            progress(n, len(items), "Asking Jev…")
    if error and not genres:  # a bad key or an outage, not a bad title
        raise RuntimeError(f"Jev answered for no title: {error}")
    return genres, sorted(failed)
