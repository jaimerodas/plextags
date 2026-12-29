import type { Library } from "../api";
import type { CollectionOps } from "./collections";
import type { Edits } from "./edits";

/**
 * Staged work, kept in localStorage per server and section so that a reload or
 * a library switch cannot lose it.
 *
 * `reconcile` is the other half: every library load drops the staged changes
 * that the library already shows, and keeps the rest. That is what clears the
 * tray after a save, and it is why a failed operation stays queued without
 * anyone matching apply results back to edits.
 */
export interface Staged {
  edits: Edits;
  collectionEdits: Edits;
  ops: CollectionOps;
  /**
   * ratingKey -> collection title at the time of staging. Membership edits name
   * collections by title, so after a rename lands they must follow it, or the
   * next save would create a new collection under the old name.
   */
  titles: Map<string, string>;
}

const emptyStaged = (): Staged => ({
  edits: new Map(),
  collectionEdits: new Map(),
  ops: { create: [], remove: new Set(), rename: new Map(), summary: new Map() },
  titles: new Map(),
});

// ratingKeys are only stable per server, so the server is part of the key.
const storageKey = (server: string, sectionId: string) =>
  `plextags:staged:${server}:${sectionId}`;

export function serialize(s: Staged): string {
  return JSON.stringify(s, (_, v) =>
    v instanceof Map ? { map: [...v] } : v instanceof Set ? { set: [...v] } : v,
  );
}

export function deserialize(text: string): Staged {
  return JSON.parse(text, (_, v) =>
    Array.isArray(v?.map) ? new Map(v.map) : Array.isArray(v?.set) ? new Set(v.set) : v,
  );
}

export function readStaged(server: string, sectionId: string): Staged {
  const text = localStorage.getItem(storageKey(server, sectionId));
  return text ? deserialize(text) : emptyStaged();
}

export function writeStaged(server: string, sectionId: string, s: Staged) {
  const { edits, collectionEdits, ops } = s;
  const size =
    edits.size + collectionEdits.size + ops.create.length + ops.remove.size +
    ops.rename.size + ops.summary.size;
  const key = storageKey(server, sectionId);
  if (size === 0) localStorage.removeItem(key);
  else localStorage.setItem(key, serialize(s));
}

const norm = (s: string) => s.trim().toLowerCase();

/** Keep only the staged changes that `library` does not already show. */
export function reconcile(s: Staged, library: Library): Staged {
  const items = new Map(library.items.map((i) => [i.ratingKey, i]));
  const colls = new Map((library.collections ?? []).map((c) => [c.ratingKey, c]));

  const renamed = new Map<string, string>();
  for (const [ratingKey, title] of s.titles) {
    const now = colls.get(ratingKey)?.title;
    if (now !== undefined && now !== title) renamed.set(title, now);
  }

  function pending(edits: Edits, field: "genres" | "collections"): Edits {
    const next: Edits = new Map();
    for (const [ratingKey, d] of edits) {
      const item = items.get(ratingKey);
      if (!item) continue;
      const current = item[field] ?? [];
      const follow = (t: string) =>
        field === "collections" ? (renamed.get(t) ?? t) : t;
      const wanted = [...d.remove].map(follow);
      // A truncated tag list proves nothing about the tags it lacks.
      const remove = new Set(
        wanted.filter((t) => item.complete === false || current.includes(t)),
      );
      // Plex matches tags loosely, so another casing counts as present, unless
      // that casing is itself on its way out.
      const add = new Set(
        [...d.add]
          .map(follow)
          .filter((t) => !current.some((c) => norm(c) === norm(t) && !remove.has(c))),
      );
      if (add.size || remove.size) next.set(ratingKey, { add, remove });
    }
    return next;
  }

  const taken = new Set([...colls.values()].map((c) => norm(c.title)));
  return {
    edits: pending(s.edits, "genres"),
    collectionEdits: pending(s.collectionEdits, "collections"),
    ops: {
      create: s.ops.create.filter((t) => !taken.has(norm(t))),
      remove: new Set([...s.ops.remove].filter((k) => colls.has(k))),
      rename: new Map(
        [...s.ops.rename].filter(([k, t]) => colls.has(k) && colls.get(k)!.title !== t),
      ),
      summary: new Map(
        [...s.ops.summary].filter(
          ([k, t]) => colls.has(k) && (colls.get(k)!.summary ?? "").trim() !== t,
        ),
      ),
    },
    titles: new Map([...colls].map(([k, c]) => [k, c.title])),
  };
}
