import type { CollectionChannel } from "./collections";
import type { Channel } from "./edits";

/**
 * The channel guide: genres and collections as one list of channels, each with
 * its size.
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
  coll?: CollectionChannel;
}

export type GuideSort = "name" | "most" | "least";

/** The list entry for pending genre changes. Not a channel key: no colon. */
export const REVIEW_KEY = "review";

export const channelKey = (kind: ChannelKind, name: string) => `${kind}:${name}`;

export function buildGuide(
  genres: Channel[],
  collections: CollectionChannel[],
): GuideChannel[] {
  const channel = (kind: ChannelKind, ch: Channel, coll?: CollectionChannel) => {
    const active = ch.entries.filter((e) => e.status !== "removed");
    return {
      ...ch,
      key: channelKey(kind, ch.name),
      kind,
      label: coll?.displayName ?? ch.name,
      count: active.length,
      minutes: active.reduce((n, e) => n + (e.item.minutes ?? 0), 0),
      coll,
    };
  };

  return [
    ...genres.map((g) => channel("genre", g)),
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
    sort === "most" ? -size(c) : sort === "least" ? size(c) : 0;
  return [...guide].sort((a, b) => rank(a) - rank(b));
}
