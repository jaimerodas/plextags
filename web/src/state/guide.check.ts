// Self-check for guide.ts and edits.ts. Run with:  node web/src/state/guide.check.ts
import type { Item } from "../api";
import { buildChannels, moveTag, stageGenres, type Edits } from "./edits.ts";
import { buildGuide, sortGuide } from "./guide.ts";

function same(label: string, got: unknown, want: unknown) {
  const [g, w] = [JSON.stringify(got), JSON.stringify(want)];
  if (g !== w) throw new Error(`${label}: got ${g}, want ${w}`);
}
const item = (ratingKey: string, genres: string[], minutes: number): Item => ({
  ratingKey, title: ratingKey, year: null, genres, minutes,
});
const items = [
  item("a", ["Sci-Fi"], 60),
  item("b", ["Sci-Fi", "Drama"], 90),
  item("c", ["Drama"], 10),
  item("d", ["Comedy"], 30),
];
const genres = (i: Item) => i.genres;
const pending: Edits = new Map([
  ["b", { add: new Set<string>(), remove: new Set(["Sci-Fi"]) }],
  ["d", { add: new Set(["Sci-Fi"]), remove: new Set<string>() }],
]);

const moved = moveTag(pending, items, "Sci-Fi", "Drama", genres);
same(
  "moveTag moves tagged and staged titles, and leaves staged removals alone",
  [...moved].map(([k, d]) => [k, [...d.add], [...d.remove]]),
  [["b", [], ["Sci-Fi"]], ["a", ["Drama"], ["Sci-Fi"]], ["d", ["Drama"], []]],
);

const guide = buildGuide(buildChannels(items, pending, [], genres), []);
same(
  "channels count what a save would leave",
  guide.map((c) => [c.name, c.count, c.minutes]),
  [["Comedy", 1, 30], ["Drama", 2, 100], ["Sci-Fi", 2, 90]],
);
same("least", sortGuide(guide, "least").map((c) => c.name), ["Comedy", "Sci-Fi", "Drama"]);

const staged = stageGenres(pending, items, {
  a: ["Sci-Fi", "Drama"],
  b: ["Comedy"],
  c: ["Drama"],
  gone: ["Drama"],
});
same(
  "stageGenres queues the difference, and never touches a title with pending changes",
  [...staged.edits].map(([k, d]) => [k, [...d.add], [...d.remove]]),
  [["b", [], ["Sci-Fi"]], ["d", ["Sci-Fi"], []], ["a", ["Drama"], []]],
);
same("and counts them", [staged.changed, staged.skipped], [1, 1]);
const replaced = stageGenres(new Map(), items, { b: ["Comedy"] }).edits.get("b")!;
same("a new list replaces the old one", [[...replaced.add], [...replaced.remove]], [["Comedy"], ["Sci-Fi", "Drama"]]);
console.log("guide.ts and edits.ts ok");
