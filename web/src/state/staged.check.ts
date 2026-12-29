// Self-check for staged.ts. Run with:  node web/src/state/staged.check.ts
import type { Library } from "../api";
import { deserialize, reconcile, serialize, type Staged } from "./staged.ts";

function same(label: string, got: unknown, want: unknown) {
  const [g, w] = [JSON.stringify(got), JSON.stringify(want)];
  if (g !== w) throw new Error(`${label}: got ${g}, want ${w}`);
}
const delta = (add: string[], remove: string[]) => ({
  add: new Set(add),
  remove: new Set(remove),
});
const flat = (s: Staged, field: "edits" | "collectionEdits") =>
  [...s[field]].map(([k, d]) => [k, [...d.add], [...d.remove]]);

const staged: Staged = {
  edits: new Map([
    ["1", delta(["Drama"], ["Crime"])], // both landed
    ["2", delta(["Drama"], ["Crime"])], // neither landed
    ["3", delta([], ["Crime"])], // list truncated: absence proves nothing
    ["4", delta(["sci-fi"], ["Sci-Fi"])], // casing fix, not landed
    ["5", delta(["sci-fi"], [])], // Plex kept its own casing
    ["gone", delta(["Drama"], [])],
  ]),
  collectionEdits: new Map([["1", delta(["Old"], [])]]),
  ops: {
    create: ["Fresh", "Landed"],
    remove: new Set(["c2", "c3"]),
    rename: new Map([["c1", "New"], ["c3", "Other"]]),
    summary: new Map([["c1", "text"], ["c3", "text"]]),
  },
  titles: new Map([["c1", "Old"], ["c3", "Three"]]),
};
const item = (ratingKey: string, genres: string[], complete = true) => ({
  ratingKey, title: ratingKey, year: null, genres, collections: [], complete,
});
const coll = (ratingKey: string, title: string, summary = "") => ({
  ratingKey, title, summary, childCount: 1, smart: false,
});
const library: Library = {
  sectionId: "1", kind: "movie", seeded: false, savedAt: 0,
  items: [
    item("1", ["Drama"]), item("2", ["Crime"]), item("3", [], false),
    item("4", ["Sci-Fi"]), item("5", ["Sci-Fi"]),
  ],
  collections: [coll("c1", "New", "text"), coll("c3", "Three"), coll("c4", "Landed")],
};

const r = reconcile(deserialize(serialize(staged)), library);
same("genres", flat(r, "edits"), [
  ["2", ["Drama"], ["Crime"]],
  ["3", [], ["Crime"]],
  ["4", ["sci-fi"], ["Sci-Fi"]],
]);
same("membership follows a landed rename", flat(r, "collectionEdits"), [["1", ["New"], []]]);
same("creates", r.ops.create, ["Fresh"]);
same("deletes", [...r.ops.remove], ["c3"]);
same("renames", [...r.ops.rename], [["c3", "Other"]]);
same("summaries", [...r.ops.summary], [["c3", "text"]]);
console.log("staged.ts ok");
