"""Self-check for normalize.fit(). Run with:  uv run python -m study.normalize_check"""

from __future__ import annotations

from study import normalize
from study.normalize import evaluate, fit


def check(label: str, genres: list[str], wd: set[str], wp: set[str],
          lead: set[str], **want) -> None:
    v = evaluate(set(genres), wd, wp, sources=2, evidence=3)
    got = {"remove": v["remove"], **fit(genres, v, wd, wp, lead)}
    for key, value in want.items():
        assert got[key] == value, f"{label}: {key} is {got[key]}, want {value}"


check("the weakest genres go first, and a tie is a close call",
      ["Comedy", "Drama", "Crime", "Thriller", "Action"],
      {"Comedy", "Drama", "Crime", "Thriller", "Action"}, {"Comedy", "Drama", "Crime"},
      {"Comedy"}, trim=["Action", "Thriller"], close=[], add=[], swap={})
check("tie", ["Comedy", "Drama", "Crime", "Thriller"],
      {"Comedy", "Drama", "Crime", "Thriller"}, set(), {"Comedy"},
      trim=["Thriller"], close=["Thriller"])
check("Family and Animation take a place but are never cut",
      ["Animation", "Adventure", "Comedy", "Family", "Musical"],
      {"Animation", "Musical", "Adventure"}, {"Musical", "Comedy", "Adventure"},
      {"Musical"}, trim=["Comedy", "Adventure"], remove=[])
check("a wrong genre makes room for an addition",
      ["Drama", "Crime", "War"], {"Drama", "Crime", "Comedy"},
      {"Drama", "Crime", "Comedy"}, set(),
      remove=["War"], add=["Comedy"], trim=[], swap={})
check("a full title gets a swap, not a fourth genre",
      ["Drama", "Fantasy", "Romance"], {"Drama", "Fantasy", "Romance", "Comedy"},
      {"Fantasy", "Romance", "Comedy"}, {"Fantasy", "Romance", "Comedy"},
      add=[], swap={"Comedy": "Drama"}, trim=[])
check("an implied Adventure never pushes out a real genre",
      ["Action", "Crime", "Thriller"], {"Action", "Adventure", "Crime", "Thriller"},
      {"Action", "Adventure"}, {"Action", "Adventure"}, add=[], swap={})
check("no evidence, no cut",
      ["Drama", "Crime", "War", "Food"], set(), set(), set(), trim=[], remove=[])
normalize.MAX_GENRES = 2
check("a lower limit still leaves one story genre",
      ["Animation", "Family", "Comedy", "Drama"], {"Animation", "Comedy", "Drama"},
      {"Comedy"}, {"Comedy"}, trim=["Drama"], close=[])
print("normalize.fit ok")
