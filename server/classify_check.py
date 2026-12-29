"""Self-check for the picking rules and the Wikipedia phrase.

Run with:  uv run python -m server.classify_check
"""

from __future__ import annotations

from server.classify import GENRES, pick
from server.evidence import lead_phrase


def check(label: str, got, want) -> None:
    assert got == want, f"{label}: got {got}, want {want}"


def picked(**probs: float) -> list[str]:
    return pick({g: probs.get(g.replace(" ", ""), 0.0) for g in GENRES})


check("form genres win their place first",
      picked(Animation=.97, Adventure=.96, Family=.93, Fantasy=.93, Musical=.86),
      ["Animation", "Family", "Musical"])
check("a form genre below the threshold does not",
      picked(Action=.9, Crime=.8, Thriller=.75, Family=.69), ["Action", "Crime", "Thriller"])
check("the threshold is inclusive", picked(Comedy=.9, Drama=.7), ["Comedy", "Drama"])
check("never no genre", picked(Drama=.4, Comedy=.3), ["Drama"])
check("a cooking show is only Food", picked(Food=.6, Unscripted=.95), ["Food"])
check("other unscripted shows are not", picked(Food=.4, Unscripted=.95), ["Unscripted"])

check("sitcom is kept",
      lead_phrase("'''''Shifting Gears''''' is an American television [[sitcom]] created by X."),
      "American television sitcom")
check("film is not",
      lead_phrase("{{Infobox film|name=Y}}\n'''''Y''''' is a 2009 American [[musical film|musical]] film."),
      "2009 American musical")
check("no lead sentence", lead_phrase("Nothing here.\n== Plot ==\nHe is a series regular."), None)
print("classify ok")
