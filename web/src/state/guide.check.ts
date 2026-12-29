// Self-check for guide.ts, suggestions.ts and moveTag. Run with:  node web/src/state/guide.check.ts
import type { Item } from "../api";
import { buildChannels, moveTag, type Edits } from "./edits.ts";
import { buildGuide, sortGuide } from "./guide.ts";
import { accept, liveFor, type LiveSuggestion } from "./suggestions.ts";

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

const suggestion = (add: string[], remove: string[]) =>
  ({ add, remove, trim: [] as string[], swap: {} }) as unknown as LiveSuggestion;
const guide = buildGuide(
  buildChannels(items, pending, [], genres),
  [],
  items,
  new Map([["a", suggestion(["War"], ["Sci-Fi"])]]),
);
same(
  "channels count what a save would leave, and suggested genres get a channel",
  guide.map((c) => [c.name, c.count, c.minutes, c.join.length, c.leave.length]),
  [["Comedy", 1, 30, 0, 0], ["Drama", 2, 100, 0, 0], ["Sci-Fi", 2, 90, 0, 1], ["War", 0, 0, 1, 0]],
);
same("least", sortGuide(guide, "least").map((c) => c.name), ["War", "Comedy", "Sci-Fi", "Drama"]);
same("review", sortGuide(guide, "review").map((c) => c.name), ["Sci-Fi", "War", "Comedy", "Drama"]);

const full = item("f", ["A", "B", "C", "D", "E"], 1);
const over = { ...suggestion([], []), limit: 3, trim: ["E", "D"], close: [], swap: {} };
const trims = (edits: Edits, off = {}) => liveFor(full, over, edits, off)!.trim;
const drop = (...g: string[]): Edits =>
  new Map([["f", { add: new Set<string>(), remove: new Set(g) }]]);
same("trim", trims(new Map()), ["E", "D"]);
same("dropping another genre by hand uses up one trim", trims(drop("A")), ["E"]);
same("a kept genre is not asked about again", trims(new Map(), { f: { add: [], remove: ["E"] } }), ["D"]);
same("at the limit nothing is trimmed", trims(drop("A", "B")), []);

const swapper = { ...over, trim: [], swap: { X: "C" } };
const three = item("t", ["A", "B", "C"], 1);
const live = liveFor(three, swapper, new Map(), {})!;
const swapped = accept(new Map(), three, live, "X", "add");
same("a swap queues both halves", [...swapped.get("t")!.add, ...swapped.get("t")!.remove], ["X", "C"]);
same("and is then settled", liveFor(three, swapper, swapped, {})!.swap, {});
console.log("guide.ts and suggestions.ts ok");
