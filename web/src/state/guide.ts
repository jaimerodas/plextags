import type { Item } from "../api";
import type { CollectionChannel } from "./collections";
import type { Channel } from "./edits";
import { addsOf, cutsOf, type LiveSuggestion } from "./suggestions.ts";

/**
 * The channel guide: genres and collections as one list of channels, each with
 * its size and the open suggestions that would change it.
 */
export type ChannelKind = "genre" | "collection";

export interface GuideChannel extends Channel {
  /** Unique across both kinds: a genre and a collection can share a name. */
  key: string;
  kind: ChannelKind;
  /** `name` with any pending rename applied. Display only. */
  label: string;
  /** Titles the channel will have after a save. */
  count: number;
  minutes: number;
  /** Titles the outside sources would add to, or remove from, this channel. */
  join: Item[];
  leave: Item[];
  coll?: CollectionChannel;
}

export type GuideSort = "name" | "most" | "least" | "review";

/** The list entry for titles over the genre limit. Not a channel key: no colon. */
export const TRIM_KEY = "trim";

export const channelKey = (kind: ChannelKind, name: string) => `${kind}:${name}`;

export function buildGuide(
  genres: Channel[],
  collections: CollectionChannel[],
  items: Item[],
  live: Map<string, LiveSuggestion>,
): GuideChannel[] {
  const join = new Map<string, Item[]>();
  const leave = new Map<string, Item[]>();
  const put = (m: Map<string, Item[]>, g: string, item: Item) =>
    m.has(g) ? m.get(g)!.push(item) : m.set(g, [item]);
  for (const item of items) {
    const s = live.get(item.ratingKey);
    if (!s) continue;
    for (const g of addsOf(s)) put(join, g, item);
    for (const g of cutsOf(s)) put(leave, g, item);
  }

  const channel = (kind: ChannelKind, ch: Channel, coll?: CollectionChannel) => {
    const active = ch.entries.filter((e) => e.status !== "removed");
    return {
      ...ch,
      key: channelKey(kind, ch.name),
      kind,
      label: coll?.displayName ?? ch.name,
      count: active.length,
      minutes: active.reduce((n, e) => n + (e.item.minutes ?? 0), 0),
      join: kind === "genre" ? (join.get(ch.name) ?? []) : [],
      leave: kind === "genre" ? (leave.get(ch.name) ?? []) : [],
      coll,
    };
  };

  // A suggestion can name a genre the library does not have yet.
  const known = new Set(genres.map((g) => g.name));
  const missing = [...join.keys()]
    .filter((g) => !known.has(g))
    .map((name) => ({ name, entries: [] }));
  return [
    ...[...genres, ...missing]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((g) => channel("genre", g)),
    ...collections.map((c) => channel("collection", c, c)),
  ];
}

/** Running time, or the title count in a cache that has no running times yet. */
export const sizeOf = (guide: GuideChannel[]) =>
  guide.some((c) => c.minutes > 0)
    ? (c: GuideChannel) => c.minutes
    : (c: GuideChannel) => c.count;

/** Ties keep the order of `guide`, which is by name. */
export function sortGuide(guide: GuideChannel[], sort: GuideSort): GuideChannel[] {
  const size = sizeOf(guide);
  const rank = (c: GuideChannel) =>
    sort === "most"
      ? -size(c)
      : sort === "least"
        ? size(c)
        : sort === "review"
          ? -(c.join.length + c.leave.length)
          : 0;
  return [...guide].sort((a, b) => rank(a) - rank(b));
}
