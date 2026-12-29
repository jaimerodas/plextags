import type { Dismissed, Item, Suggestion } from "../api";
import { effectiveTags, queueAdd, queueRemove, type Edits } from "./edits.ts";

/**
 * Suggestions are computed on the server, where the guards in
 * study/normalize.py live — nothing here decides what a genre implies. This
 * file only hides suggestions that are no longer relevant:
 *
 *   - ones the user already queued in the edits tray, so accepting a suggestion
 *     makes it disappear immediately instead of after the next save,
 *   - ones the user dismissed, and
 *   - ones about the genre limit that queued edits already settled.
 *
 * Keeping the judgement server-side and the filtering client-side is what stops
 * the two implementations drifting apart.
 */

export interface LiveSuggestion extends Suggestion {
  /** The title has more genres than the limit right now, queued edits included. */
  over: boolean;
}

/** The title's evidence minus what is settled or dismissed; null without any. */
export function liveFor(
  item: Item,
  suggestion: Suggestion | undefined,
  edits: Edits,
  dismissed: Dismissed,
): LiveSuggestion | null {
  if (!suggestion) return null;
  const s = suggestion;
  const tags = new Set(effectiveTags(item, edits, item.genres));
  const off = dismissed[item.ratingKey];
  const canAdd = (g: string) => !tags.has(g) && !off?.add.includes(g);
  const canDrop = (g: string) => tags.has(g) && !off?.remove.includes(g);

  const remove = s.remove.filter(canDrop);
  const size = tags.size - remove.length;
  return {
    ...s,
    remove,
    add: s.add.filter(canAdd).slice(0, Math.max(0, s.limit - size)),
    trim: s.trim.filter(canDrop).slice(0, Math.max(0, size - s.limit)),
    swap: Object.fromEntries(
      Object.entries(s.swap).filter(
        ([g, old]) => size <= s.limit && canAdd(g) && canDrop(old),
      ),
    ),
    over: tags.size > s.limit,
  };
}

/** Everything the sources would take off the title. */
export const cutsOf = (s: LiveSuggestion) => [...s.remove, ...s.trim];

/** Everything they would put on it, swaps included. */
export const addsOf = (s: LiveSuggestion) => [...s.add, ...Object.keys(s.swap)];

/** `liveFor`, but null when nothing is left to accept or dismiss. */
export function visibleFor(...args: Parameters<typeof liveFor>): LiveSuggestion | null {
  const v = liveFor(...args);
  return v && cutsOf(v).length + addsOf(v).length > 0 ? v : null;
}

/** Queue one suggestion. A swap queues both of its halves. */
export function accept(
  edits: Edits,
  item: Item,
  s: LiveSuggestion | undefined,
  genre: string,
  direction: "add" | "remove",
): Edits {
  if (direction === "remove") return queueRemove(edits, item, genre, item.genres);
  const old = s?.swap[genre];
  const next = old ? queueRemove(edits, item, old, item.genres) : edits;
  return queueAdd(next, item, genre, item.genres);
}
